import assert from "node:assert/strict";
import {
  calculateWatchlistOpportunities,
  compareWatchlistBasketCosts
} from "../src/watchlist-opportunities.mjs";
import { matchWatchOffers } from "../src/watchlist-offers.mjs";

const now = Date.parse("2026-12-21T08:00:00Z");
const at = new Date(now).toISOString();
const day = 24 * 60 * 60 * 1000;
const seller = (name = "Seller", extra = {}) => ({
  sellerName: name, sellerCountry: "Germany", sellerLifetimeSales: 5, items: [], ...extra
});
const rule = (id, productId, changes = {}) => ({
  id, cardName: `Card ${productId}`, printing: { productId }, finish: "nonfoil",
  quantity: 1, targetCents: 500, targetBasis: "unit", filters: {}, paused: false,
  createdAt: at, updatedAt: at, ...changes
});
const offer = (id, productId, price, available = 1, extra = {}) => ({
  idArticle: String(id), productId: String(productId), metacardId: `m-${productId}`,
  cardName: `Card ${productId}`, expansion: "Test set", foil: false,
  conditionCode: "NM", language: "English", sellerName: "Seller", sellerCountry: "Germany",
  price, available, capturedAt: at, ...extra
});
const capture = (offers, extra = {}) => ({ capturedAt: at, offers, ...extra });
const rates = [
  { country: "Germany", destination: "Germany", method: "Letter 20g", price: 1, tracked: false, max_weight_g: 20, max_value_eur: 25, is_letter: true },
  { country: "Germany", destination: "Germany", method: "Letter 50g", price: 1.5, tracked: false, max_weight_g: 50, max_value_eur: 25, is_letter: true },
  { country: "Germany", destination: "Germany", method: "Tracked Letter 20g", price: 3, tracked: true, max_weight_g: 20, max_value_eur: 100, is_letter: true },
  { country: "Germany", destination: "Germany", method: "Tracked Parcel 100g", price: 4, tracked: true, max_weight_g: 100, max_value_eur: 500, is_letter: false }
];
const calculate = (entries, offers, { sellerInfo = seller(), captureInfo = {}, existingSellers = [], shippingRecords = rates } = {}) =>
  calculateWatchlistOpportunities({
    entries, captures: [{ seller: sellerInfo, capture: capture(offers, captureInfo) }],
    existingSellers, shippingRecords, now
  });

// Delivered targets cap all copies plus one seller shipment. A unit target remains
// a per-copy ceiling even when the delivered basket is more expensive than that value.
{
  const listing = offer(1, 10, 7.5, 2);
  const delivered = rule("delivered", "10", { quantity: 2, targetBasis: "delivered", targetCents: 1800 });
  const result = calculate([delivered], [listing]);
  assert.equal(result.entries[0].status, "opportunity");
  assert.equal(result.entries[0].target.measure, "delivered-total-for-requested-quantity");
  assert.equal(result.entries[0].sellers[0].selected.costs.articleCents, 1500);
  assert.equal(result.entries[0].sellers[0].selected.costs.shippingCents, 100);
  assert.equal(result.entries[0].sellers[0].selected.costs.totalCents, 1600);

  const tooLowUnit = calculate([rule("unit-low", "10", { quantity: 2, targetCents: 700 })], [listing]);
  assert.equal(tooLowUnit.entries[0].status, "no-match", "€7.50 is above a €7.00 per-copy ceiling");
  const unit = calculate([rule("unit", "10", { quantity: 2, targetCents: 800 })], [listing]);
  assert.equal(unit.entries[0].status, "opportunity");
  assert.equal(unit.entries[0].target.measure, "per-copy-price");
  assert.equal(unit.entries[0].sellers[0].selected.costs.totalCents, 1600, "unit target does not cap the delivered total");
  assert.equal(matchWatchOffers(delivered, capture([listing]), now).status, "delivered-unsupported", "A4 contract stays unchanged");
}

