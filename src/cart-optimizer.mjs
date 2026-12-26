// One optimization run: sellers + offer groups -> result object. Reads state.shippingData, desiredQuantityByCard and variantPreferences (an explicit context is roadmap step 5).
import { buildShippingIndex } from "./parser.mjs?v=20261226a1";
import { state } from "./app-context.mjs?v=20261226a1";
import { buildDemandGroups, mergeUnitSlots } from "./demand-fill.mjs?v=20261226a1";
import { splitCartAdditions, topUpCartCopies } from "./candidates.mjs?v=20261226a1";
import { makeVariantKey } from "./offer-groups.mjs?v=20261226a1";
import { buildSellerShippingRecords } from "./shipping-calibration.mjs?v=20261226a1";
import {
  buildInitialAssignment,
  optimizeBySellerMoves,
  splitWhereCheaper,
  assertListingCapacity,
  scoreSelection,
  MAX_OPTIMIZATION_ITERATIONS
} from "./optimizer-search.mjs?v=20261226a1";
import { COPIES_FROM_SEVERAL_SELLERS, limitExcess, withinLimit } from "./product-limit.mjs?v=20261226a1";
import { currentTotalToday, estimateCurrentTotal } from "./seller-cost.mjs?v=20261226a1";

// What a plan is chosen from: the demands with the offers each may use, and every seller's shipping rows:
// the official table calibrated with the shipping options seen in the cart.
export function planProblem(sellers, offerGroups, { allows = null, wanted = state.desiredQuantityByCard } = {}) {
  const shippingRecords = buildShippingIndex(state.shippingData);
  const demandOptions = { allows, desiredQuantityByCard: wanted, variantPreferences: state.variantPreferences, makeVariantKey };
  const shippingCalibration = buildSellerShippingRecords({
    shippingRecords,
    sellers,
    cartCardCountBySeller: new Map(sellers.map((seller, sellerIndex) => [sellerIndex, seller.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0)]))
  });
  return { shippingRecords, demandOptions, shippingCalibration, ...buildDemandGroups(offerGroups, demandOptions) };
}

function pickedPlan(picks, eligibleByDemand, sellers, shippingRecords) {
  const selectedOffers = picks.map(({ demandIndex, sellerIndex, itemIndex, quantity }) => {
    const demandId = `demand:${demandIndex}`;
    const offer = eligibleByDemand.get(demandId).find((one) => one.sellerIndex === sellerIndex && one.itemIndex === itemIndex);
    return { ...offer, demandId, requiredQuantity: quantity };
  });
  return { selectedOffers, score: scoreSelection(selectedOffers, sellers, shippingRecords), iterations: 0 };
}

