import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  PRICE_GUIDE_MAX_AGE_MS,
  PRICE_GUIDE_STORAGE_KEY,
  buildPriceGuideCache,
  createChromePriceGuideStorage,
  createPriceGuideLookup,
  loadPriceGuide
} from "../src/price-guide.mjs";

const fixture = JSON.parse(await readFile(new URL("./fixtures/price-guide-2026-12.json", import.meta.url), "utf8"));
const fixtureLookup = createPriceGuideLookup(fixture);
const referenced = fixture.products.filter((product) => product.referenced);
assert.ok(referenced.length > 0);
for (const product of referenced) {
  assert.equal(fixtureLookup.productFor(product.idProduct)?.idProduct, product.idProduct);
}
const regular = referenced.find((product) => product.trend > 0 && product["trend-foil"] > 0);
assert.ok(regular);
assert.equal(fixtureLookup.lowFor({ idProduct: regular.idProduct }), regular.low);
assert.equal(fixtureLookup.lowFor({ idProduct: regular.idProduct, foil: true }), regular["low-foil"]);
assert.equal(fixtureLookup.trendFor({ idProduct: regular.idProduct }), regular.trend);
assert.equal(fixtureLookup.trendFor({ idProduct: regular.idProduct, foil: true }), regular["trend-foil"]);
const zeroFoil = fixture.products.find((product) => product["trend-foil"] === 0);
assert.ok(zeroFoil);
assert.equal(fixtureLookup.trendFor({ idProduct: zeroFoil.idProduct, foil: true }), null);
const zeroTrend = fixture.products.find((product) => product.trend === 0);
if (zeroTrend) assert.equal(fixtureLookup.trendFor({ idProduct: zeroTrend.idProduct }), null);
assert.equal(fixtureLookup.trendFor({ idProduct: 999999999 }), null);

const ancientTombs = fixture.products.filter((product) => product.name === "Ancient Tomb");
assert.ok(ancientTombs.length > 1, "Fixture has multiple printings for one metacard.");
assert.equal(new Set(ancientTombs.map((product) => product.idProduct)).size, ancientTombs.length);
assert.ok(fixtureLookup.printingsOf(ancientTombs[0].idMetacard).length > 1);

const sourceList = {
  createdAt: "2026-12-20T02:00:00Z",
  products: [
    { idProduct: 10, idMetacard: 5, name: "Same Card", idExpansion: 1 },
    { idProduct: 11, idMetacard: 5, name: "Same Card", idExpansion: 2 },
    { idProduct: 12, idMetacard: 6, name: "Other Card", idExpansion: 1 }
  ]
};
const sourceGuide = {
  createdAt: "2026-12-20T01:00:00Z",
  priceGuides: [
    { idProduct: 10, trend: 3.25, "trend-foil": 0 },
    { idProduct: 11, trend: 9.5, "trend-foil": 6.75 },
    { idProduct: 12, trend: 0, avg30: 22 }
  ]
};
const compact = buildPriceGuideCache({ priceGuide: sourceGuide, productList: sourceList, productIds: [10], savedAt: 1234 });
assert.deepEqual(compact.products.map((product) => product.idProduct), [10, 11], "Keep requested product and distinct printings only.");
assert.equal(compact.products.find((product) => product.idProduct === 10).idExpansion, 1);
const compactLookup = createPriceGuideLookup(compact);
assert.equal(compactLookup.lowFor({ idProduct: 10 }), null, "Zero low is unavailable.");
assert.equal(compactLookup.lowFor({ idProduct: 10, foil: true }), null);
assert.equal(compactLookup.trendFor({ idProduct: 10 }), 3.25);
assert.equal(compactLookup.trendFor({ idProduct: 10, foil: true }), null, "Missing/zero foil trend is unavailable.");
assert.equal(compactLookup.trendFor({ idProduct: 11 }), 9.5, "A sibling printing retains its own trend.");
assert.equal(compactLookup.trendFor({ idProduct: 12 }), null, "Zero trend stays unavailable even if avg30 exists.");

let chromeData = {};
const chromeStorage = createChromePriceGuideStorage({
  async get(key) { return { [key]: chromeData[key] }; },
  async set(values) { chromeData = { ...chromeData, ...values }; }
});
await chromeStorage.set(PRICE_GUIDE_STORAGE_KEY, compact);
assert.equal((await chromeStorage.get(PRICE_GUIDE_STORAGE_KEY)).savedAt, 1234);

let stored = null;
const storage = {
  async get(key) { assert.equal(key, PRICE_GUIDE_STORAGE_KEY); return stored; },
  async set(key, value) { assert.equal(key, PRICE_GUIDE_STORAGE_KEY); stored = value; }
};
let downloads = 0;
const fakeFetch = async (url) => {
  downloads += 1;
  return { ok: true, async json() { return url.includes("priceGuide") ? sourceGuide : sourceList; } };
};
const first = await loadPriceGuide({ productIds: [10], storage, fetchImpl: fakeFetch, now: 5000 });
assert.equal(first.ok, true);
assert.equal(first.freshness, "fresh");
assert.equal(downloads, 2);
assert.equal(stored.savedAt, 5000);
assert.equal(first.cache.products.length, 2);
const cached = await loadPriceGuide({ productIds: [10], storage, fetchImpl: fakeFetch, now: 5001 });
assert.equal(cached.freshness, "fresh");
assert.equal(downloads, 2, "Fresh cache avoids downloads.");
const expanded = await loadPriceGuide({ productIds: [10, 12], storage, fetchImpl: fakeFetch, now: 5002 });
assert.equal(downloads, 4, "Cache missing newly requested demand is refreshed.");
assert.ok(expanded.cache.requestedProductIds.includes(12));

const staleTime = 5002 + PRICE_GUIDE_MAX_AGE_MS;
const stale = await loadPriceGuide({ productIds: [10, 12], storage, fetchImpl: async () => ({ ok: false, status: 503 }), now: staleTime });
assert.equal(stale.ok, false);
assert.equal(stale.freshness, "stale");
assert.ok(stale.lookup.trendFor({ idProduct: 10 }) > 0, "Stale data remains available with a warning result.");
const missing = await loadPriceGuide({ productIds: [10], storage: { async get() { return null; }, async set() {} }, fetchImpl: async () => { throw new Error("offline"); }, now: 9 });
assert.equal(missing.freshness, "missing");
assert.equal(missing.lookup.trendFor({ idProduct: 10 }), null);

console.log(`Price guide tests passed (${referenced.length} referenced fixture products; fixture subset ${Buffer.byteLength(JSON.stringify(fixture.products))} bytes; 2-product synthetic cache ${Buffer.byteLength(JSON.stringify(compact))} bytes).`);
