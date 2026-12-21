// Per-seller shipping + trustee estimate for a set of offers, including the trustee-observed rule (S4.0).
import { roundMoney, offerSubtotal } from "./format.mjs?v=20261218a";
import { applyShippingOverride } from "./shipping-override.mjs?v=20261218a";
import { calculateShippingCost, calculateTrusteeFee } from "./shipping.mjs?v=20261218a";

export function sellerFixedCost(seller) {
  const explicitFixed = Number(seller.shippingValue || 0) + Number(seller.trusteeValue || 0);
  if (explicitFixed > 0) {
    return explicitFixed;
  }

  const total = Number(seller.total);
  const article = Number(seller.articleValue);
  if (Number.isFinite(total) && Number.isFinite(article) && total >= article) {
    return total - article;
  }

  return 0;
}

export function estimateSellerCost(seller, sellerIndex, offers, shippingRecords) {
  const articleValue = roundMoney(offerSubtotal(offers));
  const quantity = offers.reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1), 0);

  const hasOverride = seller.shippingCostOverride !== null && seller.shippingCostOverride !== undefined && Number.isFinite(seller.shippingCostOverride);
  const wizardShipmentChanged = seller.shippingCostObserved === true && !isEquivalentObservedShipment(seller, offers);
  const shippingResult = wizardShipmentChanged
    ? {
        ok: false,
        cost: null,
        method: "Wizard-observed shipping (reference only)",
        tracked: seller.trackingStatus === "tracked",
        isRegistered: false,
        country: seller.sellerCountry || "",
        cardCount: quantity,
        estimatedWeight: null,
        trackedRequired: false,
        eligibleCount: 0,
        candidateCount: 0,
        reason: "Wizard shipment contents changed; observed shipping cannot be applied to this basket"
      }
    : hasOverride
    ? applyShippingOverride(seller, offers)
    : calculateShippingCost({
        // A Map holds calibrated per-seller rows (see shipping-calibration.mjs).
        shippingRecords: shippingRecords instanceof Map ? shippingRecords.get(sellerIndex) || [] : shippingRecords,
        country: seller.sellerCountry,
        cardCount: quantity,
        orderValue: articleValue
      });

  const trusteeMethod = shippingResult.ok ? shippingResult.method : seller.shippingMethod;
  const trusteeTracked = shippingResult.ok ? shippingResult.tracked : seller.trackingStatus === "tracked";
  const trusteeResult = calculateTrusteeFee({
    articleValue,
    shippingMethod: trusteeMethod,
    tracked: trusteeTracked,
    isRegistered: shippingResult.ok ? shippingResult.isRegistered : false,
    sellerLifetimeSales: seller.sellerLifetimeSales ?? seller.completedSales ?? null
  });
  const exactParsedTrustee = exactParsedTrusteeValue(seller, articleValue, quantity, trusteeMethod, trusteeTracked);
  const trusteeUnknown = seller.trusteeUnknown === true;
  const trusteeFeeValue = trusteeUnknown ? 0 : roundMoney(exactParsedTrustee ?? trusteeResult.fee);
  const trusteeSource = trusteeUnknown ? "unknown" : exactParsedTrustee !== null ? "parsed_exact" : "estimated_rule";
  const trusteeSourceLabel = trusteeUnknown ? "Unknown (excluded from known-cost subtotal)" : exactParsedTrustee !== null ? "Exact from parsed cart" : "Estimated from trustee rule";

  if (!shippingResult.ok) {
    return {
      sellerIndex,
      source: "unresolved",
      sourceLabel: "No valid dynamic shipping row",
      articleValue,
      quantity,
      estimatedWeight: shippingResult.estimatedWeight,
      shippingMethod: seller.shippingMethod || "Unknown shipping",
      trackingStatus: shippingResult.tracked ? "tracked" : "untracked",
      isRegistered: shippingResult.isRegistered || false,
      cardmarketFeeValue: 0,
      trusteeFeeValue,
      trusteeUnknown,
      trusteeRate: trusteeResult.rate,
      trusteeMethodCategory: trusteeResult.methodCategory,
      trusteeSource,
      trusteeSourceLabel,
      shippingValue: wizardShipmentChanged ? null : Number.POSITIVE_INFINITY,
      shippingUnknown: wizardShipmentChanged,
      shippingReferenceValue: wizardShipmentChanged && Number.isFinite(seller.shippingValue) ? seller.shippingValue : null,
      totalCost: Number.POSITIVE_INFINITY,
      shippingDebug: shippingResult,
      trusteeDebug: trusteeResult
    };
  }

  const shippingValue = roundMoney(shippingResult.cost);

  return {
    sellerIndex,
    source: hasOverride ? "manual_override" : "recalculated",
    sourceLabel: hasOverride ? "Manual shipping cost override" : "Dynamic shipping from table",
    articleValue,
    quantity,
    estimatedWeight: shippingResult.estimatedWeight,
    shippingMethod: shippingResult.method,
    trackingStatus: shippingResult.tracked ? "tracked" : "untracked",
    isRegistered: shippingResult.isRegistered || false,
    cardmarketFeeValue: shippingResult.cardmarketFeeValue,
    trusteeFeeValue,
    trusteeUnknown,
    trusteeRate: trusteeResult.rate,
    trusteeMethodCategory: trusteeResult.methodCategory,
    trusteeSource,
    trusteeSourceLabel,
    shippingValue,
    shippingUnknown: false,
    shippingReferenceValue: null,
    totalCost: roundMoney(shippingValue + trusteeFeeValue),
    shippingDebug: shippingResult,
    trusteeDebug: trusteeResult
  };
}

