// One optimization run: sellers + offer groups -> result object. Reads state.shippingData, desiredQuantityByCard and variantPreferences (an explicit context is roadmap step 5).
import { buildShippingIndex } from "./parser.mjs?v=20260924c";
import { state } from "./app-context.mjs?v=20261218a";
import { buildDemandGroups, mergeUnitSlots } from "./demand-fill.mjs?v=20261218b";
import { makeVariantKey } from "./offer-groups.mjs?v=20261221a";
import { buildSellerShippingRecords } from "./shipping-calibration.mjs?v=20261218a";
import {
  buildInitialAssignment,
  optimizeBySellerMoves,
  MAX_OPTIMIZATION_ITERATIONS
} from "./optimizer-search.mjs?v=20261218b";
import { estimateCurrentTotal } from "./seller-cost.mjs?v=20261218a";

export function optimizeCart(sellers, offerGroups) {
  const shippingRecords = buildShippingIndex(state.shippingData);
  const { groups, demands } = buildDemandGroups(offerGroups, {
    desiredQuantityByCard: state.desiredQuantityByCard,
    variantPreferences: state.variantPreferences,
    makeVariantKey
  });
  const warnings = [];
  const costNotes = [];
  // Per demand, not per search group: a demand is short only when the eligible offers together cannot cover it.
  const insufficientGroups = demands
    .filter((demand) => demand.desiredQuantity > 0 && demand.availableQuantity < demand.desiredQuantity)
    .map((demand) => demand.group);
  // Official table calibrated with the shipping options seen in the cart; one row list per seller.
  const shippingCalibration = buildSellerShippingRecords({
    shippingRecords,
    sellers,
    cartCardCountBySeller: new Map(sellers.map((seller, sellerIndex) => [sellerIndex, seller.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0)]))
  });
  const sellerShippingRecords = shippingCalibration.recordsBySellerIndex;
  const initialOffers = buildInitialAssignment(groups, sellers, sellerShippingRecords);
  const optimization = optimizeBySellerMoves(initialOffers, groups, sellers, sellerShippingRecords);
  const selectedOffers = mergeUnitSlots(optimization.selectedOffers);
  const score = optimization.score;
  const currentTotal = estimateCurrentTotal(sellers);
  const savings = currentTotal - score.total;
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
  const changedWizardShipping = usedSellers.filter(({ seller, sellerIndex }) => {
    if (!seller.shippingCostObserved) return false;
    const cost = costBySellerIndex.get(sellerIndex);
    const originalCount = (seller.items || []).reduce((sum, item) => sum + Number(item.quantity || 1), 0);
    return !cost || Math.abs(Number(cost.articleValue) - Number(seller.articleValue)) > 0.005 || cost.quantity !== originalCount;
  });

  if (insufficientGroups.length) {
    insufficientGroups.forEach((group) => {
      const maxAvailable = demands.find((demand) => demand.group === group)?.availableQuantity ?? 0;
      warnings.push(`⚠️ ${group.cardName}: only ${maxAvailable} available, but desired quantity is ${group.desiredQuantity}.`);
    });
  }

  if (!shippingRecords.length) {
    costNotes.push("Shipping table unavailable: optimization cannot price dynamic shipping.");
  }

  if (insufficientGroups.length) {
    costNotes.push(`${insufficientGroups.length} card(s) could not be fully covered by the available offers.`);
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
  if (!unknownTrusteeSellers.length) {
    costNotes.push("Trustee fees and final checkout total are estimated. Verify at Cardmarket before purchasing.");
  }
  const statusLabel = insufficientGroups.length
    ? "Action required"
    : unresolvedShippingCosts.length || countryWarnings.length || unknownTrusteeSellers.length || changedWizardShipping.length
      ? "Needs review"
      : "Best plan ready";

  return {
    statusLabel,
    currentTotal,
    selectedTotal: score.total,
    // The optimizer's own ranking keys, so two plans can be compared like isBetterScore does.
    unresolvedCount: score.unresolvedCount,
    resolvedTotal: score.resolvedTotal,
    cardTotal: score.cardTotal,
    fixedTotal: score.fixedTotal,
    trusteeTotal: score.trusteeTotal,
    shippingTotal: score.shippingTotal,
    sellerCosts: score.sellerCosts,
    savings: unknownTrusteeSellers.length || changedWizardShipping.length ? null : savings,
    totalIncomplete: unknownTrusteeSellers.length > 0 || changedWizardShipping.length > 0,
    unknownTrustee: unknownTrusteeSellers.length > 0,
    usedSellers,
    droppedSellers,
    selectedOffers,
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
