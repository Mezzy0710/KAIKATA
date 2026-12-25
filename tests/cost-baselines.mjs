import assert from "node:assert/strict";
import { __testing } from "../src/app.mjs";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs";
import { buildBuyingPlanText } from "../src/plan-confirm.mjs";
import { resultSummaryTemplate, optimizationSummaryTemplate } from "../src/view-results.mjs";
import { estimateSellerCost, isEquivalentObservedShipment } from "../src/seller-cost.mjs";
import { scoreSelection, isBetterScore } from "../src/optimizer-search.mjs";
import { parseExtractedCartPayload } from "../src/importer.mjs";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs";
import { mergeCandidateOffers } from "../src/candidates.mjs";

const state = __testing.state;
state.shippingData = [];
state.variantPreferences = {};

function seller(name, items, { shipping = 0, total = null, trustee = null, method = "", tracking = "untracked" } = {}) {
  return {
    sellerName: name,
    sellerCountry: "Unknown",
    countrySource: "manual",
    shippingMethod: method,
    trackingStatus: tracking,
    shippingValue: shipping,
    shippingCostOverride: shipping,
    trusteeValue: trustee,
    trusteeUnknown: false,
    articleValue: items.reduce((sum, item) => sum + item.price * item.quantity, 0),
    total,
    items: items.map((item, index) => ({
      id: `${name}-${index}`,
      articleId: item.articleId || `${name}-article-${index}`,
      productId: item.productId || `${name}-product-${index}`,
      cardName: item.card,
      quantity: item.quantity,
      price: item.price,
      condition: "Near Mint",
      setName: "Test set",
      collectorNumber: String(index + 1),
      language: "English"
    }))
  };
}

function wizardSeller(name, rows, shipping = 2) {
  return {
    sellerName: name,
    country: "Germany",
    articleValue: rows.reduce((sum, row) => sum + row.unitPrice * row.quantity, 0),
    shipping,
    total: rows.reduce((sum, row) => sum + row.unitPrice * row.quantity, shipping),
    articles: rows.map((row, index) => ({
      idArticle: `${name}-article-${index}`,
      idProduct: `${name}-product-${index}`,
      cardName: row.cardName,
      expansion: "Test set",
      condition: "Near Mint",
      language: "English",
      quantity: row.quantity,
      unitPrice: row.unitPrice,
      foil: false,
      extras: []
    }))
  };
}

function wizardCart(wizardSellers) {
  const payload = wizardCaptureToCartPayload({ data: { sellers: wizardSellers } });
  return parseExtractedCartPayload(JSON.stringify(payload)).parsed;
}

function optimize(sellers, desired = {}) {
  const groups = __testing.buildOfferGroups(sellers);
  state.desiredQuantityByCard = Object.fromEntries(groups.map((group) => [group.cardName, desired[group.cardName] ?? desired[group.offers[0].cardName] ?? 1]));
  state.variantPreferences = {};
  return __testing.optimizeCart(sellers, groups);
}

// Manual fixed shipping must retain the known registered method for trustee.
{
  const registered = seller("Registered", [{ card: "A", quantity: 1, price: 30 }], {
    shipping: 2, method: "Registered Letter", tracking: "tracked"
  });
  const registeredCost = estimateSellerCost(registered, 0, [{ sellerIndex: 0, itemIndex: 0, quantity: 1, requiredQuantity: 1, unitPrice: 30 }], []);
  assert.equal(registeredCost.trusteeFeeValue, 0.3);
  assert.equal(registeredCost.trusteeRate, 0.01);

  const nonregistered = seller("Tracked", [{ card: "A", quantity: 1, price: 30 }], {
    shipping: 2, method: "Tracked Letter", tracking: "tracked"
  });
  const nonregisteredCost = estimateSellerCost(nonregistered, 0, [{ sellerIndex: 0, itemIndex: 0, quantity: 1, requiredQuantity: 1, unitPrice: 30 }], []);
  assert.equal(nonregisteredCost.trusteeFeeValue, 0.15);
  assert.equal(nonregisteredCost.trusteeRate, 0.005);

  const unknown = seller("Unknown method", [{ card: "A", quantity: 1, price: 30 }], { shipping: 2, tracking: "unknown" });
  const unknownCost = estimateSellerCost(unknown, 0, [{ sellerIndex: 0, itemIndex: 0, quantity: 1, requiredQuantity: 1, unitPrice: 30 }], []);
  assert.equal(unknownCost.trusteeFeeValue, 0.15);
  const reported = seller("Reported", [{ card: "A", quantity: 1, price: 30 }], { shipping: 2, method: "Registered Letter", tracking: "tracked", trustee: 0.42 });
  const reportedCost = estimateSellerCost(reported, 0, [{ sellerIndex: 0, itemIndex: 0, quantity: 1, requiredQuantity: 1, unitPrice: 30 }], []);
  assert.equal(reportedCost.trusteeFeeValue, 0.42, "an exact reported fee takes precedence over the estimated rule");
}

