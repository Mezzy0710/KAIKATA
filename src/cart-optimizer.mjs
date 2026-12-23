// One optimization run: sellers + offer groups -> result object. Reads state.shippingData, desiredQuantityByCard and variantPreferences (an explicit context is roadmap step 5).
import { buildShippingIndex } from "./parser.mjs?v=20261224a";
import { state } from "./app-context.mjs?v=20261224a";
import { buildDemandGroups, mergeUnitSlots } from "./demand-fill.mjs?v=20261224a";
import { splitCartAdditions } from "./candidates.mjs?v=20261224a";
import { makeVariantKey } from "./offer-groups.mjs?v=20261224a";
import { buildSellerShippingRecords } from "./shipping-calibration.mjs?v=20261224a";
import {
  buildInitialAssignment,
  optimizeBySellerMoves,
  assertListingCapacity,
  MAX_OPTIMIZATION_ITERATIONS
} from "./optimizer-search.mjs?v=20261224a";
import { estimateCurrentTotal } from "./seller-cost.mjs?v=20261224a";

export function optimizeCart(sellers, offerGroups) {
  const shippingRecords = buildShippingIndex(state.shippingData);
  const { groups, demands } = buildDemandGroups(offerGroups, {
    desiredQuantityByCard: state.desiredQuantityByCard,
    variantPreferences: state.variantPreferences,
    makeVariantKey
  });
  const warnings = [];
  const costNotes = [];
  // Official table calibrated with the shipping options seen in the cart; one row list per seller.
  const shippingCalibration = buildSellerShippingRecords({
    shippingRecords,
    sellers,
    cartCardCountBySeller: new Map(sellers.map((seller, sellerIndex) => [sellerIndex, seller.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0)]))
  });
  const sellerShippingRecords = shippingCalibration.recordsBySellerIndex;
  const initialOffers = buildInitialAssignment(groups, sellers, sellerShippingRecords);
  const optimization = optimizeBySellerMoves(initialOffers, groups, sellers, sellerShippingRecords);
  const allocatedByDemand = new Map();
  optimization.selectedOffers.forEach((offer) => {
    if (!offer.demandId) return;
    const quantity = offer.unitSlot ? 1 : Number(offer.requiredQuantity || 1);
    allocatedByDemand.set(offer.demandId, (allocatedByDemand.get(offer.demandId) || 0) + quantity);
  });
  const demandStatus = demands.map((demand) => ({
    ...demand,
    allocatedQuantity: allocatedByDemand.get(demand.demandId) || 0,
    missingQuantity: Math.max(0, demand.desiredQuantity - (allocatedByDemand.get(demand.demandId) || 0))
  }));
  const insufficientGroups = demandStatus
    .filter((demand) => demand.missingQuantity > 0)
    .map((demand) => ({
      ...demand.group,
      allocatedQuantity: demand.allocatedQuantity,
      missingQuantity: demand.missingQuantity,
      desiredQuantity: demand.desiredQuantity,
      availableQuantity: demand.availableQuantity
    }));
  const selectedListings = mergeUnitSlots(optimization.selectedOffers);
  assertListingCapacity(selectedListings);
  const selectedOffers = splitCartAdditions(selectedListings);
  const priceChanges = cartPriceChanges(offerGroups, sellers);
  const score = optimization.score;
  const currentTotal = estimateCurrentTotal(sellers);
  // What the saving compares with: the cart at today's prices, for every copy it holds. A plan that
  // keeps the cart as it is saves nothing; its shipping and fees only follow the new card values.
  const comparisonTotal = !Number.isFinite(currentTotal) ? currentTotal
    : priceChanges.length && keepsWholeCart(sellers, selectedOffers) ? score.resolvedTotal
    : priceChanges.reduce((sum, change) => sum + (change.unitPrice - change.cartUnitPrice) * change.cartQuantity, currentTotal);
  const usedSellerIndexes = new Set(selectedOffers.map((offer) => offer.sellerIndex));
  const usedSellers = sellers
    .map((seller, sellerIndex) => ({ seller, sellerIndex }))
    .filter((entry) => usedSellerIndexes.has(entry.sellerIndex));
  const droppedSellers = sellers
    .map((seller, sellerIndex) => ({ seller, sellerIndex }))
    .filter((entry) => !usedSellerIndexes.has(entry.sellerIndex) && entry.seller.items.length);
  const countryWarnings = usedSellers.filter(({ seller }) => {
    const hasManualCountry = seller.countrySource === "manual" && seller.sellerCountry && seller.sellerCountry !== "Unknown";
    return !hasManualCountry && (!seller.sellerCountry || seller.sellerCountry === "Unknown" || seller.countryInference?.ambiguous);
  });
  const unresolvedShippingCosts = score.sellerCosts.filter((cost) => !Number.isFinite(cost.totalCost));
  const costBySellerIndex = new Map(score.sellerCosts.map(c => [c.sellerIndex, c]));
  const unresolvedSellers = usedSellers.filter(({ sellerIndex }) => costBySellerIndex.get(sellerIndex)?.source === "unresolved");
  const unknownTrusteeSellers = usedSellers.filter(({ seller }) => seller.trusteeUnknown === true);
  const changedWizardShipping = usedSellers.filter(({ sellerIndex }) => costBySellerIndex.get(sellerIndex)?.shippingUnknown === true);
  const estimatedWizardShipping = usedSellers.filter(({ sellerIndex }) => costBySellerIndex.get(sellerIndex)?.shippingEstimated === true);
  const estimatedTrustee = usedSellers.some(({ seller }) => seller.trusteeEstimated === true);
  // Wizard costs that Cardmarket did not report for this plan (a cart's own fee estimate is not one).
  const estimated = estimatedWizardShipping.length > 0 || estimatedTrustee;
  const shippingIncomplete = unresolvedShippingCosts.length > 0;
  const trusteeIncomplete = unknownTrusteeSellers.length > 0;
  const comparisonIncomplete = insufficientGroups.length > 0 || shippingIncomplete || trusteeIncomplete || !Number.isFinite(currentTotal);

  if (insufficientGroups.length) {
    insufficientGroups.forEach((group) => {
      const label = group.wantRow ? `Wants row ${group.wantRow} (${group.displayCardName || group.cardName})` : (group.displayCardName || group.cardName);
      warnings.push(`⚠️ ${label}: ${group.allocatedQuantity} of ${group.desiredQuantity} requested copies allocated; ${group.missingQuantity} missing.`);
    });
  }

  if (!shippingRecords.length) {
    costNotes.push("Shipping table unavailable: optimization cannot price dynamic shipping.");
  }

  if (insufficientGroups.length) {
    costNotes.push(`${insufficientGroups.length} demand(s) are incomplete. Totals include allocated copies only; savings are not calculated.`);
  }

  if (countryWarnings.length) {
    costNotes.push(`${countryWarnings.length} selected seller(s) still need country/shipping review.`);
  }

  if (unresolvedShippingCosts.length) {
    costNotes.push(`${unresolvedShippingCosts.length} selected seller(s) have no valid dynamic shipping row. Review country and shipping data.`);
  }

  if (optimization.iterations >= MAX_OPTIMIZATION_ITERATIONS) {
    costNotes.push(`Optimization stopped at the ${MAX_OPTIMIZATION_ITERATIONS}-iteration safety limit.`);
  }

  if (unknownTrusteeSellers.length) {
    costNotes.push(`Trustee fee is unknown for ${unknownTrusteeSellers.length} selected Wizard seller(s); excluded from the known-cost subtotal.`);
  }
  if (changedWizardShipping.length) {
    costNotes.push(`Shipping for ${changedWizardShipping.length} changed Wizard shipment(s) is unknown; the Wizard-observed charge is shown as a reference only.`);
    warnings.push("At least one Wizard shipment changed; its observed shipping price may not apply and savings are not calculated.");
  }
  if (estimatedWizardShipping.length) {
    costNotes.push(`Shipping for ${estimatedWizardShipping.length} changed Wizard shipment(s) is an estimate: at least the Wizard's price, more if the shipping table says so.`);
  }
  if (estimatedTrustee) {
    costNotes.push("The Wizard result does not report trustee fees; they are an estimate.");
  }
  if (unresolvedShippingCosts.length && !changedWizardShipping.length) {
    costNotes.push(`Shipping is unknown for ${unresolvedShippingCosts.length} selected seller(s); unknown shipping is excluded from the known-cost subtotal.`);
  }
  if (priceChanges.length) {
    costNotes.push(`${priceChanges.length} ${priceChanges.length === 1 ? "article has" : "articles have"} a new price in the seller stock. The plan uses the new price; the saving compares with your cart at the new prices.`);
  }
  if (!Number.isFinite(currentTotal)) {
    costNotes.push("Original cart total is missing or incomplete; comparison savings are not calculated.");
  }
  if (!unknownTrusteeSellers.length) {
    costNotes.push("Trustee fees and final checkout total are estimated. Verify at Cardmarket before purchasing.");
  }
  const partialPlan = insufficientGroups.length > 0;
  const statusLabel = partialPlan
    ? "Action required"
    : unresolvedShippingCosts.length || countryWarnings.length || unknownTrusteeSellers.length || changedWizardShipping.length || estimated || !Number.isFinite(currentTotal)
      ? "Needs review"
      : "Best plan ready";

  return {
    statusLabel,
    currentTotal,
    comparisonTotal,
    // Unknown fixed costs remain unresolved for ranking; this is only the
    // sum of known components, so the displayed subtotal never includes an
    // old Wizard charge or an invented zero shipping cost.
    selectedTotal: score.resolvedTotal,
    // The optimizer's own ranking keys, so two plans can be compared like isBetterScore does.
    unresolvedCount: score.unresolvedCount,
    resolvedTotal: score.resolvedTotal,
    cardTotal: score.cardTotal,
    fixedTotal: score.sellerCosts.reduce((sum, cost) => sum + (Number.isFinite(cost.totalCost) ? cost.totalCost : 0), 0),
    trusteeTotal: score.trusteeTotal,
    shippingTotal: score.shippingTotal,
    sellerCosts: score.sellerCosts,
    savings: comparisonIncomplete ? null : comparisonTotal - score.resolvedTotal,
    totalIncomplete: insufficientGroups.length > 0 || shippingIncomplete || trusteeIncomplete,
    shippingIncomplete,
    trusteeIncomplete,
    comparisonIncomplete,
    estimated,
    partialPlan,
    unknownTrustee: unknownTrusteeSellers.length > 0,
    usedSellers,
    droppedSellers,
    selectedOffers,
    priceChanges,
    warnings,
    costNotes,
    countryWarnings,
    unresolvedSellers,
    iterations: optimization.iterations,
    insufficientGroups,
    shippingCorrections: shippingCalibration.corrections,
    ignoredShippingObservations: shippingCalibration.ignored
  };
}

