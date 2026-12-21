// Per-seller delivered savings from wants-list stock. Pure orchestration: merging,
// optimization and money formatting are supplied by the caller.
import { SAVINGS_EPSILON, buildCandidateImpact, optimizeWithCandidates } from "./candidate-impact.mjs?v=20261221a";

const roundMoney = (value) => Math.round(Number(value) * 100) / 100;
const defaultFormatMoney = (value) => `€${Number(value).toFixed(2)}`;

// mergeFor(subset) → { sellers, offerGroups, stats }; optimize(sellers, offerGroups) → plan.
// Without a supplied baseline this makes one cart run, one run per useful seller, and
// one full-stock run. A capture whose offers all miss cart demand gets no seller run.
export function computeSellerSavings({ cart, captures = [], mergeFor, optimize, cartResult = null, formatMoney = defaultFormatMoney }) {
  if (!cart || typeof mergeFor !== "function" || typeof optimize !== "function") {
    throw new TypeError("cart, mergeFor and optimize are required");
  }
  const stock = Array.isArray(captures) ? captures : [];
  let baseline = cartResult;
  const rows = [];

  // Run the combined comparison first so optimizeWithCandidates owns the ordinary
  // cart-only/full-stock pair. Seller rows then add at most one optimizer run each.
  const fullMerged = stock.length ? mergeFor(stock) : null;
  let fullResult = null;
  let planSaving = null;
  if (fullMerged && stock.length && !cartResult) {
    const full = optimizeWithCandidates({ cart, merged: fullMerged, optimize, captures: stock });
    baseline = full.cartResult;
    fullResult = full.candidateResult;
    planSaving = knownPlanSaving(baseline, fullResult, full.impact);
  }
  if (cartResult && stock.length) {
    fullResult = (fullMerged?.stats?.afterFilter ?? 0) > 0
      ? optimize(fullMerged.sellers, fullMerged.offerGroups)
      : cartResult;
    const impact = fullMerged
      ? buildCandidateImpact({ cartResult, candidateResult: fullResult, stats: fullMerged.stats, captures: stock, cartSellerCount: cart.sellers.length })
      : null;
    planSaving = impact ? knownPlanSaving(cartResult, fullResult, impact) : null;
  }

  for (const capture of stock) {
    const merged = mergeFor([capture]);
    if ((merged?.stats?.afterFilter ?? 0) <= 0) {
      rows.push(rowBase(capture, { saving: 0, movedCopies: 0, movedCost: 0, reason: { kind: "no-change", droppedSellers: [], dearerBy: null, shippingDelta: 0 } }));
      continue;
    }
    if (!baseline) baseline = optimize(cart.sellers, cart.offerGroups);
    const result = optimize(merged.sellers, merged.offerGroups);
    rows.push(rowBase(capture, comparePlans(baseline, result, cart.sellers, formatMoney)));
  }

  if (!baseline) baseline = optimize(cart.sellers, cart.offerGroups);
  rows.sort((a, b) => (b.saving ?? -Infinity) - (a.saving ?? -Infinity));
  return {
    rows,
    planSaving,
    note: "Per-seller savings are independent comparisons and need not add up to the full-plan saving.",
    cartResult: baseline,
    fullResult
  };
}

export function describeSellerSaving(row, formatMoney = defaultFormatMoney) {
  if (!row || row.saving === null || row.reason?.kind === "unknown") {
    const short = row?.reason?.detail || "plans are incomplete or shipping is unresolved";
    return { amount: "—", detail: `Saving unknown: ${short}` };
  }
  if (row.reason.kind === "no-change" || row.saving <= SAVINGS_EPSILON) {
    return { amount: "—", detail: "No change to your total" };
  }
  const n = Number(row.movedCopies) || 0;
  const moved = `Move ${n} ${n === 1 ? "card" : "cards"} here (${formatMoney(row.movedCost)})`;
  let detail = moved;
  if (row.reason.kind === "drops-sellers") {
    const names = row.reason.droppedSellers || [];
    const sellers = names.length > 1 ? `${names.slice(0, -1).join(" and ")} and ${names.at(-1)}` : names[0];
    detail += `${row.reason.dearerBy !== null ? `, ${formatMoney(row.reason.dearerBy)} dearer` : ""}, but ${sellers} and ${names.length === 1 ? "its" : "their"} shipping drop out`;
  } else if (row.reason.kind === "fills-shipment") {
    detail += ", fits in the same letter";
  } else {
    detail += ", same shipping";
  }
  return { amount: `−${formatMoney(row.saving)}`, detail };
}

export function headline(rows, planSaving, total, formatMoney = defaultFormatMoney) {
  if (planSaving === null || !Number.isFinite(Number(planSaving))) return null;
  const count = (rows || []).filter((row) => row.saving !== null && row.saving > SAVINGS_EPSILON).length;
  const sellers = (rows || []).length;
  if (Number(planSaving) <= SAVINGS_EPSILON) return "Your sellers' stock does not lower your total.";
  return `You can probably save about ${formatMoney(planSaving)}. Stock at ${count} of ${total ?? sellers} sellers lowers your total.`;
}