// Wizard observed shipping only applies to exactly the same article rows.
{
  const original = wizardCart([wizardSeller("W", [
    { cardName: "A", quantity: 1, unitPrice: 6 },
    { cardName: "B", quantity: 1, unitPrice: 6 }
  ])]).sellers[0];
  const originalOffers = original.items.map((item, itemIndex) => ({
    sellerIndex: 0, itemIndex, articleId: item.articleId, productId: item.productId,
    cardName: item.cardName, setName: item.setName, collectorNumber: item.collectorNumber,
    language: item.language, condition: item.condition, foil: item.foil, signed: item.signed, altered: item.altered,
    quantity: item.quantity, requiredQuantity: item.quantity, unitPrice: item.price
  }));
  assert.equal(isEquivalentObservedShipment(original, originalOffers), true);
  assert.equal(estimateSellerCost(original, 0, originalOffers, []).shippingValue, 2);

  // Same count and total, different article identity: equal count/value do not
  // prove that Cardmarket will retain the observed shipment price.
  const changedArticles = [
    { ...originalOffers[0], itemIndex: 0, articleId: "replacement-a", productId: "replacement-product-a", unitPrice: 5 },
    { ...originalOffers[1], itemIndex: 1, articleId: original.items[1].articleId, productId: original.items[1].productId, unitPrice: 7 }
  ];
  assert.equal(changedArticles.length, originalOffers.length);
  assert.equal(changedArticles.reduce((sum, offer) => sum + offer.unitPrice, 0), 12);
  assert.equal(isEquivalentObservedShipment(original, changedArticles), false);
  const changedQuantity = [{ ...originalOffers[0], requiredQuantity: 2 }];
  assert.equal(isEquivalentObservedShipment(original, changedQuantity), false, "A changed copy count cannot reuse the observed shipment charge.");

  const disagreeingSlots = [
    { ...originalOffers[0], requiredQuantity: 1 },
    { ...originalOffers[0], requiredQuantity: 1, productId: "different-product" }
  ];
  assert.equal(isEquivalentObservedShipment(original, disagreeingSlots), false, "Grouped unit slots must agree on identity.");

  const changedValue = [{ ...originalOffers[0], requiredQuantity: 1, unitPrice: 8 }];
  const unknownShippingCost = estimateSellerCost(original, 0, changedValue, []);
  assert.equal(unknownShippingCost.shippingUnknown, true);
  assert.equal(unknownShippingCost.shippingValue, null);
  assert.equal(unknownShippingCost.shippingReferenceValue, 2);
  assert.equal(Number.isFinite(unknownShippingCost.totalCost), false);
}

// A multi-copy Wizard item can be split into unit slots during search. Those
// slots retain one itemIndex, and the original observed shipping remains valid
// only when every grouped identity and unit price agrees.
{
  const sharedProduct = (sellerName, articleId, shipping) => ({
    sellerName,
    country: "Germany",
    articleValue: 10,
    shipping,
    total: 10 + shipping,
    warnings: [],
    articles: [{
      idArticle: articleId,
      idProduct: "island-print-1",
      cardName: "Island",
      expansion: "Test set",
      condition: "Near Mint",
      language: "English",
      quantity: 2,
      unitPrice: 5,
      foil: false,
      extras: [],
      warnings: []
    }]
  });
  const parsed = wizardCart([
    sharedProduct("Seller A", "island-a", 2),
    sharedProduct("Seller B", "island-b", 3)
  ]);
  const result = optimize(parsed.sellers, { Island: 4 });
  assert.equal(result.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0), 4);
  assert.equal(result.unresolvedCount, 0);
  assert.ok(result.sellerCosts.every((cost) => cost.shippingUnknown === false));
  assert.deepEqual(result.sellerCosts.map((cost) => cost.shippingValue).sort((a, b) => a - b), [2, 3]);
  assert.equal(result.shippingTotal, 5, "Both unchanged Wizard shipping charges remain in the selected subtotal.");
  assert.equal(result.selectedTotal, 25);
  assert.equal(result.warnings.some((warning) => /Wizard shipment changed/i.test(warning)), false);
}