function keepsWholeCart(sellers, selectedOffers) {
  const kept = new Map();
  for (const { sellerIndex, itemIndex, requiredQuantity, quantity } of selectedOffers) {
    const key = `${sellerIndex}:${itemIndex}`;
    kept.set(key, (kept.get(key) || 0) + Number(requiredQuantity || quantity || 1));
  }
  const cart = sellers.flatMap((seller, sellerIndex) => seller.source === "candidate" ? [] : seller.items.map((item, itemIndex) => [`${sellerIndex}:${itemIndex}`, Number(item.quantity || 1)]));
  return kept.size === cart.length && cart.every(([key, quantity]) => kept.get(key) === quantity);
}

// Cart rows whose price differs in the seller stock (candidates.mjs), once per row.
function cartPriceChanges(offerGroups, sellers) {
  const changes = new Map();
  for (const { offers = [] } of offerGroups) for (const { sellerIndex, itemIndex, cartUnitPrice, unitPrice } of offers) {
    if (cartUnitPrice !== undefined) changes.set(`${sellerIndex}:${itemIndex}`, {
      sellerIndex, itemIndex, cartUnitPrice, unitPrice, cartQuantity: Number(sellers[sellerIndex]?.items?.[itemIndex]?.quantity) || 1
    });
  }
  return [...changes.values()];
}
