// User-initiated price guide download: validate, compact, store, resolve "Any expansion" watches.
// fetch and storage are mocked; nothing here touches the network.
import assert from "node:assert/strict";
import { PRICE_GUIDE_STORAGE_KEY, createPriceGuideLookup } from "../src/price-guide.mjs";
import {
  compactPriceGuide, describePriceGuide, downloadPriceGuide, createRawStorageAdapter
} from "../src/price-guide-loader.mjs";
import { UNRESOLVED_LOOKUP_NOTE, resolvePendingForm, resolveWatchIntent } from "../src/watchlist-ui.mjs";
import { evaluateWatchlistSignals } from "../src/watchlist-signals.mjs";
import { updateAlerts } from "../src/watchlist-alerts.mjs";

const NOW = Date.parse("2026-12-21T12:00:00Z");
const priceGuideFile = {
  version: 1, createdAt: "2026-12-21T02:46:53+0100",
  priceGuides: [
    { idProduct: 9040, idCategory: 1, avg: 107.68, low: 90, trend: 106.25, avg1: 1, avg7: 1, avg30: 1, "avg-foil": null, "low-foil": null, "trend-foil": 0 },
    { idProduct: 9041, idCategory: 1, avg: 2, low: 1.5, trend: 1.8, "low-foil": 4, "trend-foil": 5 },
    { idProduct: 9999, idCategory: 1, avg: 1, low: 1, trend: 1 } // no product-list entry: cannot be resolved, dropped
  ]
};
const productListFile = {
  version: 1, createdAt: "2026-12-21T10:41:52+0100",
  products: [
    { idProduct: 9040, name: "Ancient Tomb", idCategory: 1, categoryName: "Magic Single", idExpansion: 19, idMetacard: 172, dateAdded: "2007-01-01 00:00:00" },
    { idProduct: 9041, name: "Other", idCategory: 1, categoryName: "Magic Single", idExpansion: 19, idMetacard: 90410, dateAdded: "x" },
    { idProduct: 5, name: "No price", idCategory: 1, idExpansion: 3, idMetacard: 55 }
  ]
};

function mockFetch(overrides = {}) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    if (overrides[url]) return overrides[url];
    const body = url.includes("priceGuide") ? priceGuideFile : productListFile;
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  };
  impl.calls = calls;
  return impl;
}
function mockStorage({ failSet = null } = {}) {
  const map = new Map();
  return { map, async get(key) { return map.has(key) ? structuredClone(map.get(key)) : null; },
    async set(key, value) { if (failSet) throw new Error(failSet); map.set(key, structuredClone(value)); } };
}

// compact: only the fields the app uses, as compact rows, still readable through the lookup
const cache = compactPriceGuide({ priceGuide: priceGuideFile, productList: productListFile, savedAt: NOW });
assert.equal(cache.schemaVersion, 1);
assert.equal(cache.priceGuideCreatedAt, "2026-12-21T02:46:53+0100");
assert.equal(cache.savedAt, NOW);
assert.equal(cache.rows.length, 3, "9999 has no product entry; 9040, 9041 and 5 remain");
assert.ok(!JSON.stringify(cache).includes("avg30"), "unused price fields are dropped");
assert.deepEqual(cache.names, { 172: "Ancient Tomb", 90410: "Other", 55: "No price" }, "one name per card, for the watchlist search");
assert.ok(!JSON.stringify(cache.rows).includes("Ancient Tomb"), "rows stay compact: names are not repeated per printing");
const lookup = createPriceGuideLookup(cache);
assert.equal(lookup.productFor(9040).idMetacard, 172);
assert.equal(lookup.lowFor({ idProduct: 9040 }), 90);
assert.equal(lookup.trendFor({ idProduct: 9040, foil: true }), null, "trend 0 = no data");
assert.equal(lookup.lowFor({ idProduct: 9041, foil: true }), 4);
assert.equal(lookup.productFor(5).idMetacard, 55);
assert.deepEqual(lookup.printingsOf(172).map((p) => p.idProduct), [9040]);

