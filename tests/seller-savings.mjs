import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { computeSellerSavings, describeSellerSaving, headline } from "../src/seller-savings.mjs";
import { parseExtractedCartPayload } from "../src/importer.mjs";
import { mergeCandidateOffers } from "../src/candidates.mjs";
import { __testing } from "../src/app.mjs";

const euro = (value) => `€${Number(value).toFixed(2)}`;

function plan({ total, offers = [], used = [], unresolved = 0, incomplete = false }) {
  return {
    selectedTotal: total, resolvedTotal: total, totalIncomplete: incomplete,
    unresolvedCount: unresolved, insufficientGroups: incomplete ? [{ missingQuantity: 1 }] : [],
    selectedOffers: offers, usedSellers: used.map((sellerIndex) => ({ sellerIndex, seller: sellers[sellerIndex] })),
    sellerCosts: sellers.map((_, sellerIndex) => ({ sellerIndex, shippingValue: sellerIndex === 0 ? 2 : 0 }))
  };
}
const sellers = [{ sellerName: "Seller10", source: "cart" }, { sellerName: "Seller09", source: "cart" }];
const cart = { sellers, offerGroups: [{ cardName: "Card A" }, { cardName: "Card B" }] };
const baseline = plan({ total: 40, used: [0, 1], offers: [
  { sellerIndex: 0, itemIndex: 0, source: "cart", cardName: "Card A", unitPrice: 10, requiredQuantity: 1 },
  { sellerIndex: 1, itemIndex: 0, source: "cart", cardName: "Card B", unitPrice: 8, requiredQuantity: 1 }
] });
const captures = [
  { sellerName: "Seller10", sellerCountry: "Germany", offers: [{ cardName: "Card A", price: 3 }] },
  { sellerName: "Fresh", sellerCountry: "Germany", offers: [{ cardName: "Card B", price: 9 }] },
  { sellerName: "Empty", sellerCountry: "Germany", offers: [{ cardName: "Other", price: 1 }] }
];
const outcomes = {
  Seller10: plan({ total: 33.2, used: [0, 1], offers: [
    { sellerIndex: 0, source: "candidate", cardName: "Card A", unitPrice: 3, requiredQuantity: 1 },
    { sellerIndex: 1, source: "cart", cardName: "Card B", unitPrice: 8, requiredQuantity: 1 }
  ] }),
  Fresh: plan({ total: 35.9, used: [0, 2], offers: [
    { sellerIndex: 2, source: "candidate", cardName: "Card B", unitPrice: 9, requiredQuantity: 1 }
  ] }),
  Empty: baseline
};
let runCount = 0;
const mergeFor = (subset) => {
  const active = subset.flatMap((capture) => capture.offers.filter((offer) => ["Card A", "Card B"].includes(offer.cardName)));
  const sellerNames = subset.map((capture) => capture.sellerName);
  return { sellers: [...sellers, ...subset.map((capture) => ({ sellerName: capture.sellerName, source: "candidate" }))], offerGroups: cart.offerGroups, stats: { afterFilter: active.length, received: active.length }, sellerNames };
};
const optimize = (sellerList) => {
  runCount += 1;
  const candidate = sellerList.find((seller) => seller.source === "candidate");
  if (!candidate) return baseline;
  return outcomes[candidate.sellerName] || baseline;
};

const result = computeSellerSavings({ cart, captures, mergeFor, optimize, formatMoney: euro });
assert.equal(runCount, 4, "baseline + 2 useful single-seller runs + full-stock run");
assert.deepEqual(result.rows.map((row) => row.sellerName), ["Seller10", "Fresh", "Empty"]);
assert.equal(result.rows[0].saving, 6.8);
assert.equal(result.rows[0].movedCopies, 1);
assert.equal(result.rows[0].movedCost, 3);
assert.equal(result.rows[0].reason.kind, "same-shipping");
assert.deepEqual(describeSellerSaving(result.rows[0], euro), { amount: "−€6.80", detail: "Move 1 card here (€3.00), same shipping" });
assert.equal(result.rows[1].reason.kind, "drops-sellers");
assert.ok(result.rows[1].reason.dearerBy > 0);
assert.deepEqual(result.rows[1].reason.droppedSellers, ["Seller09"]);
assert.match(describeSellerSaving(result.rows[1], euro).detail, /€1\.00 dearer, but Seller09 and its shipping drop out/);
assert.doesNotMatch(describeSellerSaving(result.rows[1], euro).detail, /cheaper/);
assert.equal(describeSellerSaving({ ...result.rows[1], reason: { ...result.rows[1].reason, droppedSellers: ["Seller10", "Seller09"] } }, euro).detail,
  "Move 1 card here (€9.00), €1.00 dearer, but Seller10 and Seller09 and their shipping drop out");