export function estimateCurrentTotal(sellers) {
  // A partial set of seller totals is not a cart baseline. In particular,
  // Number(null) is zero and would silently drop a seller from the comparison.
  if (!sellers.length || sellers.some((seller) => seller.total === null || seller.total === undefined || seller.total === "" || !Number.isFinite(Number(seller.total)))) {
    return null;
  }
  return sellers.reduce((sum, seller) => sum + Number(seller.total), 0);
}

export function isEquivalentObservedShipment(seller, offers) {
  const items = Array.isArray(seller?.items) ? seller.items : [];
  if (!items.length || offers.length !== items.length) return false;
  const byIndex = new Map(offers.map((offer) => [Number(offer.itemIndex), offer]));
  if (byIndex.size !== items.length) return false;
  return items.every((item, itemIndex) => {
    const offer = byIndex.get(itemIndex);
    if (!offer) return false;
    const originalQuantity = Number(item.quantity || 1);
    const selectedQuantity = Number(offer.requiredQuantity || offer.quantity || 1);
    const originalPrice = Number(item.price);
    const selectedPrice = Number(offer.unitPrice);
    return selectedQuantity === originalQuantity
      && Number.isFinite(originalPrice)
      && Number.isFinite(selectedPrice)
      && Math.abs(originalPrice - selectedPrice) < 0.005
      && sameKnownText(item.cardName, offer.cardName)
      && sameKnownText(item.setName, offer.setName)
      && sameKnownText(item.collectorNumber, offer.collectorNumber)
      && sameKnownText(item.language, offer.language)
      && sameKnownText(item.condition, offer.condition)
      && (!item.articleId || String(item.articleId) === String(offer.articleId || ""))
      && (!item.productId || String(item.productId) === String(offer.productId || ""))
      && sameKnownFlag(item.foil, offer.foil)
      && sameKnownFlag(item.signed, offer.signed)
      && sameKnownFlag(item.altered, offer.altered);
  });
}

function sameKnownText(original, selected) {
  if (original === null || original === undefined || original === "") return true;
  return String(original).trim().toLowerCase() === String(selected ?? "").trim().toLowerCase();
}

function sameKnownFlag(original, selected) {
  if (typeof original !== "boolean") return true;
  return original === selected;
}

export function exactParsedTrusteeValue(seller, articleValue, quantity, shippingMethod, tracked) {
  if (seller.trusteeValue === null || seller.trusteeValue === undefined || seller.trusteeValue === "") {
    return null; // Number(null) is 0: an unread fee must not count as "no fee".
  }
  const parsedTrusteeValue = Number(seller.trusteeValue);
  if (!Number.isFinite(parsedTrusteeValue)) {
    return null;
  }

  const parsedArticleValue = Number(seller.articleValue);
  const parsedQuantity = seller.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0);
  if (Math.abs(parsedArticleValue - articleValue) > 0.005 || parsedQuantity !== quantity) {
    return null;
  }

  const parsedMethod = normalizeMethodForComparison(seller.shippingMethod);
  const selectedMethod = normalizeMethodForComparison(shippingMethod);
  if (parsedMethod && selectedMethod && parsedMethod !== selectedMethod) {
    return null;
  }

  const parsedTracked = seller.trackingStatus || "unknown";
  const selectedTracked = tracked ? "tracked" : "untracked";
  if (parsedTracked !== "unknown" && parsedTracked !== selectedTracked) {
    return null;
  }

  return roundMoney(parsedTrusteeValue);
}

export function normalizeMethodForComparison(value) {
  return String(value || "")
    .toLowerCase()
    // The cart's dropdown line carries the price: "DPD EXPRESS A0 (8,80 €) max. Weight: 500g".
    .replace(/\(\s*[\d.,]+\s*€\s*\)/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\bmax weight\b.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}
