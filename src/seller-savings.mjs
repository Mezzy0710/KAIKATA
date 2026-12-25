// Per-capture counterfactuals, not an allocation of the combined plan's saving.
// mergeFor must use the existing mergeCandidateOffers path with the same demand /
// preference context as optimize. Neither callback may mutate the cart or captures.
import { optimizeWithCandidates, SAVINGS_EPSILON } from "./candidate-impact.mjs?v=20261225z2";
import { withEstimatedTrustee } from "./seller-cost.mjs?v=20261225z2";

const money = value => `€${Number(value).toFixed(2)}`;
const round = value => Math.round(value * 100) / 100;
const quantity = offer => Number(offer.requiredQuantity ?? offer.quantity ?? 1);
const nameKey = name => String(name || "").trim().toLowerCase();
const cardKey = offer => offer.demandId ?? offer.comparableCardName ?? offer.cardName;
const total = result => Number.isFinite(result?.resolvedTotal) ? result.resolvedTotal : result?.selectedTotal;

// A Wizard seller without a readable shipping price carries trusteeUnknown, which marks every total
// incomplete: the fee is estimated and the result labelled. A cached cartResult was scored without the fee, so it is not reused
// then. Missing copies and unknown shipping stay unknown.
export function computeSellerSavings({ cart, captures = [], mergeFor, optimize: runOptimizer, cartResult = null }) {
  const estimate = (cart.sellers || []).some(seller => seller?.trusteeUnknown === true);
  const optimize = estimate ? (sellers, groups) => runOptimizer(withEstimatedTrustee(sellers), groups) : runOptimizer;
  const baseline = (estimate ? null : cartResult) ?? optimize(cart.sellers, cart.offerGroups);
  // The cart alone, at the prices the stock shows today for its own articles.
  const baselineFor = merged => !merged?.cartOfferGroups || merged.cartOfferGroups === cart.offerGroups ? baseline : optimize(cart.sellers, merged.cartOfferGroups);
  const rows = captures.map(capture => {
    // Let the real merger decide membership, duplicates and variant eligibility.
    // This also skips captures for other cards without duplicating normalization.
    const merged = mergeFor([capture]);
    const empty = merged.stats?.afterFilter === 0 && !merged.stats.moreInCart;
    const before = baselineFor(merged);
    const result = empty ? before : optimize(merged.sellers, merged.offerGroups);
    const sellerIndex = merged.sellers.findIndex(seller => nameKey(seller.sellerName) === nameKey(capture.sellerName));
    const seller = merged.sellers[sellerIndex];
    const adds = (result.selectedOffers || []).filter(offer => offer.source === "candidate");
    const movedCopies = adds.reduce((sum, offer) => sum + quantity(offer), 0);
    const movedCost = round(adds.reduce((sum, offer) => sum + quantity(offer) * offer.unitPrice, 0));
    const unknownReason = comparisonProblem(before, result);
    const saving = movedCopies === 0 ? 0 : unknownReason ? null : round(total(before) - total(result));
    const usedAfter = usedIndexes(result);
    const droppedSellers = [...usedIndexes(before)]
      .filter(index => !usedAfter.has(index) && cart.sellers[index])
      .map(index => cart.sellers[index].sellerName);
    const beforeIndex = cart.sellers.findIndex(entry => nameKey(entry.sellerName) === nameKey(capture.sellerName));
    const alreadyShipping = usedIndexes(before).has(beforeIndex);
    const beforeShipping = shipping(before, beforeIndex);
    const afterShipping = shipping(result, sellerIndex);
    const shippingDelta = beforeShipping === null || afterShipping === null ? null : round(afterShipping - beforeShipping);
    const replacedCost = replacementCost(before, result, adds);
    const premium = replacedCost === null ? null : round(movedCost - replacedCost);
    let kind = "unknown";
    if (saving !== null) {
      if (saving <= SAVINGS_EPSILON) kind = "no-change";
      else if (droppedSellers.length) kind = "drops-sellers";
      else if (!alreadyShipping) kind = "new-shipment";
      else if (shippingDelta !== null && Math.abs(shippingDelta) <= SAVINGS_EPSILON) kind = "same-shipping";
      else if (shippingDelta > SAVINGS_EPSILON && shippingDelta < saving) kind = "fills-shipment";
      else kind = "lowers-total";
    }
    return {
      sellerName: seller?.sellerName || capture.sellerName,
      country: seller?.sellerCountry || capture.sellerCountry || "Unknown",
      saving, movedCopies, movedCost, estimate: estimate || Boolean(before.estimated || result.estimated),
      reason: {
        kind, droppedSellers,
        dearerBy: premium > SAVINGS_EPSILON ? premium : null,
        shippingDelta,
        ...(kind === "new-shipment" ? { newShipping: afterShipping } : {}),
        ...(kind === "unknown" ? { detail: unknownReason } : {})
      }
    };
  });
  // optimizeWithCandidates always asks for the baseline first. Supply the cached
  // result on that call so the entire operation costs at most N + 2 real runs.
  let first = true;
  const merged = captures.length ? mergeFor(captures) : null;
  const full = optimizeWithCandidates({
    cart: estimate ? { ...cart, sellers: withEstimatedTrustee(cart.sellers) } : cart, captures, merged,
    optimize: (sellers, groups) => {
      if (first) { first = false; return baselineFor(merged); }
      return optimize(sellers, groups);
    }
  });
  const fullResult = full.candidateResult ?? baseline;
  const planSaving = comparisonProblem(full.cartResult, fullResult) ? null
    : full.impact.state === "improved" ? full.impact.savings : 0;
  rows.sort((a, b) => (b.saving ?? -Infinity) - (a.saving ?? -Infinity));
  return { rows, planSaving, estimate: estimate || Boolean(baseline.estimated || fullResult.estimated), cartResult: baseline, fullResult: full.candidateResult, note: "Per-seller savings need not add up to the plan saving; moves can interact." };
}