// The optimizer emits only a known-cost subtotal when changed Wizard shipping
// is unresolved; output and confirmation preserve the old charge as reference.
{
  const parsed = wizardCart([
    wizardSeller("Wizard", [{ cardName: "A", quantity: 1, unitPrice: 10 }, { cardName: "B", quantity: 1, unitPrice: 10 }], 2),
    wizardSeller("Other", [{ cardName: "C", quantity: 1, unitPrice: 1 }], 1)
  ]);
  // Only removing cards keeps the observed price: the smaller shipment cannot cost more.
  const smaller = optimize(parsed.sellers, { A: 0, B: 1, C: 1 });
  assert.deepEqual(smaller.selectedOffers.map(offer => offer.cardName).sort(), ["B", "C"]);
  const smallerCost = smaller.sellerCosts.find((cost) => cost.sellerIndex === 0);
  assert.deepEqual([smaller.shippingIncomplete, smallerCost.shippingUnknown, smallerCost.shippingEstimated, smallerCost.shippingValue], [false, false, true, 2]);

  // An added card needs the shipping table, which is empty here. Two copies of C exist only as stock of "Wizard".
  const groups = __testing.buildOfferGroups(parsed.sellers);
  const merged = mergeCandidateOffers({
    cartSellers: parsed.sellers, offerGroups: groups, cardKey: __testing.normalizeOfferKey, variantKey: __testing.makeVariantKey,
    candidateSellers: [{ sellerName: "Wizard", sellerCountry: "Germany", offers: [{ idArticle: "900", productId: "Other-product-0", cardName: "C", condition: "Near Mint", language: "English", foil: false, price: 1, available: 2 }] }]
  });
  state.desiredQuantityByCard = Object.fromEntries(groups.map((group) => [group.cardName, group.offers[0].cardName === "C" ? 2 : 1]));
  const result = __testing.optimizeCart(merged.sellers, merged.offerGroups);
  assert.deepEqual(result.selectedOffers.map(offer => `${offer.sellerName} ${offer.cardName}`).sort(), ["Wizard A", "Wizard B", "Wizard C"]);
  assert.equal(result.shippingIncomplete, true);
  assert.equal(result.trusteeIncomplete, false, "the Wizard's price has the fee in it");
  assert.equal(result.savings, null);
  const wizardCost = result.sellerCosts.find((cost) => cost.sellerIndex === 0);
  assert.equal(wizardCost.shippingUnknown, true);
  assert.equal(wizardCost.shippingReferenceValue, 2);
  assert.equal(result.selectedTotal, result.cardTotal + result.sellerCosts.reduce((sum, cost) => sum + (Number.isFinite(cost.shippingValue) ? cost.shippingValue : 0), 0));
  assert.equal(result.selectedTotal, 22, "the €2 Wizard reference charge is excluded from the €22 known-cost subtotal");
  assert.match(resultSummaryTemplate(result), /Known-cost subtotal/);
  assert.match(optimizationSummaryTemplate(result), /shipping is unknown/);
  const text = buildBuyingPlanText(result);
  assert.match(text, /Shipping: Unknown \(Wizard reference EUR 2\.00\)/);
  const plan = await buildConfirmedPlan(parsed, result, { confirmedAt: "2026-12-21T07:00:00.000Z" });
  assert.equal(plan.totals.savings, null);
  assert.equal(plan.totals.originalTotal, 24);
  assert.equal(plan.shippingIncomplete, true);
  assert.equal(plan.trusteeIncomplete, undefined);
  assert.equal(plan.sellers[0].shippingAssumption.value, null);
  assert.equal(plan.sellers[0].shippingAssumption.observedReferenceValue, 2);

  const wizardSellerRecord = parsed.sellers[0];
  const knownSeller = seller("Known cost", [{ card: "A", quantity: 1, price: 5 }, { card: "B", quantity: 1, price: 5 }], { shipping: 100 });
  const unknownShippingScore = scoreSelection([
    { sellerIndex: 0, itemIndex: 1, articleId: "another-article", productId: wizardSellerRecord.items[1].productId, cardName: "B", quantity: 1, requiredQuantity: 1, unitPrice: 10 },
    { sellerIndex: 1, itemIndex: 0, cardName: "A", quantity: 1, requiredQuantity: 1, unitPrice: 5 }
  ], [wizardSellerRecord, knownSeller], []);
  const knownShippingScore = scoreSelection([
    { sellerIndex: 1, itemIndex: 0, cardName: "A", quantity: 1, requiredQuantity: 1, unitPrice: 5 },
    { sellerIndex: 1, itemIndex: 1, cardName: "B", quantity: 1, requiredQuantity: 1, unitPrice: 5 }
  ], [wizardSellerRecord, knownSeller], []);
  assert.equal(unknownShippingScore.unresolvedCount, 1);
  assert.equal(knownShippingScore.unresolvedCount, 0);
  assert.equal(isBetterScore(knownShippingScore, unknownShippingScore), true, "unknown shipping is ranked as unresolved, not as free shipping");
}

// SAVE-01: a null seller total cannot turn €6 into a complete €6 baseline for €12 of rows.
{
  const sellers = [
    seller("A", [{ card: "A", quantity: 1, price: 5 }], { shipping: 1, total: 6 }),
    seller("B", [{ card: "B", quantity: 1, price: 5 }], { shipping: 1, total: null })
  ];
  const result = optimize(sellers);
  assert.equal(result.currentTotal, null);
  assert.equal(result.savings, null);
  assert.equal(result.comparisonIncomplete, true);
  assert.equal(result.totalIncomplete, false, "a missing comparison baseline does not make the selected plan cost unknown");
  const plan = await buildConfirmedPlan({ sellers }, result, { confirmedAt: "2026-12-21T07:00:00.000Z" });
  assert.equal(plan.totals.originalTotal, null);
  assert.equal(plan.totals.savings, null);
}

console.log("Cost baselines: registered overrides, Wizard equivalence, unknown costs, and complete comparison baselines passed.");