// Preserve the shipping model's weight brackets and the exact €25 tracking/trustee boundary.
{
  const four = calculate([rule("four", "20", { quantity: 4, targetCents: 100 })], [offer(20, 20, 1, 4)]);
  assert.equal(four.entries[0].sellers[0].selected.costs.shippingCents, 100, "four cards fit the 20 g row");
  const five = calculate([rule("five", "21", { quantity: 5, targetCents: 100 })], [offer(21, 21, 1, 5)]);
  assert.equal(five.entries[0].sellers[0].selected.costs.shippingCents, 150, "five cards use the 50 g row");

  const below = calculate([rule("below", "22", { targetCents: 3000 })], [offer(22, 22, 24.99)]);
  assert.equal(below.entries[0].sellers[0].selected.costs.shippingMethod, "Letter 20g");
  assert.equal(below.entries[0].sellers[0].selected.costs.trusteeCents, 0);
  const boundary = calculate([rule("at", "23", { targetCents: 3000 })], [offer(23, 23, 25)]);
  assert.equal(boundary.entries[0].sellers[0].selected.costs.shippingMethod, "Tracked Letter 20g");
  assert.equal(boundary.entries[0].sellers[0].selected.costs.trusteeCents, 25, "registered tracked-letter trustee fee starts at €25");
}

// A shared listing's capacity is allocated once across overlapping broad and exact watches.
{
  const shared = offer(30, 30, 5, 1, { metacardId: "shared-meta" });
  const broad = rule("broad", "unused", { printing: { metacardId: "shared-meta" } });
  const exact = rule("exact", "30", { printing: { productId: "30", metacardId: "shared-meta" } });
  const result = calculate([broad, exact], [shared], { sellerInfo: seller("Seller") });
  const group = result.sellers[0];
  assert.equal(group.status, "review");
  assert.equal(group.requestedRuleIds.length, 2);
  assert.equal(group.allocations.length, 1);
  assert.ok(group.reasons.some((reason) => reason.code === "shared-stock-exhausted"));

  const twoCopies = calculate([broad, exact], [{ ...shared, available: 2 }]);
  assert.equal(twoCopies.sellers[0].status, "opportunity");
  assert.equal(twoCopies.sellers[0].allocations.length, 2);
  assert.equal(twoCopies.sellers[0].after.articleCents, 1000);
  assert.equal(twoCopies.sellers[0].after.shippingCents, 100, "one shared shipment is charged once");
  assert.equal(twoCopies.sellers[0].after.totalCents, 1100);
  assert.equal(twoCopies.sellers[0].costComparisons, 1, "combined seller cost is compared once");

  const repeatedListing = offer(30, 30, 5, 3, { metacardId: "shared-meta" });
  const existingRows = [
    { articleId: 30, productId: "30", cardName: "Card 30", quantity: 1, price: 5 },
    { articleId: 30, productId: "30", cardName: "Card 30", quantity: 1, price: 5 }
  ];
  const repeatedBaseline = calculate([broad, exact], [repeatedListing], {
    existingSellers: [{ seller: seller("Seller"), offers: existingRows }]
  }).sellers[0];
  assert.equal(repeatedBaseline.status, "review", "duplicate baseline rows consume their summed listing quantity");
  assert.equal(repeatedBaseline.allocations.length, 1);
  assert.ok(repeatedBaseline.reasons.some((reason) => reason.code === "shared-stock-exhausted"));

  const unknownBaselineIdentity = calculate([rule("unknown-baseline", "30", {
    printing: { productId: "30", metacardId: "shared-meta" }
  })], [repeatedListing], {
    existingSellers: [{ seller: seller("Seller"), offers: [
      { productId: "30", cardName: "Card 30", quantity: 1, price: 5 }
    ] }]
  }).sellers[0];
  assert.equal(unknownBaselineIdentity.status, "review", "a baseline row without article identity cannot prove remaining stock");
  assert.ok(unknownBaselineIdentity.reasons.some((reason) => reason.code === "existing-basket-identity-unknown"));
}

// A combined basket crosses both tracking and trustee thresholds once for the seller.
{
  const entries = [
    rule("left", "40", { targetCents: 1300 }),
    rule("right", "41", { targetCents: 1300 })
  ];
  const result = calculate(entries, [offer(40, 40, 12.5), offer(41, 41, 12.5)]);
  const combined = result.sellers[0];
  assert.equal(combined.status, "opportunity");
  assert.equal(combined.after.articleCents, 2500);
  assert.equal(combined.after.shippingCents, 300);
  assert.equal(combined.after.trusteeCents, 25);
  assert.equal(combined.after.totalCents, 2825);
  assert.equal(combined.after.shippingMethod, "Tracked Letter 20g");
}

