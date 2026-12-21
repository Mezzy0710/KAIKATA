// Explanations for shipping headroom and consolidation opportunities. The values here are
// hypothetical shipping exposure, never realized savings. Inputs are the same calibrated
// rows and seller costs used by the optimizer.
import { calculateShippingCost } from "./shipping.mjs?v=20261218a";
import { estimateSellerCost } from "./seller-cost.mjs?v=20261218a";
import { offerSubtotal, roundMoney } from "./format.mjs?v=20261221a";
import { normalizeOfferKey } from "./offer-groups.mjs?v=20261221a";

const MAX_PROBE_CARDS = 250;
const MAX_PROBE_VALUE_EUR = 500;
const SAME_PRICE_EPSILON = 0.005;

export function analyzeSellerHeadroom({ seller, sellerIndex, offers = [], sellerCost, shippingRecords = [] }) {
  const quantity = offers.reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1), 0);
  const articleValue = roundMoney(offerSubtotal(offers));
  const blockedReason = seller?.shippingCostOverride !== null && seller?.shippingCostOverride !== undefined
    ? "Manual shipping override does not reveal the next shipping step."
    : seller?.shippingCostObserved === true && sellerCost?.shippingUnknown
      ? "Wizard shipment changed; its next shipping cost is unknown."
      : sellerCost?.source === "unresolved" || !Number.isFinite(sellerCost?.shippingValue)
        ? "Current shipping cost is unresolved."
        : "";
  if (blockedReason) return { ok: false, quantity, articleValue, reason: blockedReason, estimated: false };

  const usableRows = seller?.observedShipping
    ? shippingRecords.filter((row) => row.fallbackOnly !== true)
    : shippingRecords;
  if (!usableRows.length) return { ok: false, quantity, articleValue, reason: "The seller's observed methods do not price this shipment.", estimated: false };
  const current = calculateShippingCost({ shippingRecords: usableRows, country: seller.sellerCountry, cardCount: quantity, orderValue: articleValue });
  if (!current.ok) return { ok: false, quantity, articleValue, reason: current.reason, estimated: false };
  const baseline = Number(sellerCost?.shippingValue ?? current.cost);
  if (Math.abs(current.cost - baseline) > SAME_PRICE_EPSILON) {
    return { ok: false, quantity, articleValue, reason: "Calibrated shipping does not match the displayed seller cost.", estimated: false };
  }

  let additionalCards = 0;
  let nextCardShipping = current.cost;
  for (let count = 1; count <= MAX_PROBE_CARDS; count += 1) {
    const probe = calculateShippingCost({ shippingRecords: usableRows, country: seller.sellerCountry, cardCount: quantity + count, orderValue: articleValue });
    if (!probe.ok || Math.abs(probe.cost - baseline) > SAME_PRICE_EPSILON) {
      nextCardShipping = probe.ok ? probe.cost : null;
      break;
    }
    additionalCards = count;
  }

  let valueRoom = 0;
  let nextValueShipping = current.cost;
  const valueBoundaries = [...new Set([25, ...usableRows.map(rowValueLimit).filter(Number.isFinite)])]
    .filter((value) => value >= articleValue && value <= MAX_PROBE_VALUE_EUR)
    .sort((a, b) => a - b);
  for (const boundary of valueBoundaries) {
    const atBoundary = calculateShippingCost({ shippingRecords: usableRows, country: seller.sellerCountry, cardCount: quantity, orderValue: boundary });
    if (!atBoundary.ok || Math.abs(atBoundary.cost - baseline) > SAME_PRICE_EPSILON) {
      valueRoom = Math.max(0, Math.round((boundary - 0.01 - articleValue) * 100) / 100);
      nextValueShipping = atBoundary.ok ? atBoundary.cost : null;
      break;
    }
    const beyondBoundary = calculateShippingCost({ shippingRecords: usableRows, country: seller.sellerCountry, cardCount: quantity, orderValue: boundary + 0.01 });
    if (!beyondBoundary.ok || Math.abs(beyondBoundary.cost - baseline) > SAME_PRICE_EPSILON) {
      valueRoom = Math.max(0, Math.round((boundary - articleValue) * 100) / 100);
      nextValueShipping = beyondBoundary.ok ? beyondBoundary.cost : null;
      break;
    }
    valueRoom = Math.round((boundary + 0.01 - articleValue) * 100) / 100;
  }

  const estimated = current.estimatedWeight > 100 || quantity > 40;
  const nextShipping = [nextCardShipping, nextValueShipping].filter(Number.isFinite).sort((a, b) => a - b)[0] ?? null;
  return {
    ok: true, quantity, articleValue, additionalCards, valueRoom,
    currentShipping: baseline, nextShipping,
    potentialShippingIncrease: nextShipping === null ? null : roundMoney(Math.max(0, nextShipping - baseline)),
    method: current.method, estimated,
    reason: estimated ? "Weight above 40 cards is estimated." : "Based on the currently available shipping rows and seller method list."
  };
}

