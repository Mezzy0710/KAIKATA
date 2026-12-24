// Announced cards from Scryfall (src/upcoming-printings.mjs). fetch and storage are fakes.
import assert from "node:assert/strict";
import { cardNameKey, compactUpcoming, createUpcomingLookup, downloadUpcomingPrintings, UPCOMING_STORAGE_KEY } from "../src/upcoming-printings.mjs";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const card = (name, changes = {}) => ({ name, set_name: "New Set", released_at: "2027-02-05", layout: "normal", type_line: "Artifact", finishes: ["nonfoil"], lang: "en", reprint: true, ...changes });
const answer = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
function storageOf({ fails = false } = {}) {
  const map = new Map();
  return { map, get: async (key) => map.get(key) ?? null, set: async (key, value) => { if (fails) throw new Error("QUOTA"); map.set(key, value); } };
}

// names: one key on both sites
assert.equal(cardNameKey("Swamp (V.2)"), "swamp");
assert.equal(cardNameKey("Lim-Dûl's Vault"), cardNameKey("Lim-Dul's Vault"));
assert.equal(cardNameKey("Æther Vial"), cardNameKey("Aether Vial"));
assert.equal(cardNameKey("Halo Fountain // Halo Fountain"), "halo fountain");
assert.equal(cardNameKey("Fire // Ice"), "fire / ice");

// what is kept
{
  const kept = compactUpcoming([
    card("Kept", { cardmarket_id: 5, prices: { eur: "9" } }), card("Out today", { released_at: "2026-12-24" }), card("Token", { layout: "token" }),
    card("Forest", { type_line: "Basic Land — Forest" }), card("Big", { oversized: true }), card("No date", { released_at: null }), null
  ], { now: NOW });
  assert.deepEqual(kept, [{ name: "Kept", setName: "New Set", releasedAt: "2027-02-05", finishes: ["nonfoil"], language: "en", firstPrinting: false, idProduct: 5 }], "no prices are stored");
}

// download: general question, all pages, pause between them
{
  const calls = [], waits = [], storage = storageOf();
  const next = "https://api.scryfall.com/cards/search?page=2";
  const result = await downloadUpcomingPrintings({
    storage, now: NOW, wait: async (ms) => waits.push(ms),
    fetchImpl: async (url) => { calls.push(url); return calls.length === 1 ? answer({ data: [card("One")], has_more: true, next_page: next }) : answer({ data: [card("Two")], has_more: false }); }
  });
  assert.equal(result.ok, true);
  assert.equal(new URL(calls[0]).searchParams.get("q"), "date>2026-12-24 game:paper", "names no card of the user");
  assert.equal(calls[1], next);
  assert.equal(calls.length, 2);
  assert.ok(waits.length === 1 && waits[0] >= 500, "at most two searches a second");
  assert.deepEqual(storage.map.get(UPCOMING_STORAGE_KEY).printings.map((entry) => entry.name), ["One", "Two"]);
}

// nothing announced is an answer; failures keep what was stored
{
  const storage = storageOf();
  assert.deepEqual((await downloadUpcomingPrintings({ storage, now: NOW, fetchImpl: async () => answer({}, 404) })).upcoming.printings, []);
  const before = storage.map.get(UPCOMING_STORAGE_KEY);
  for (const [label, fetchImpl] of [
    ["too many requests", async () => answer({}, 429)],
    ["offline", async () => { throw new TypeError("Failed to fetch"); }],
    ["other shape", async () => answer({ hello: 1 })],
    ["second page fails", async (url) => (url.includes("page=2") ? answer({}, 500) : answer({ data: [card("One")], has_more: true, next_page: "https://api.scryfall.com/cards/search?page=2" }))],
    ["next page elsewhere", async () => answer({ data: [], has_more: true, next_page: "https://example.com/" })],
    ["endless", async () => answer({ data: [], has_more: true, next_page: "https://api.scryfall.com/cards/search?page=2" })]
  ]) {
    const result = await downloadUpcomingPrintings({ storage, now: NOW + 1, fetchImpl, wait: async () => {} });
    assert.equal(result.ok, false, label);
    assert.match(result.error, /Scryfall/, label);
    assert.equal(storage.map.get(UPCOMING_STORAGE_KEY), before, label);
  }
  assert.match((await downloadUpcomingPrintings({ storage: storageOf({ fails: true }), now: NOW, fetchImpl: async () => answer({ data: [] }) })).error, /saved/);
}

// lookup
{
  const upcoming = { schemaVersion: 1, savedAt: NOW, printings: compactUpcoming([card("Late", { released_at: "2027-04-09" }), card("Late"), card("Nezumi Shortfang // Stabwhisker the Odious")], { now: NOW }) };
  const lookup = createUpcomingLookup(upcoming, { now: NOW });
  assert.deepEqual(lookup.printingsOf("Late (V.1)").map((entry) => entry.releasedAt), ["2027-02-05", "2027-04-09"]);
  assert.equal(lookup.printingsOf("Nezumi Shortfang").length, 1, "Cardmarket names some flip cards by the first side only");
  assert.deepEqual(lookup.printingsOf("Other"), []);
  assert.equal(lookup.stale, false);
  const later = createUpcomingLookup(upcoming, { now: Date.parse("2027-02-05T00:00:00Z") });
  assert.deepEqual([later.stale, later.printingsOf("Late").length], [true, 1], "a released version drops out");
  for (const broken of [null, {}, { schemaVersion: 2, savedAt: NOW, printings: [] }]) assert.equal(createUpcomingLookup(broken), null);
}

console.log("✓ upcoming-printings: names, stored fields, download, failures, lookup");