// validation
for (const [label, pg, pl] of [
  ["no priceGuides array", { createdAt: "2026-12-21T02:46:53+0100" }, productListFile],
  ["no createdAt", { priceGuides: [] }, productListFile],
  ["bad createdAt", { createdAt: "yesterday", priceGuides: priceGuideFile.priceGuides }, productListFile],
  ["no products array", priceGuideFile, { createdAt: "2026-12-21T10:41:52+0100" }],
  ["no usable product rows", priceGuideFile, { createdAt: "2026-12-21T10:41:52+0100", products: [{ idProduct: 1, name: "no metacard" }] }]
]) assert.throws(() => compactPriceGuide({ priceGuide: pg, productList: pl }), /./, label);

// download + store (success)
{
  const storage = mockStorage(); const fetchImpl = mockFetch();
  const result = await downloadPriceGuide({ storage, fetchImpl, now: NOW });
  assert.equal(result.ok, true);
  assert.deepEqual(fetchImpl.calls, [
    "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json",
    "https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_1.json"], "only the two public S3 files");
  assert.deepEqual(storage.map.get(PRICE_GUIDE_STORAGE_KEY), result.cache);
  assert.ok(result.bytes > 0 && result.bytes === JSON.stringify(result.cache).length);
}
// failures store nothing
for (const [label, fetchImpl, storage, pattern] of [
  ["http error", mockFetch({ "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json": { ok: false, status: 503 } }), mockStorage(), /503/],
  ["network error", async () => { throw new TypeError("Failed to fetch"); }, mockStorage(), /Failed to fetch|connection/i],
  ["invalid json", mockFetch({ "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json": { ok: true, status: 200, json: async () => { throw new SyntaxError("bad"); } } }), mockStorage(), /valid/i],
  ["invalid shape", mockFetch({ "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json": { ok: true, status: 200, json: async () => ({ hello: 1 }) } }), mockStorage(), /priceGuides/],
  ["quota", mockFetch(), mockStorage({ failSet: "QUOTA_BYTES quota exceeded" }), /storage/i]
]) {
  const result = await downloadPriceGuide({ storage, fetchImpl, now: NOW });
  assert.equal(result.ok, false, label);
  assert.match(result.error, pattern, label);
  assert.equal(storage.map.size, 0, `${label}: nothing stored`);
}
// a failed refresh keeps the previously stored guide
{
  const storage = mockStorage(); await downloadPriceGuide({ storage, fetchImpl: mockFetch(), now: NOW });
  const before = structuredClone(storage.map.get(PRICE_GUIDE_STORAGE_KEY));
  const failed = await downloadPriceGuide({ storage, fetchImpl: async () => ({ ok: false, status: 500 }), now: NOW + 1 });
  assert.equal(failed.ok, false);
  assert.deepEqual(storage.map.get(PRICE_GUIDE_STORAGE_KEY), before);
}

// raw chrome.storage-style adapter
{
  const raw = new Map();
  const adapter = createRawStorageAdapter({ async get(k) { return raw.has(k) ? { [k]: raw.get(k) } : {}; }, async set(o) { for (const [k, v] of Object.entries(o)) raw.set(k, v); } });
  await adapter.set("k", { a: 1 }); assert.deepEqual(await adapter.get("k"), { a: 1 }); assert.equal(await adapter.get("none"), null);
}

// age text
assert.equal(describePriceGuide(null, NOW).text, "Price guide not loaded.");
assert.equal(describePriceGuide(null, NOW).loaded, false);
const age = describePriceGuide(cache, NOW);
assert.equal(age.loaded, true);
assert.match(age.text, /^Price guide from 21 Dec 2026/);
assert.equal(age.stale, false);
assert.equal(describePriceGuide(cache, NOW + 3 * 86400000).stale, true);