export function rankHeadroomFlags(entries) {
  return entries
    .filter((entry) => entry.headroom?.ok && (entry.headroom.potentialShippingIncrease > 0 && (entry.headroom.additionalCards > 0 || entry.headroom.valueRoom > 0)))
    .map((entry) => ({
      type: "headroom", sellerIndex: entry.sellerIndex, sellerName: entry.seller.sellerName,
      amountAtStake: entry.headroom.potentialShippingIncrease, amountLabel: "Potential shipping increase", headroom: entry.headroom,
      reason: `${entry.headroom.additionalCards} more card${entry.headroom.additionalCards === 1 ? "" : "s"} and ${formatEuro(entry.headroom.valueRoom)} of value fit before the modeled shipping price changes.`
    }));
}

// Move all one or two selected copies only when existing cart data shows matching stock at
// another used seller. Full recalculated costs include shipping and trustee deltas on both.
export function rankConsolidationFlags(entries) {
  const flags = [];
  for (const source of entries) {
    const sourceOffers = source.offers || [];
    const sourceQuantity = sourceOffers.reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1), 0);
    if (sourceQuantity < 1 || sourceQuantity > 2 || source.sellerCost?.source === "unresolved" || source.sellerCost?.trusteeUnknown) continue;

    const alternatives = entries.filter((target) => target.sellerIndex !== source.sellerIndex && target.sellerCost?.source !== "unresolved" && !target.sellerCost?.trusteeUnknown && target.seller.shippingCostOverride == null && target.seller.shippingCostObserved !== true);
    for (const target of alternatives) {
      const replacements = [];
      const targetItems = target.seller.items || [];
      const remainingByItem = new Map(targetItems.map((item, index) => {
        const itemIndex = item.itemIndex ?? index;
        const alreadySelected = target.offers.filter((offer) => Number(offer.itemIndex) === Number(itemIndex))
          .reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1), 0);
        return [item, Number(item.quantity || 1) - alreadySelected];
      }));
      let valid = true;
      for (const offer of sourceOffers) {
        const quantity = Number(offer.requiredQuantity || offer.quantity || 1);
        const matching = targetItems.find((item) => normalizeOfferKey(item.cardName) === normalizeOfferKey(offer.cardName)
          && Number.isFinite(Number(item.price)) && (remainingByItem.get(item) || 0) >= quantity && samePrinting(item, offer));
        if (!matching) { valid = false; break; }
        remainingByItem.set(matching, remainingByItem.get(matching) - quantity);
        replacements.push({ ...offer, sellerIndex: target.sellerIndex, itemIndex: matching.itemIndex, unitPrice: Number(matching.price), requiredQuantity: quantity, quantity, source: "cart" });
      }
      if (!valid) continue;

      const targetAfterOffers = [...target.offers, ...replacements];
      const targetAfter = estimateSellerCost(target.seller, target.sellerIndex, targetAfterOffers, target.shippingRecords);
      if (!Number.isFinite(targetAfter.totalCost)) continue;
      const totalAfter = targetAfter.totalCost + offerSubtotal(targetAfterOffers);
      const totalBefore = Number(source.sellerCost.totalCost) + Number(target.sellerCost.totalCost) + offerSubtotal(sourceOffers) + offerSubtotal(target.offers);
      const euros = roundMoney(totalBefore - totalAfter);
      if (euros <= 0) continue;
      flags.push({
        type: "consolidation", sellerIndex: source.sellerIndex, targetSellerIndex: target.sellerIndex,
        sellerName: source.seller.sellerName, targetSellerName: target.seller.sellerName,
        amountAtStake: euros, amountLabel: "Potential total difference",
        reason: `Move ${sourceQuantity} card${sourceQuantity === 1 ? "" : "s"} to ${target.seller.sellerName}; recalculated card, shipping and trustee totals are ${formatEuro(euros)} lower.`
      });
    }
  }
  return flags;
}

export function rankSellerFlags(entries) {
  return [...rankHeadroomFlags(entries), ...rankConsolidationFlags(entries)]
    .sort((a, b) => (b.amountAtStake ?? -1) - (a.amountAtStake ?? -1) || a.sellerName.localeCompare(b.sellerName));
}

function samePrinting(item, offer) {
  const productA = item?.productId ?? item?.idProduct;
  const productB = offer?.productId ?? offer?.idProduct;
  if (productA !== undefined && productA !== null && productB !== undefined && productB !== null) {
    if (String(productA) !== String(productB)) return false;
  } else {
    const setA = String(item?.setName || item?.expansion || "").trim();
    const setB = String(offer?.setName || offer?.expansion || "").trim();
    const numberA = String(item?.collectorNumber || "").trim();
    const numberB = String(offer?.collectorNumber || "").trim();
    if (!setA || !setB || !numberA || !numberB || setA.toLowerCase() !== setB.toLowerCase() || numberA.toLowerCase() !== numberB.toLowerCase()) return false;
  }
  return ["language", "condition", "foil", "signed", "altered"].every((field) => {
    const a = item?.[field]; const b = offer?.[field];
    const hasA = a !== undefined && a !== null;
    const hasB = b !== undefined && b !== null;
    if (!hasA || !hasB) return !hasA && !hasB;
    return String(a).toLowerCase() === String(b).toLowerCase();
  });
}
function rowValueLimit(row) {
  for (const key of ["max_value_eur", "maxValueEur", "max_value", "maxValue", "max_order_value", "maxOrderValue"]) {
    const value = row?.raw?.[key] ?? row?.[key];
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return Number.NaN;
}
function formatEuro(value) { return `€${Number(value || 0).toFixed(2)}`; }
