// "Any printing" with printings left out: they never count, wherever a price hit is decided.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createWatchlistStore, validateWatchEntry } from "../src/watchlist.mjs";
import { guidePrices, priceHit } from "../src/price-hit.mjs";
import { matchWatchOffers } from "../src/watchlist-offers.mjs";
import { updateAlerts, alertText } from "../src/watchlist-alerts.mjs";
import { watchCheck } from "../src/watch-check.mjs?v=20261226p1";
import { countablePrintings, formFromWatch, watchEdits, watchFromForm, watchlistModel, WATCH_FORM_DEFAULTS } from "../src/panel-watchlist.mjs?v=20261226p1";
import { shockListText, shockTargets } from "../src/shock-email-list.mjs";
import { buildShippingIndex } from "../src/parser.mjs?v=20261226p1";

const records = buildShippingIndex(JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8")));
const now = Date.parse("2026-12-26T12:00:00Z");
const day = "2026-12-26T02:45:00Z";
const guide = {
  priceGuideCreatedAt: day, productListCreatedAt: day, names: { 7: "Sol Ring" },
  products: [{ idProduct: 101, idExpansion: 1, idMetacard: 7, low: 2, trend: 3 }, { idProduct: 102, idExpansion: 2, idMetacard: 7, low: 8, trend: 9 },
    { idProduct: 103, idExpansion: 2, idMetacard: 7, low: 12, trend: 13 }]
};
const form = { ...WATCH_FORM_DEFAULTS, metacardId: "7", name: "Sol Ring", price: "5.00" };
const stamped = (rule) => ({ ...rule, id: "w1", paused: false, createdAt: day, updatedAt: day });
const all = validateWatchEntry(stamped(watchFromForm(form)));
const some = validateWatchEntry(stamped(watchFromForm({ ...form, excluded: ["101"] })));

// Saved only when something is left out, so older watches stay as they were.
assert.equal("excluded" in all.printing, false);
assert.deepEqual(some.printing.excluded, ["101"]);
assert.throws(() => validateWatchEntry({ ...all, printing: { productId: "101", excluded: ["102"] } }), /cannot exclude/);
assert.throws(() => validateWatchEntry({ ...all, printing: { metacardId: "7", excluded: ["x"] } }), /product IDs/);
{
  const values = {};
  const store = createWatchlistStore({ storage: { get: async (key) => ({ [key]: values[key] }), set: async (data) => Object.assign(values, structuredClone(data)) } });
  await store.save([some]);
  assert.deepEqual((await store.load())[0].printing.excluded, ["101"]);
}

// The price, the hit and the row use the printings that count.
assert.equal(guidePrices(guide, all.printing).productId, "101");
assert.deepEqual(guidePrices(guide, some.printing), { low: 8, trend: 9, productId: "102" });
assert.ok(priceHit(all, { guide, now }));
assert.equal(priceHit(some, { guide, now }), null);
{
  const [row] = watchlistModel({ guide, entries: [some], now }).watches;
  assert.equal(row.state, "watching");
  assert.match(row.sub, /All printings but 1/);
}

// Editing keeps the choice; changing to one printing drops it.
assert.deepEqual(formFromWatch(some, guide).excluded, ["101"]);
assert.deepEqual(watchEdits(some, formFromWatch(some, guide)).printing, { metacardId: "7", name: "Sol Ring", excluded: ["101"] });
assert.deepEqual(watchEdits(some, { ...formFromWatch(some, guide), printing: "one", productId: "102" }).printing, { productId: "102" });
assert.deepEqual(countablePrintings(guide, "7").map(([id, set]) => [id, /print [12]$/.test(set)]).sort(), [["101", false], ["102", true], ["103", true]]);

// Alerts: none for a printing that is left out, and ticking it again does not repeat what was already there.
{
  const state = { enabled: true, muted: [], history: [], crossings: {} };
  assert.equal(updateAlerts(state, [some], guide, {}, now).added.length, 0);
  const first = updateAlerts(state, [all], guide, {}, now);
  assert.equal(first.added.length, 1);
  const later = { ...some, updatedAt: new Date(now + 1000).toISOString() };
  const narrowed = updateAlerts(first.next, [later], guide, {}, now + 2000);
  const back = updateAlerts(narrowed.next, [{ ...all, updatedAt: new Date(now + 3000).toISOString() }], guide, {}, now + 4000);
  assert.deepEqual([narrowed.added.length, back.added.length], [0, 0]);
  const hit = updateAlerts(state, [{ ...some, targetCents: 900 }], guide, {}, now).added[0];
  assert.match(alertText(hit), /Cheapest of your printings/);
}

// A seller's offer of a left-out printing does not match.
{
  const offer = { idArticle: 1, productId: "101", metacardId: "7", cardName: "Sol Ring", foil: false, condition: "NM", language: "English", price: 2, available: 1, sellerName: "Seller01" };
  const [row] = matchWatchOffers(some, { capturedAt: new Date(now).toISOString(), offers: [offer] }, now).rows;
  assert.ok(row.rejected.includes("printing"));
}

// "Check in Germany" does not count such a copy either.
{
  const reading = (rule) => {
    const offers = [{ idArticle: "1", productId: "101", idExpansion: 1, sellerCountry: "Germany", sellerName: "Seller01", price: 2, foil: false, extras: [] }];
    const key = "Cards/Sol-Ring?language=1&minCondition=3#all";
    return watchCheck(rule, { readings: [{ key, capturedAt: new Date(now).toISOString(), offers, countries: [], more: false, filterApplied: true, shown: 1, lastPrice: 2 }],
      records, now });
  };
  assert.equal(reading(all).verdict, "worth");
  assert.equal(reading(some).offer, null);
}

// Shock emails: the printings left out go with the card; a wants list that takes any printing wins.
{
  assert.equal(shockListText(shockTargets({ entries: [some] })).split("\n")[1], "card 7 nonfoil not=101 Sol Ring");
  const lists = [{ id: "1", capture: { data: { wants: [{ idProduct: "102", cardName: "Sol Ring", productPath: "card", foil: "no" }] } } }];
  assert.equal(shockListText(shockTargets({ entries: [some], lists, listIds: ["1"], guide })).split("\n")[1], "card 7 nonfoil Sol Ring");
}

console.log("✓ watchlist printings: left-out printings never count for price, hit, alert, seller offer, delivered check or shock emails");