function comparisonProblem(before, after) {
  if ([before, after].some(result => result?.partialPlan || (result?.insufficientGroups || []).some(group =>
    Number(group.missingQuantity ?? Math.max(0, Number(group.desiredQuantity || 0) - Number(group.allocatedQuantity || 0))) > 0))) {
    return "Missing requested copies";
  }
  if ([before, after].some(result => !result || result.totalIncomplete || !Number.isFinite(total(result)))) {
    return "Incomplete shipping or trustee costs";
  }
  const unresolved = result => Number.isFinite(result.unresolvedCount) ? result.unresolvedCount : (result.unresolvedSellers?.length || 0);
  if (unresolved(before) !== unresolved(after)) return "Shipping resolution differs between plans";
  return null;
}

function usedIndexes(result) {
  return new Set(result.usedSellers?.map(entry => entry.sellerIndex)
    ?? (result.selectedOffers || []).map(offer => offer.sellerIndex));
}

function shipping(result, index) {
  if (!usedIndexes(result).has(index)) return 0;
  const value = result.sellerCosts?.find(cost => cost.sellerIndex === index)?.shippingValue;
  return Number.isFinite(value) ? value : null;
}

// Compare only demands receiving stock, so unrelated cart-card moves do not get
// labelled as a premium on those stock copies. Include remaining cart allocations
// for split quantities; refuse attribution when quantities cannot be reconciled.
function replacementCost(before, after, adds) {
  const moved = new Map();
  for (const offer of adds) moved.set(cardKey(offer), (moved.get(cardKey(offer)) || 0) + quantity(offer));
  let cost = 0;
  for (const [key, count] of moved) {
    const sum = result => (result.selectedOffers || [])
      .filter(offer => offer.source !== "candidate" && cardKey(offer) === key)
      .reduce((acc, offer) => ({ count: acc.count + quantity(offer), cost: acc.cost + quantity(offer) * offer.unitPrice }), { count: 0, cost: 0 });
    const left = sum(before), right = sum(after);
    if (left.count - right.count !== count) return null;
    cost += left.cost - right.cost;
  }
  return Number.isFinite(cost) ? round(cost) : null;
}

export function describeSellerSaving(row, formatMoney = money) {
  const text = describeRow(row, formatMoney);
  return row.estimate === true && row.saving !== null && row.saving > SAVINGS_EPSILON ? { ...text, estimate: true } : text;
}

function describeRow(row, formatMoney) {
  const amount = row.saving > SAVINGS_EPSILON ? `−${formatMoney(row.saving)}` : "—";
  if (row.reason.kind === "no-change") return { amount: "—", detail: "No change to your total" };
  if (row.reason.kind === "unknown") return { amount: "—", detail: `Saving unknown: ${row.reason.detail || "Plan comparison needs review"}` };
  const lead = `Move ${row.movedCopies} card${row.movedCopies === 1 ? "" : "s"} here (${formatMoney(row.movedCost)})`;
  if (row.reason.kind === "new-shipment") return { amount, detail: `${lead}, including a new shipment (${formatMoney(row.reason.newShipping)})` };
  if (row.reason.kind === "lowers-total") return { amount, detail: lead };
  if (row.reason.kind === "same-shipping") return { amount, detail: `${lead}, same shipping` };
  if (row.reason.kind === "fills-shipment") return { amount, detail: `${lead}, fits in the same letter` };
  const sellers = row.reason.droppedSellers;
  const premium = row.reason.dearerBy > SAVINGS_EPSILON ? `${formatMoney(row.reason.dearerBy)} dearer, but ` : "";
  return { amount, detail: `${lead}, ${premium}${sellers.join(" and ")} and ${sellers.length === 1 ? "its" : "their"} shipping drop out` };
}

export function headline(rows, planSaving, total = rows.length, formatMoney = money, { estimate = rows.some(row => row.estimate === true) } = {}) {
  if (planSaving === null || !Number.isFinite(planSaving)) return null;
  if (planSaving <= SAVINGS_EPSILON) return "Your sellers' stock does not lower your total.";
  const about = `You can probably save about ${formatMoney(planSaving)}${estimate ? " (estimate)" : ""}.`;
  const count = rows.filter(row => row.saving > SAVINGS_EPSILON).length;
  if (count === 0) return `${about} Stock from several sellers together lowers your total.`;
  return `${about} Stock at ${count} of ${total} sellers lowers your total.`;
}