function rowBase(capture, values) {
  return { sellerName: capture?.sellerName || "", country: capture?.sellerCountry || "", ...values };
}

function comparePlans(before, after, cartSellers, formatMoney) {
  const moved = (after.selectedOffers || []).filter((offer) => offer.source === "candidate");
  const movedCopies = moved.reduce((sum, offer) => sum + quantityOf(offer), 0);
  const movedCost = roundMoney(moved.reduce((sum, offer) => sum + Number(offer.unitPrice || 0) * quantityOf(offer), 0));
  const common = { movedCopies, movedCost };
  if (!complete(before) || !complete(after) || unresolvedCount(before) !== unresolvedCount(after)) {
    return { ...common, saving: null, reason: { kind: "unknown", droppedSellers: [], dearerBy: null, shippingDelta: null, detail: "plans are incomplete or shipping is unresolved" } };
  }
  const saving = roundMoney(totalOf(before) - totalOf(after));
  const usedAfter = new Set((after.usedSellers || []).map((entry) => entry.sellerIndex));
  const droppedSellers = (before.usedSellers || [])
    .filter((entry) => !usedAfter.has(entry.sellerIndex) && cartSellers[entry.sellerIndex]?.source !== "candidate")
    .map((entry) => entry.seller?.sellerName || cartSellers[entry.sellerIndex]?.sellerName)
    .filter(Boolean);
  const replacedCost = replacedCartCost(before, moved);
  const difference = movedCost - replacedCost;
  const dearerBy = difference > SAVINGS_EPSILON ? roundMoney(difference) : null;
  const shippingDelta = ownShippingDelta(before, after, moved, cartSellers);
  let kind = "unknown";
  if (saving <= SAVINGS_EPSILON) kind = "no-change";
  else if (droppedSellers.length) kind = "drops-sellers";
  else if (shippingDelta !== null && shippingDelta <= SAVINGS_EPSILON) kind = "same-shipping";
  else if (shippingDelta !== null && shippingDelta > SAVINGS_EPSILON && shippingDelta < saving - SAVINGS_EPSILON) kind = "fills-shipment";
  const _ = formatMoney;
  return { ...common, saving, reason: { kind, droppedSellers, dearerBy, shippingDelta } };
}

function complete(result) {
  return result?.totalIncomplete !== true && missingCopies(result) === 0 && Number.isFinite(totalOf(result));
}
function missingCopies(result) {
  const groups = result?.insufficientGroups || [];
  if (!groups.length) return result?.partialPlan ? Infinity : 0;
  return groups.reduce((sum, group) => sum + Number(group.missingQuantity ?? Math.max(0, Number(group.desiredQuantity || 0) - Number(group.allocatedQuantity || 0))), 0);
}
function unresolvedCount(result) {
  return Number.isFinite(result?.unresolvedCount) ? result.unresolvedCount : (result?.unresolvedSellers?.length || 0);
}
function totalOf(result) {
  return Number.isFinite(result?.resolvedTotal) ? result.resolvedTotal : Number(result?.selectedTotal);
}
function quantityOf(offer) { return Number(offer.requiredQuantity || offer.quantity || 1); }

function replacedCartCost(before, moved) {
  const need = new Map();
  for (const offer of moved) {
    const key = cardKey(offer);
    need.set(key, (need.get(key) || 0) + quantityOf(offer));
  }
  let cost = 0;
  for (const offer of before.selectedOffers || []) {
    if (offer.source === "candidate") continue;
    const key = cardKey(offer);
    const quantity = Math.min(need.get(key) || 0, quantityOf(offer));
    if (!quantity) continue;
    cost += Number(offer.unitPrice || 0) * quantity;
    need.set(key, need.get(key) - quantity);
  }
  return roundMoney(cost);
}
function cardKey(offer) { return String(offer.comparableCardName || offer.cardName || "").trim().toLowerCase(); }

function knownPlanSaving(before, after, impact) {
  if (!complete(before) || !complete(after) || unresolvedCount(before) !== unresolvedCount(after)) return null;
  if (impact.state === "improved") return impact.savings;
  return impact.state === "nothing-better" ? 0 : null;
}

function ownShippingDelta(before, after, moved, cartSellers) {
  const candidateIndexes = new Set(moved.map((offer) => offer.sellerIndex));
  if (!candidateIndexes.size) return 0;
  let delta = 0;
  for (const index of candidateIndexes) {
    const beforeCost = (before.sellerCosts || []).find((cost) => cost.sellerIndex === index);
    const afterCost = (after.sellerCosts || []).find((cost) => cost.sellerIndex === index);
    const prior = cartSellers[index] && beforeCost ? Number(beforeCost.shippingValue) : 0;
    const next = afterCost ? Number(afterCost.shippingValue) : 0;
    if (!Number.isFinite(prior) || !Number.isFinite(next)) return null;
    delta += next - prior;
  }
  return roundMoney(delta);
}
