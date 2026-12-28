// What is asked of Scryfall about one card, what is kept of the answer, and for how long. Invented data.
import assert from "node:assert/strict";
import { CARD_FACTS_KEY, CARD_FACTS_MAX_AGE_MS, compactFacts, createCardFacts, hasCardFacts } from "../src/card-facts.mjs";

const now = Date.parse("2026-12-26T12:00:00Z");
const card = (over) => ({ name: "Invented Cavern", released_at: "2013-09-27", set: "abc", set_name: "Set ABC", set_type: "expansion", layout: "normal", oracle_id: "oracle-1",
  edhrec_rank: 163, reserved: false, legalities: { standard: "legal" }, reprint: true, finishes: ["nonfoil"], lang: "en", type_line: "Land", ...over });

const facts = compactFacts([
  card({ released_at: "2022-01-28", set: "xyz", set_name: "Set XYZ" }), card(), card({ collector_number: "2" }),
  card({ released_at: "1993-12-10", set: "ced", set_type: "memorabilia" }), card({ released_at: "2027-02-05", set: "new", set_name: "Next Set", cardmarket_id: 7 }),
  card({ name: "Other // Invented Cavern", oracle_id: "oracle-2" }), card({ layout: "art_series", set: "art" })
], "Invented Cavern (V.2)", now);
assert.deepEqual(facts.sets, [{ code: "abc", name: "Set ABC", day: "2013-09-27" }, { code: "xyz", name: "Set XYZ", day: "2022-01-28" }], "each set once, oldest first, no collector edition, nothing that is not out");
assert.deepEqual([facts.found, facts.oracleId, facts.rank, facts.reserved, facts.standard], [true, "oracle-1", 163, false, true]);
assert.deepEqual(facts.upcoming.map((one) => [one.setName, one.releasedAt, one.idProduct]), [["Next Set", "2027-02-05", 7]]);
assert.equal(compactFacts([card({ name: "Invented Cavern // Back Side" })], "Invented Cavern", now).found, true, "Cardmarket names some cards by their front");
assert.deepEqual(compactFacts([], "Goat Token", now), { savedAt: now, found: false });
assert.equal(compactFacts([card({ edhrec_rank: undefined })], "Invented Cavern", now).rank, null);
assert.deepEqual(["Forest", "snow-covered island", "Wastes", "Forest Bear"].map(hasCardFacts), [false, false, false, true]);

const saved = new Map(), asked = [];
const storage = { get: async (key) => structuredClone(saved.get(key)) ?? null, set: async (key, value) => { saved.set(key, structuredClone(value)); } };
let time = now, answer = () => ({ ok: true, status: 200, json: async () => ({ data: [card()], has_more: false }) });
const fetchImpl = async (url, options) => { asked.push([String(url), options]); return answer(url); };
const make = () => createCardFacts({ storage, fetchImpl, now: () => time, wait: async () => {} });
let source = make();
assert.equal(await source.read("Invented Cavern"), null);
const [one, two] = await Promise.all([source.ask("Invented Cavern"), source.ask("Invented Cavern")]);
assert.deepEqual([one.ok, two.facts.rank, asked.length], [true, 163, 1], "asked once");
const url = new URL(asked[0][0]);
assert.deepEqual([url.origin + url.pathname, url.searchParams.get("q"), url.searchParams.get("unique")], ["https://api.scryfall.com/cards/search", '!"Invented Cavern" game:paper', "prints"]);
assert.deepEqual([asked[0][1].credentials, asked[0][1].referrerPolicy], ["omit", "no-referrer"]);
source = make();
assert.equal((await source.ask("Invented Cavern")).facts.rank, 163);
assert.equal(asked.length, 1, "kept for a week, also after a restart");
time += CARD_FACTS_MAX_AGE_MS;
await source.ask("Invented Cavern");
assert.equal(asked.length, 2);
// An answer from a version that did not keep what the card does yet is asked again, not shown without it.
const older = saved.get(CARD_FACTS_KEY);
delete older.cards["invented cavern"].does;
source = make();
assert.equal(await source.read("Invented Cavern"), null);
assert.equal((await source.ask("Invented Cavern")).facts.does, "", "a land has no role");
assert.equal(asked.length, 3);
assert.equal((await source.ask("Invented Cavern")).ok && asked.length, 3, "and then kept");
// Quotes in a name do not end the question.
await source.ask('Pang Tong, ""Young Phoenix""');
assert.equal(new URL(asked.at(-1)[0]).searchParams.get("q"), '!"Pang Tong, Young Phoenix" game:paper');
// Unknown cards are remembered too; a failure is not.
answer = () => ({ ok: false, status: 404 });
assert.equal((await source.ask("Goat Token")).facts.found, false);
answer = () => ({ ok: false, status: 503 });
assert.deepEqual(await source.ask("Broken Card"), { ok: false, error: "Scryfall did not answer (HTTP 503)." });
assert.equal(await source.read("Broken Card"), null);
answer = () => ({ ok: true, status: 200, json: async () => ({ data: [card()], has_more: true, next_page: "https://example.org/next" }) });
assert.match((await source.ask("Odd Card")).error, /unexpected address/);
// Never more than 60 cards, the newest stay.
answer = () => ({ ok: true, status: 200, json: async () => ({ data: [], has_more: false }) });
for (let i = 0; i < 65; i++) { time += 1; await source.ask(`Card ${i}`); }
const kept = Object.keys(saved.get(CARD_FACTS_KEY).cards);
assert.deepEqual([kept.length, kept.includes("card 64"), kept.includes("card 0")], [60, true, false]);
console.log("✓ card facts: question, answer, a week, failures");
