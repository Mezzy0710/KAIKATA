import { estimateShipmentWeight } from "./shipping.mjs?v=20261225z2";

/**
 * Returns a shipping cost result shaped like calculateShippingCost's output, but
 * using seller.shippingCostOverride as the fixed cost. Only call this when
 * seller.shippingCostOverride is a finite number (including 0 for free shipping).
 */
export function applyShippingOverride(seller, offers) {
  const quantity = offers.reduce((sum, o) => sum + Number(o.requiredQuantity || o.quantity || 1), 0);
  const overrideCost = seller.shippingCostOverride;
  const method = seller.shippingMethod || "Manual override";
  // A fixed price changes the cost source, not the identity of the selected
  // shipping method. Registered mail has a different trustee rate from other
  // tracked mail, so retain that fact for manually priced shipments.
  const isRegistered = /\bregistered\b|\beinschreiben\b/i.test(method);
  return {
    ok: true,
    cost: overrideCost,
    basePrice: overrideCost,
    cardmarketFeeValue: 0,
    method,
    tracked: seller.trackingStatus === "tracked",
    isRegistered,
    country: seller.sellerCountry || "",
    cardCount: quantity,
    estimatedWeight: estimateShipmentWeight(offers.length),
    trackedRequired: false,
    eligibleCount: 1,
    candidateCount: 1,
    cardmarketFeeIncluded: false,
    reason: "Manual shipping cost override applied"
  };
}