// open Ancient Tomb form: load resolves metacardId immediately
{
  const intent = { cardName: "Ancient Tomb", printing: { name: "Ancient Tomb" }, finish: "nonfoil", quantity: 1, source: "wants", lookupProductId: "9040" };
  const form = { dataset: { lookupPending: "1" }, elements: { metacardId: { value: "" }, productId: { required: true, value: "" } } };
  assert.equal(resolveWatchIntent(intent, null).note, UNRESOLVED_LOOKUP_NOTE);
  const storage = mockStorage();
  assert.equal(resolvePendingForm(form, intent, null), false, "no guide: stays pending");
  assert.equal(form.dataset.lookupPending, "1");
  const loaded = await downloadPriceGuide({ storage, fetchImpl: mockFetch(), now: NOW });
  assert.equal(resolvePendingForm(form, intent, storage.map.get(PRICE_GUIDE_STORAGE_KEY)), true);
  assert.equal(form.elements.metacardId.value, "172");
  assert.equal(form.elements.productId.required, false);
  assert.equal(form.elements.productId.value, "");
  assert.equal(form.dataset.lookupPending, "");
  // a guide without that product leaves it pending
  const other = { ...intent, lookupProductId: "123456" };
  const form2 = { dataset: { lookupPending: "1" }, elements: { metacardId: { value: "" }, productId: { required: true, value: "" } } };
  assert.equal(resolvePendingForm(form2, other, loaded.cache), false);
  assert.equal(form2.elements.metacardId.value, "");
  assert.equal(form2.dataset.lookupPending, "1");
}

// the compact guide also drives price signals and alerts (not just the lookup)
{
  const entry = { id: "w1", cardName: "Ancient Tomb", printing: { productId: "9040" }, finish: "nonfoil", quantity: 1, targetCents: 10000, targetBasis: "unit", filters: {}, paused: false };
  const signals = evaluateWatchlistSignals([entry], { cache, lookup: createPriceGuideLookup(cache), freshness: "fresh" }, { now: NOW });
  assert.equal(signals.entries[0].metrics.find((m) => m.metric === "low")?.valueCents, 9000);
  const { added } = updateAlerts({ schemaVersion: 1, enabled: true, muted: [], history: [], crossings: {} }, [entry], cache, {}, NOW);
  assert.ok(added.length > 0, "alerts read the compact guide");
}

// size on a realistic scale: 125k printings must stay far below chrome.storage.local's 10 MB
{
  const priceGuides = []; const products = [];
  for (let i = 1; i <= 125000; i += 1) {
    priceGuides.push({ idProduct: i, idCategory: 1, avg: 1.23, low: 0.5, trend: 1.17, avg1: 1, avg7: 1, avg30: 1, "avg-foil": 2.5, "low-foil": 1.99, "trend-foil": 2.35, "avg1-foil": 1, "avg7-foil": 1, "avg30-foil": 1 });
    products.push({ idProduct: i, name: `Realistic Card Name ${i % 80000}`, idCategory: 1, categoryName: "Magic Single", idExpansion: 1 + (i % 400), idMetacard: 100000 + (i % 80000), dateAdded: "2007-01-01 00:00:00" });
  }
  const big = compactPriceGuide({ priceGuide: { createdAt: priceGuideFile.createdAt, priceGuides }, productList: { createdAt: productListFile.createdAt, products }, savedAt: NOW });
  const bytes = JSON.stringify(big).length;
  console.log(`compact guide, 125k printings: ${(bytes / 1048576).toFixed(1)} MB`);
  assert.equal(big.rows.length, 125000);
  assert.ok(bytes < 8 * 1024 * 1024, `compact guide is ${bytes} bytes`);
}

console.log("✓ price guide loader: validate, compact, store, failure keeps storage untouched, resolves pending Any-expansion form, alerts/signals read compact rows");
