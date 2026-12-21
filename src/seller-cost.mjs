// Per-seller shipping + trustee estimate for a set of offers, including the trustee-observed rule (S4.0).
import { roundMoney, offerSubtotal } from "./format.mjs?v=20261221a";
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
  const shippingResult = hasOverride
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
      shippingValue: Number.POSITIVE_INFINITY,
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
    totalCost: roundMoney(shippingValue + trusteeFeeValue),
    shippingDebug: shippingResult,
    trusteeDebug: trusteeResult
  };
}

export function estimateCurrentTotal(sellers) {
  const sellerTotals = sellers.map((seller) => Number(seller.total)).filter(Number.isFinite);
  if (sellerTotals.length) {
    return sellerTotals.reduce((sum, total) => sum + total, 0);
  }

  return sellers.reduce((sum, seller) => {
    const cardTotal = seller.items.reduce((itemSum, item) => itemSum + Number(item.quantity || 1) * Number(item.price || 0), 0);
    return sum + cardTotal + sellerFixedCost(seller);
  }, 0);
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
