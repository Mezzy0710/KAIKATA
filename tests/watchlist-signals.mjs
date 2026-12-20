import assert from "node:assert/strict";
import {
  buildPriceGuideCache,
  createPriceGuideLookup,
  PRICE_GUIDE_MAX_AGE_MS
} from "../src/price-guide.mjs";
import { evaluateWatchlistSignals, watchedProductIds } from "../src/watchlist-signals.mjs";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const sourceGuide = {
  createdAt: "2026-12-20T06:00:00Z",
  priceGuides: [
    { idProduct: 10, low: 2.5, trend: 3.25, "low-foil": 8.5, "trend-foil": 9 },
    { idProduct: 11, low: 1.99, trend: 2, "low-foil": 0, "trend-foil": 0 },
    { idProduct: 12, low: 0, trend: null, "low-foil": 0, "trend-foil": 0 }
  ]
};
const productList = {
  createdAt: "2026-12-20T06:00:00Z",
  products: [
    { idProduct: 10, idMetacard: 5, name: "Same Card", idExpansion: 1 },
    { idProduct: 11, idMetacard: 5, name: "Same Card", idExpansion: 2 },
    { idProduct: 12, idMetacard: 6, name: "Missing Prices", idExpansion: 3 }
  ]
};
const cache = buildPriceGuideCache({ priceGuide: sourceGuide, productList, productIds: [10, 11, 12], savedAt: NOW - 1000 });
const guide = { cache, lookup: createPriceGuideLookup(cache), freshness: "fresh" };
const rule = (overrides = {}) => ({
  id: "watch-1", cardName: "Same Card", printing: { productId: "10", metacardId: "5" },
  finish: "nonfoil", quantity: 2, targetCents: 325, targetBasis: "unit", paused: false, ...overrides
});

assert.deepEqual(watchedProductIds([rule(), rule({ id: "watch-2", printing: { productId: "11" } }), rule({ printing: { metacardId: "5" } })]), [10, 11]);

// Inclusive integer-cent boundaries: low and trend equal to the ceiling both trigger.
{
  const result = evaluateWatchlistSignals([rule()], guide, { now: NOW });
  assert.equal(result.freshness, "fresh");
  assert.equal(result.guideDate, sourceGuide.createdAt);
  assert.equal(result.entries[0].status, "triggered");
  assert.deepEqual(result.entries[0].metrics.map((metric) => [metric.metric, metric.valueCents, metric.triggered]), [
    ["low", 250, true], ["trend", 325, true]
  ]);
  assert.equal(result.triggered.length, 2);
  assert.equal(result.marketSignalOnly, true);
}

// One cent above target does not trigger; the low metric can independently trigger.
{
  const result = evaluateWatchlistSignals([rule({ targetCents: 249 })], guide, { now: NOW });
  assert.deepEqual(result.entries[0].metrics.map((metric) => metric.triggered), [false, false]);
  const lowOnly = evaluateWatchlistSignals([rule({ targetCents: 250 })], guide, { now: NOW });
  assert.deepEqual(lowOnly.entries[0].metrics.map((metric) => metric.triggered), [true, false]);
}

// Foil metrics never borrow regular values, and exact product ids keep printings separate.
{
  const foil = evaluateWatchlistSignals([rule({ finish: "foil", targetCents: 900 })], guide, { now: NOW });
  assert.deepEqual(foil.entries[0].metrics.map((metric) => metric.valueCents), [850, 900]);
  assert.equal(foil.entries[0].triggered, true);
  const sibling = evaluateWatchlistSignals([rule({ printing: { productId: "11", metacardId: "5" }, targetCents: 199 })], guide, { now: NOW });
  assert.equal(sibling.entries[0].metrics[0].valueCents, 199);
  assert.equal(sibling.entries[0].printing.productId, "11");
  assert.equal(sibling.entries[0].triggered, true);
}

// Missing and zero metrics are unavailable, never free and never triggering.
{
  const missing = evaluateWatchlistSignals([rule({ printing: { productId: "12", metacardId: "6" }, targetCents: 500 })], guide, { now: NOW });
  assert.equal(missing.entries[0].status, "unavailable");
  assert.deepEqual(missing.entries[0].metrics.map((metric) => metric.reason), ["price-zero", "price-missing-or-invalid"]);
  assert.equal(missing.triggered.length, 0);
  const noCoverage = evaluateWatchlistSignals([rule({ printing: { productId: "999" } })], guide, { now: NOW });
  assert.equal(noCoverage.entries[0].status, "unavailable");
  assert.ok(noCoverage.entries[0].reasons.includes("printing-not-covered-by-guide"));
}

// Paused and delivered rules are explicit non-triggering outcomes.
{
  const paused = evaluateWatchlistSignals([rule({ paused: true })], guide, { now: NOW });
  assert.equal(paused.entries[0].status, "paused");
  assert.equal(paused.entries[0].triggered, false);
  assert.deepEqual(paused.entries[0].reasons, ["rule-paused"]);
  const delivered = evaluateWatchlistSignals([rule({ targetBasis: "delivered" })], guide, { now: NOW });
  assert.equal(delivered.entries[0].status, "unsupported");
  assert.deepEqual(delivered.entries[0].reasons, ["delivered-target-requires-a5"]);
}

// No exact printing id, stale cache, stale source date, or unknown source date may trigger.
{
  const byMetacardOnly = evaluateWatchlistSignals([rule({ printing: { metacardId: "5" } })], guide, { now: NOW });
  assert.equal(byMetacardOnly.entries[0].status, "unavailable");
  assert.deepEqual(byMetacardOnly.entries[0].reasons, ["exact-printing-id-unavailable"]);
  const staleCache = evaluateWatchlistSignals([rule()], { ...guide, freshness: "stale" }, { now: NOW });
  assert.equal(staleCache.entries[0].status, "stale");
  assert.equal(staleCache.triggered.length, 0);
  const ageBoundary = evaluateWatchlistSignals([rule()], guide, { now: NOW - 1000 + PRICE_GUIDE_MAX_AGE_MS });
  assert.equal(ageBoundary.entries[0].status, "stale");
  const oldGuideCache = { ...cache, savedAt: NOW, priceGuideCreatedAt: new Date(NOW - PRICE_GUIDE_MAX_AGE_MS).toISOString() };
  const oldGuide = evaluateWatchlistSignals([rule()], { cache: oldGuideCache, lookup: createPriceGuideLookup(oldGuideCache), freshness: "fresh" }, { now: NOW });
  assert.equal(oldGuide.entries[0].status, "stale");
  const unknownDateCache = { ...cache, savedAt: NOW, priceGuideCreatedAt: null };
  const unknownDate = evaluateWatchlistSignals([rule()], { cache: unknownDateCache, lookup: createPriceGuideLookup(unknownDateCache), freshness: "fresh" }, { now: NOW });
  assert.equal(unknownDate.entries[0].status, "unavailable");
}

console.log("Watchlist daily price signal tests passed (thresholds, integer cents, exact printing, finish, missing, stale, paused, delivered unsupported).");
