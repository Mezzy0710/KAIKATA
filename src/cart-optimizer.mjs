// One optimization run: sellers + offer groups -> result object. Reads state.shippingData, desiredQuantityByCard and variantPreferences (an explicit context is roadmap step 5).
import { buildShippingIndex } from "./parser.mjs?v=20260924c";
import { state } from "./app-context.mjs?v=20261218a";
import { makeVariantKey } from "./offer-groups.mjs?v=20261218a";
import { buildSellerShippingRecords } from "./shipping-calibration.mjs?v=20261218a";
import {
  buildInitialAssignment,
  optimizeBySellerMoves,
  MAX_OPTIMIZATION_ITERATIONS
} from "./optimizer-search.mjs?v=20261218a";
import { estimateCurrentTotal } from "./seller-cost.mjs?v=20261218a";

export function optimizeCart(sellers, offerGroups) {
  const shippingRecords = buildShippingIndex(state.shippingData);
  const groups = offerGroups.map((group) => {
    const desiredQty = state.desiredQuantityByCard[group.cardName] ?? 1;
    if (desiredQty === 0) {
      return {
        ...group,
        requiredQuantity: 0,
        desiredQuantity: 0,
        candidates: []
      };
    }
    const prefs = state.variantPreferences[group.cardName] || {};
    const hasRequire = Object.values(prefs).some((p) => p === "require");
    const eligibleOffers = group.offers.filter((offer) => {
      const pref = prefs[makeVariantKey(offer)] || "any";
      if (pref === "exclude") return false;
      if (hasRequire) return pref === "require";
      return true;
    });
    const validOffers = eligibleOffers.filter((offer) => offer.quantity >= desiredQty);
    return {
      ...group,
      requiredQuantity: desiredQty,
      desiredQuantity: desiredQty,
      candidates: (validOffers.length ? validOffers : eligibleOffers.length ? eligibleOffers : group.offers)
        .map((offer) => ({ ...offer, requiredQuantity: desiredQty }))
        .sort((a, b) => {
          const aPref = prefs[makeVariantKey(a)] || "any";
          const bPref = prefs[makeVariantKey(b)] || "any";
          if (aPref === "prefer" && bPref !== "prefer") return -1;
          if (bPref === "prefer" && aPref !== "prefer") return 1;
          return a.unitPrice - b.unitPrice;
        })
    };
  });
  const warnings = [];
  const costNotes = [];
  const insufficientGroups = groups.filter((group) => group.desiredQuantity > 0 && !group.offers.some((offer) => offer.quantity >= group.desiredQuantity));
  const incompleteGroups = groups.filter((group) => !group.offers.some((offer) => offer.quantity >= group.requiredQuantity));
  // Official table calibrated with the shipping options seen in the cart; one row list per seller.
  const shippingCalibration = buildSellerShippingRecords({
    shippingRecords,
    sellers,
    cartCardCountBySeller: new Map(sellers.map((seller, sellerIndex) => [sellerIndex, seller.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0)]))
  });
  const sellerShippingRecords = shippingCalibration.recordsBySellerIndex;
  const initialOffers = buildInitialAssignment(groups, sellers, sellerShippingRecords);
  const optimization = optimizeBySellerMoves(initialOffers, groups, sellers, sellerShippingRecords);
  const selectedOffers = optimization.selectedOffers;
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

  if (insufficientGroups.length) {
    insufficientGroups.forEach((group) => {
      const maxAvailable = Math.max(...group.offers.map(o => o.quantity));
      warnings.push(`⚠️ ${group.cardName}: only ${maxAvailable} available, but desired quantity is ${group.desiredQuantity}.`);
    });
  }

  if (!shippingRecords.length) {
    costNotes.push("Shipping table unavailable: optimization cannot price dynamic shipping.");
  }

  if (incompleteGroups.length) {
    costNotes.push(`${incompleteGroups.length} card(s) had no single seller offer with the full quantity.`);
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

  costNotes.push("Trustee fees and final checkout total are estimated. Verify at Cardmarket before purchasing.");
  const statusLabel = insufficientGroups.length
    ? "Action required"
    : unresolvedShippingCosts.length || countryWarnings.length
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
    savings,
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