assert.equal(result.rows[2].reason.kind, "no-change");
assert.deepEqual(describeSellerSaving(result.rows[2], euro), { amount: "—", detail: "No change to your total" });
assert.equal(headline(result.rows, 12.4, 6, euro), "You can probably save about €12.40. Stock at 2 of 6 sellers lowers your total.");
assert.equal(headline(result.rows, 0, 6, euro), "Your sellers' stock does not lower your total.");
assert.equal(headline(result.rows, null, 6, euro), null);

const fillsAfter = { ...outcomes.Fresh, selectedTotal: 36, resolvedTotal: 36,
  usedSellers: [0, 1].map((sellerIndex) => ({ sellerIndex, seller: sellers[sellerIndex] })),
  selectedOffers: [{ sellerIndex: 0, source: "candidate", cardName: "Card B", unitPrice: 9, requiredQuantity: 1 }],
  sellerCosts: [{ sellerIndex: 0, shippingValue: 3 }] };
const fills = computeSellerSavings({ cart, captures: [captures[1]], mergeFor,
  optimize: () => fillsAfter, cartResult: baseline, formatMoney: euro }).rows[0];
assert.equal(fills.reason.kind, "fills-shipment");
assert.equal(describeSellerSaving(fills, euro).detail, "Move 1 card here (€9.00), fits in the same letter");

const incomplete = { ...outcomes.Seller10, totalIncomplete: true };
const unresolved = { ...outcomes.Seller10, unresolvedCount: 1 };
for (const after of [incomplete, unresolved]) {
  const unknown = computeSellerSavings({ cart, captures: [captures[0]], mergeFor, optimize: () => after, cartResult: baseline, formatMoney: euro }).rows[0];
  assert.equal(unknown.saving, null);
  assert.equal(unknown.reason.kind, "unknown");
  assert.match(describeSellerSaving(unknown, euro).detail, /^Saving unknown:/);
}

// Real 2026-12 cart and optimizer: three deterministic synthetic captures, bounded timing.
const shippingData = JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8"));
const cartText = await readFile(new URL("./fixtures/real-cart-2026-12.txt", import.meta.url), "utf8");
__testing.state.shippingData = shippingData;
__testing.state.variantPreferences = {};
const imported = parseExtractedCartPayload(cartText, shippingData);
assert.equal(imported.ok, true);
const realSellers = imported.parsed.sellers;
const groups = __testing.buildOfferGroups(realSellers);
__testing.state.desiredQuantityByCard = __testing.buildDefaultDesiredQuantities(groups);
let id = 9100000;
const realCaptures = [0, 1, 2].map((sellerIndex) => ({
  sellerName: `Stock${sellerIndex + 1}`, sellerCountry: "Germany", capturedAt: "2026-12-20T10:00:00.000Z",
  offers: groups.slice(sellerIndex, sellerIndex + 3).map((group) => ({
    idArticle: String(id++), cardName: group.cardName, price: Math.max(0.01, Number(group.lowestUnitPrice || 1) * 0.9),
    available: 20, condition: "Near Mint", language: "English", foil: false
  }))
}));
const realMerge = (subset) => mergeCandidateOffers({
  cartSellers: realSellers, offerGroups: groups, candidateSellers: subset,
  cardKey: __testing.normalizeOfferKey, variantKey: __testing.makeVariantKey, variantPreferences: {}
});
const start = performance.now();
const real = computeSellerSavings({ cart: { sellers: realSellers, offerGroups: groups }, captures: realCaptures, mergeFor: realMerge, optimize: __testing.optimizeCart });
const elapsed = performance.now() - start;
assert.ok(elapsed < 1500, `real cart + 3 captures took ${elapsed.toFixed(1)} ms`);
const again = computeSellerSavings({ cart: { sellers: realSellers, offerGroups: groups }, captures: realCaptures, mergeFor: realMerge, optimize: __testing.optimizeCart });
assert.deepEqual(real.rows, again.rows, "per-seller output is deterministic");
assert.deepEqual(real.rows.map((row) => row.saving), [...real.rows].map((row) => row.saving).sort((a, b) => (b ?? -Infinity) - (a ?? -Infinity)));
if (real.planSaving === 0) assert.ok(real.rows.every((row) => row.saving === null || row.saving <= 0.005), "no positive row saving when full run has no improvement");
console.log(`✅ seller-savings passed (${elapsed.toFixed(1)} ms, ${real.rows.length} sellers)`);