// allows(offer, demandIndex): only for the choices beside the plan (plan-choices.mjs), which leave offers
// out; quick ranks many such trials, costs is their shared cost cache. The cart's prices and the comparison total still come from all offers.
// wanted: copies per group name, for a run whose demands are not those of the review (plan-hold.mjs).
// picks: [{ demandIndex, sellerIndex, itemIndex, quantity }], a plan that is already chosen (exact-plan.mjs): no search, only the result.
export function optimizeCart(sellers, offerGroups, { allows = null, quick = false, costs, wanted = state.desiredQuantityByCard, picks = null } = {}) {
  const { shippingRecords, demandOptions, groups, demands, eligibleByDemand, shippingCalibration } = planProblem(sellers, offerGroups, { allows, wanted });
  const warnings = [];
  const costNotes = [];
  const sellerShippingRecords = shippingCalibration.recordsBySellerIndex;
  let optimization = picks ? pickedPlan(picks, eligibleByDemand, sellers, sellerShippingRecords)
    : optimizeBySellerMoves(buildInitialAssignment(groups, sellers, sellerShippingRecords), groups, sellers, sellerShippingRecords, { quick, costs });
  // Copies of one card from several listings, where the whole total gets lower.
  if (!picks && !quick && demands.some(({ mode, desiredQuantity, group }) => mode === "single" && desiredQuantity > 1 && eligibleByDemand.get(group.demandId).length > 1)) {
    const slots = buildDemandGroups(offerGroups, { ...demandOptions, splitCopies: true }).groups;
    optimization = splitWhereCheaper(optimization, slots, sellers, sellerShippingRecords, { costs });
  }
  // More copies of a product than Cardmarket takes from several sellers never reach a plan: the rest is missing.
  const overLimit = limitExcess(optimization.selectedOffers);
  if (overLimit) {
    const selectedOffers = withinLimit(optimization.selectedOffers);
    optimization = { ...optimization, selectedOffers, score: scoreSelection(selectedOffers, sellers, sellerShippingRecords) };
  }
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
  const demandOffers = topUpCartCopies(optimization.selectedOffers, eligibleByDemand);
  const selectedListings = mergeUnitSlots(demandOffers);
  assertListingCapacity(selectedListings);
  const selectedOffers = splitCartAdditions(selectedListings);
  const priceChanges = cartPriceChanges(offerGroups, sellers);
  const score = optimization.score;
  const currentTotal = estimateCurrentTotal(sellers);
  // What the saving compares with: the cart at today's prices, for every copy it holds.
  const comparisonTotal = currentTotalToday(currentTotal, sellers, priceChanges, sellerShippingRecords);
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
  // Only a parcel exactly as a Wizard result showed it has a price with everything in it.
  const estimatedParcels = sellers.some((seller) => seller.shippingCostObserved === true) && score.sellerCosts.some((cost) => cost.trusteeSource !== "in_shipping");
  const estimated = estimatedWizardShipping.length > 0 || estimatedTrustee || estimatedParcels;
  const shippingIncomplete = unresolvedShippingCosts.length > 0;
  const trusteeIncomplete = unknownTrusteeSellers.length > 0;
  const comparisonIncomplete = insufficientGroups.length > 0 || shippingIncomplete || trusteeIncomplete || !Number.isFinite(currentTotal);

  if (insufficientGroups.length) {
    insufficientGroups.forEach((group) => {
      const label = group.wantRow ? `Wants row ${group.wantRow} (${group.displayCardName || group.cardName})` : (group.displayCardName || group.cardName);
      warnings.push(`⚠️ ${label}: ${group.allocatedQuantity} of ${group.desiredQuantity} requested copies allocated; ${group.missingQuantity} missing.`);
    });
  }

  if (overLimit) {
    warnings.push(`${overLimit} ${overLimit === 1 ? "copy" : "copies"} left out: Cardmarket takes at most ${COPIES_FROM_SEVERAL_SELLERS} copies of one printing from different sellers.`);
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
    costNotes.push("The shipping price of a Wizard seller could not be read; trustee fees are an estimate.");
  }
  if (estimatedParcels) {
    costNotes.push("Shipping and trustee fees are an estimate for every parcel the Wizard did not show exactly like this.");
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
    overLimit,
    unknownTrustee: unknownTrusteeSellers.length > 0,
    usedSellers,
    droppedSellers,
    selectedOffers,
    allocations: allocationsOf(demandOffers, demands),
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

// Which listing serves which demand (index into offerGroups). selectedOffers merges demands that share one.
function allocationsOf(demandOffers, demands) {
  const indexById = new Map(demands.map(({ demandId }, demandIndex) => [demandId, demandIndex]));
  const entries = new Map();
  for (const { demandId, sellerIndex, itemIndex, requiredQuantity } of demandOffers) {
    const key = `${demandId}|${sellerIndex}:${itemIndex}`;
    if (!entries.has(key)) entries.set(key, { demandIndex: indexById.get(demandId), sellerIndex, itemIndex, quantity: 0 });
    entries.get(key).quantity += Number(requiredQuantity);
  }
  return [...entries.values()];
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