// Incremental cost uses one seller-level before/after comparison. Crossing €25 changes
// tracking and trustee charges, so the addition costs more than its €5 article price.
{
  const oldOffer = { articleId: "old", productId: "old-product", cardName: "Old", quantity: 1, requiredQuantity: 1, unitPrice: 20 };
  const existing = [{ seller: seller("Seller", { items: [{ cardName: "Old", quantity: 1, price: 20 }] }), offers: [oldOffer] }];
  const result = calculate([rule("add", "50", { targetCents: 600 })], [offer(50, 50, 5)], { existingSellers: existing });
  const combined = result.sellers[0];
  assert.equal(combined.before.totalCents, 2100);
  assert.equal(combined.after.totalCents, 2825);
  assert.equal(combined.incrementalCostCents, 725);
  assert.equal(combined.incrementalMeaning, "additional-cost-at-existing-seller");
  assert.equal(combined.costComparisons, 1);
}

// Partial/stale captures and uncertain trustee costs remain review-only.
{
  const partial = calculate([rule("partial", "60")], [offer(60, 60, 4)], { captureInfo: { hits: 3 } });
  assert.equal(partial.entries[0].status, "review");
  assert.ok(partial.entries[0].reasons.some((reason) => reason.code === "partial-capture"));
  assert.equal(partial.entries[0].sellers[0].confirmed, false);

  const staleOffer = offer(61, 61, 4, 1, { capturedAt: new Date(now - day).toISOString() });
  const stale = calculate([rule("stale", "61")], [staleOffer]);
  assert.equal(stale.entries[0].status, "review");
  assert.equal(stale.entries[0].sellers[0].confirmed, false);

  const unknownStock = calculate([rule("unknown-stock", "64")], [offer(64, 64, 4, 2, { stockUnknown: true })]);
  assert.equal(unknownStock.entries[0].status, "review");
  assert.equal(unknownStock.entries[0].sellers[0].confirmed, false);

  const missingCapture = calculateWatchlistOpportunities({ entries: [rule("no-capture", "65")], now });
  assert.equal(missingCapture.entries[0].status, "review");
  assert.equal(missingCapture.entries[0].reasons[0].code, "missing-capture");

  const uncertain = calculate([rule("unknown-cost", "62")], [offer(62, 62, 4)], {
    sellerInfo: seller("Seller", { sellerLifetimeSales: null })
  });
  assert.equal(uncertain.entries[0].status, "review");
  assert.ok(uncertain.entries[0].reasons.some((reason) => reason.code === "trustee-low-sales-unknown"));

  const unknownFilter = rule("bad-filter", "63", { filters: { condition: "NM", sellerReputationMax: 99 } });
  const invalid = calculate([unknownFilter], [offer(63, 63, 4)]);
  assert.equal(invalid.entries[0].status, "review");
  assert.equal(invalid.entries[0].reasons[0].code, "unsupported-filter");
}

// Savings claims require dated, fully priced baskets with identical quantities and constraints.
{
  const demand = rule("saved-id", "70", { quantity: 2, filters: { condition: "EX" } });
  const before = { capturedAt: "2026-12-20T08:00:00Z", totalCents: 5000, demands: [demand] };
  const after = { capturedAt: at, totalCents: 4700, demands: [{ ...demand, id: "different-local-id" }] };
  const comparable = compareWatchlistBasketCosts(before, after, now);
  assert.equal(comparable.status, "comparable");
  assert.equal(comparable.savingsCents, 300);

  const differentQuantity = compareWatchlistBasketCosts(before, {
    ...after, demands: [{ ...demand, quantity: 1 }]
  }, now);
  assert.equal(differentQuantity.status, "review");
  assert.equal(differentQuantity.savingsCents, null);
  assert.ok(differentQuantity.reasons.includes("incompatible-quantities-or-constraints"));
  const differentFilter = compareWatchlistBasketCosts(before, {
    ...after, demands: [{ ...demand, filters: { condition: "NM" } }]
  }, now);
  assert.equal(differentFilter.savingsCents, null);
  assert.ok(differentFilter.reasons.includes("incompatible-quantities-or-constraints"));
  const undated = compareWatchlistBasketCosts({ ...before, capturedAt: null }, after, now);
  assert.equal(undated.savingsCents, null);
  assert.ok(undated.reasons.includes("dated-baskets-required"));
}

console.log("✓ watchlist opportunities: delivered caps, shared seller costs, thresholds, stock and comparable baskets");
