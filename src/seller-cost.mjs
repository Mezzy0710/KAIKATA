// Per-seller shipping + trustee estimate for a set of offers, including the trustee-observed rule (S4.0).
import { roundMoney, offerSubtotal } from "./format.mjs?v=20261225z2";
import { applyShippingOverride } from "./shipping-override.mjs?v=20261225z2";
import { calculateShippingCost, calculateTrusteeFee, normalizeCountryForLookup, recordIsTracked, recordPaysFullTrusteeRate } from "./shipping.mjs?v=20261225z2";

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
  const shipmentChange = seller.shippingCostObserved === true ? observedShipmentChange(seller, offers) : "same";
  const wizardShipmentChanged = shipmentChange !== "same";
  // A Map holds calibrated per-seller rows (see shipping-calibration.mjs).
  const records = shippingRecords instanceof Map ? shippingRecords.get(sellerIndex) : shippingRecords;
  const tableShipping = (orderValue = articleValue, cardCount = quantity) => calculateShippingCost({
    shippingRecords: records || [],
    country: seller.sellerCountry,
    cardCount,
    orderValue
  });
  // The Wizard's price holds the trustee fee for the parcel it showed. That exact parcel costs just that;
  // for any other one the fee is taken out and worked out again.
  const own = seller.shippingCostObserved === true ? splitWizardCharge(observedShippingOf(seller), itemsValue(seller), records, seller.sellerCountry) : null;
  const repriced = shipmentChange !== "changed" && seller.shippingCostObserved === true ? repricedShipping(offers, tableShipping, own) : null;
  const wizardShipment = shipmentChange !== "same" || (seller.shippingCostObserved !== true && !hasOverride) ? observedElsewhere(seller, offers, records, shipmentChange === "removed" ? own : null) : null;
  // Not a parcel any Wizard result showed: an estimate, never below the charges it did show.
  const floor = !wizardShipment && (shipmentChange === "changed" || (seller.shippingCostObserved !== true && !hasOverride)) ? lowestCharge(seller, tableShipping, records) : null;
  const wizardShipmentEstimated = wizardShipmentChanged || floor !== null;
  const feeIncluded = wizardShipment ? wizardShipment.exact : own !== null && shipmentChange === "same" && !repriced && !offers.some(hasNewPrice);
  const charge = ({ shipping, isRegistered }) => ({ ...applyShippingOverride({ ...seller, shippingCostOverride: shipping }, offers), isRegistered: isRegistered === true });
  const shippingResult = wizardShipment
    ? charge(wizardShipment)
    : shipmentChange === "changed" || floor !== null
    ? changedWizardShipping(seller, quantity, tableShipping(), shipmentChange === "changed" && !(floor?.shipping > own.shipping) ? own : floor)
    : repriced
    ? repriced
    : own && !feeIncluded
    ? charge(own)
    : hasOverride
    ? applyShippingOverride(seller, offers)
    : tableShipping();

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
  const trusteeFeeValue = trusteeUnknown || feeIncluded ? 0 : roundMoney(exactParsedTrustee ?? trusteeResult.fee);
  const trusteeSource = trusteeUnknown ? "unknown" : feeIncluded ? "in_shipping" : exactParsedTrustee !== null ? "parsed_exact" : "estimated_rule";
  const trusteeSourceLabel = trusteeUnknown ? "Unknown (excluded from known-cost subtotal)" : feeIncluded ? "Included in the Wizard's shipping price" : exactParsedTrustee !== null ? "Exact from parsed cart" : "Estimated from trustee rule";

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
      shippingEstimated: false,
      shippingReferenceValue: wizardShipmentChanged && Number.isFinite(seller.shippingValue) ? seller.shippingValue : null,
      totalCost: Number.POSITIVE_INFINITY,
      shippingDebug: shippingResult,
      trusteeDebug: trusteeResult
    };
  }

  const shippingValue = roundMoney(shippingResult.cost);

  return {
    sellerIndex,
    source: hasOverride || wizardShipment ? "manual_override" : "recalculated",
    sourceLabel: wizardShipment?.exact ? "Read from another Wizard result" : wizardShipmentEstimated ? "Estimated: the contents of this Wizard shipment changed" : repriced ? "Estimated: the new article value needs another shipping method" : hasOverride ? "Manual shipping cost override" : "Dynamic shipping from table",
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
    shippingEstimated: wizardShipment ? !wizardShipment.exact : wizardShipmentEstimated || Boolean(repriced),
    shippingReferenceValue: !wizardShipment && (wizardShipmentChanged || repriced) && Number.isFinite(seller.shippingValue) ? seller.shippingValue : null,
    totalCost: roundMoney(shippingValue + trusteeFeeValue),
    shippingDebug: shippingResult,
    trusteeDebug: trusteeResult
  };
}

// The Wizard priced one exact shipment. With cards added or swapped the price can only be
// estimated: the table's price for the new contents, but never less than the Wizard saw.
// Without a valid table row it stays unknown. (Only removing cards keeps the observed price.)
function changedWizardShipping(seller, quantity, table, atLeast) {
  if (table.ok) {
    const seen = atLeast?.shipping > table.cost;
    return { ...table, cost: seen ? atLeast.shipping : table.cost, isRegistered: seen ? atLeast.isRegistered ?? table.isRegistered : table.isRegistered, reason: "Estimated for changed Wizard shipment contents" };
  }
  return {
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
  };
}

// A Wizard result (wizard-results.mjs) may have priced exactly this parcel. One that holds these articles
// and more is an estimate from above, one that holds only some of them an estimate from below; if the two
// contradict each other, the newer one counts. For a parcel with articles removed the imported result
// knows a price as well (own), so another one must be lower. Null = no such parcel.
// Only the exact parcel keeps the trustee fee in its price.
function observedElsewhere(seller, offers, records, own) {
  if (!seller.wizardShipments?.length) return null;
  const parcel = new Map();
  for (const offer of offers) {
    const id = String(offer.articleId || "");
    parcel.set(id, { price: offer.unitPrice, quantity: (parcel.get(id)?.quantity || 0) + Number(offer.requiredQuantity ?? offer.quantity ?? 1) });
  }
  const within = (left, right) => [...left].every(([id, { quantity, price }]) => right.has(id) && quantity <= right.get(id).quantity && Math.abs(price - right.get(id).price) < 0.005);
  let above = null, below = null;
  for (const shipment of seller.wizardShipments) {
    const articles = new Map(shipment.articles.map((article) => [article.articleId, article]));
    const holds = within(parcel, articles), held = within(articles, parcel);
    if (holds && held) return { shipping: shipment.shipping, exact: true };
    if (!holds && !held) continue;
    const seen = { ...splitWizardCharge(shipment.shipping, shipmentValue(shipment), records, seller.sellerCountry), capturedAt: shipment.capturedAt };
    if (holds && !(above?.shipping <= seen.shipping)) above = seen;
    if (held && !(below?.shipping >= seen.shipping)) below = seen;
  }
  if (!above) return null;
  const { shipping, isRegistered } = below?.shipping > above.shipping && Date.parse(below.capturedAt) > Date.parse(above.capturedAt) ? below : above;
  return !own || shipping < own.shipping ? { shipping, isRegistered, exact: false } : null;
}

// What this seller charged in the Wizard results for a parcel that needs, by the table, no dearer method
// than this one, without the trustee fee. Null = the results say nothing about it.
function lowestCharge(seller, tableShipping, records) {
  const shipments = seller.wizardShipments;
  if (!shipments?.length) return null;
  const now = tableShipping();
  if (!now.ok) return null;
  let priced = tablePrices.get(shipments);
  if (priced?.records !== records || priced.country !== seller.sellerCountry) {
    const seen = (shipment) => tableShipping(shipmentValue(shipment), shipment.articles.reduce((sum, { quantity }) => sum + quantity, 0));
    priced = { records, country: seller.sellerCountry, prices: shipments.map(seen), charges: shipments.map((shipment) => splitWizardCharge(shipment.shipping, shipmentValue(shipment), records, seller.sellerCountry)) };
    tablePrices.set(shipments, priced);
  }
  const charges = priced.charges.filter((_, index) => priced.prices[index].ok && priced.prices[index].cost <= now.cost);
  return charges.length ? charges.reduce((most, charge) => (charge.shipping > most.shipping ? charge : most)) : null;
}
const tablePrices = new WeakMap(); // a seller's wizardShipments → what the table asks for each: the search needs it thousands of times

export const observedShippingOf = (seller) => (Number.isFinite(seller.shippingCostOverride) ? seller.shippingCostOverride : Number(seller.shippingValue || 0));

const shipmentValue = ({ articles }) => roundMoney(articles.reduce((sum, { price, quantity }) => sum + price * quantity, 0));
const itemsValue = (seller) => shipmentValue({ articles: seller.items.map(({ price, quantity }) => ({ price, quantity: Number(quantity || 1) })) });
const hasNewPrice = (offer) => offer.cartUnitPrice !== undefined && Math.abs(offer.cartUnitPrice - offer.unitPrice) >= 0.005;

// The "Shipping Cost" of a Wizard result includes the trustee fee: in the December captures and the live
// test of 25 Dec 2026 it is, to the cent, the cart's shipping plus its trustee fee (44.44 € of cards: 5.53 €
// in the Wizard, 5.30 € + 0.23 € in the cart). What was shipping, and which rate was paid, follows from
// the table: the rate for which a method that pays this rate fits the rest. No such method: 0.5 %.
// articleValue: that of the parcel the Wizard showed. isRegistered: true = 1 %, null = not known.
const CHARGE_TOLERANCE = 0.25; // prices drift a little between two refreshes of the table
export function splitWizardCharge(charge, articleValue, records, country) {
  const fee = (isRegistered) => calculateTrusteeFee({ articleValue, tracked: true, isRegistered }).fee;
  if (!fee(false) || fee(true) > charge) return { shipping: charge, isRegistered: null };
  let best = { shipping: roundMoney(charge - fee(false)), isRegistered: null, gap: CHARGE_TOLERANCE + 0.005 };
  for (const record of records || []) {
    if (!recordIsTracked(record) || normalizeCountryForLookup(record.country) !== normalizeCountryForLookup(country)) continue;
    const isRegistered = recordPaysFullTrusteeRate(record), shipping = roundMoney(charge - fee(isRegistered));
    const gap = Math.abs(Number(record.price) - shipping);
    if (gap < best.gap) best = { shipping, isRegistered, gap };
  }
  return { shipping: best.shipping, isRegistered: best.isRegistered };
}

// The same articles at new prices are the same shipment, so the Wizard's price stays, unless the
// table asks for a dearer method at the new value (Cardmarket: tracked from 25 €). Null = stays.
function repricedShipping(offers, tableShipping, own) {
  if (!offers.some((offer) => offer.cartUnitPrice !== undefined)) return null;
  const before = tableShipping(roundMoney(offerSubtotal(offers.map((offer) => ({ ...offer, unitPrice: offer.cartUnitPrice ?? offer.unitPrice })))));
  const now = tableShipping();
  if (!before.ok || !now.ok || now.cost <= before.cost || now.cost <= own.shipping) return null;
  return { ...now, reason: "Estimated: the new article value needs another shipping method" };
}

// A Wizard seller whose shipping price could not be read has no known fee either. For a plan comparison
// it is estimated with the trustee rule (owner's decision, 22 Dec 2026) and every seller of such a plan
// is marked. Shallow copies: the imported sellers stay as read.
export function withEstimatedTrustee(sellers) {
  if (!sellers.some((seller) => seller?.trusteeUnknown === true)) return sellers;
  return sellers.map((seller) => ({ ...seller, trusteeUnknown: false, trusteeEstimated: true }));
}

export function estimateCurrentTotal(sellers) {
  const cartSellers = sellers.filter((seller) => seller?.source !== "candidate");
  // A partial set of seller totals is not a cart baseline. In particular,
  // Number(null) is zero and would silently drop a seller from the comparison.
  // Candidate sellers are appended for optimization, but never belonged to the
  // original cart whose captured totals make up this baseline.
  if (!cartSellers.length || cartSellers.some((seller) => seller.total === null || seller.total === undefined || seller.total === "" || !Number.isFinite(Number(seller.total)))) {
    return null;
  }
  return cartSellers.reduce((sum, seller) => sum + Number(seller.total), 0);
}

// The "now" a plan compares with, before any seller stock. The totals of a cart and of a Wizard result
// both include the trustee fee.
export const cartTotalNow = estimateCurrentTotal;

// The same cart at the prices the seller stock shows today, so a saving never counts a price that
// moved. A new article value can also move the trustee fee or need another shipping method; the
// plan pays that too, so both sides carry it.
// priceChanges: [{ sellerIndex, itemIndex, unitPrice }], once per cart row.
export function currentTotalToday(currentTotal, sellers, priceChanges, shippingRecords) {
  if (!Number.isFinite(currentTotal) || !priceChanges.length) return currentTotal;
  const today = new Map(priceChanges.map((change) => [`${change.sellerIndex}:${change.itemIndex}`, change.unitPrice]));
  return [...new Set(priceChanges.map((change) => change.sellerIndex))].reduce((total, sellerIndex) => {
    const seller = sellers[sellerIndex];
    const read = seller.items.map((item, itemIndex) => ({ ...item, itemIndex, unitPrice: item.price, requiredQuantity: item.quantity }));
    const now = read.map((offer) => {
      const unitPrice = today.get(`${sellerIndex}:${offer.itemIndex}`);
      return unitPrice === undefined ? offer : { ...offer, unitPrice, cartUnitPrice: offer.unitPrice };
    });
    const costs = [now, read].map((offers) => estimateSellerCost(seller, sellerIndex, offers, shippingRecords).totalCost);
    const fees = costs.every(Number.isFinite) ? costs[0] - costs[1] : 0;
    return total + offerSubtotal(now) - offerSubtotal(read) + fees;
  }, currentTotal);
}

export function isEquivalentObservedShipment(seller, offers) {
  return observedShipmentChange(seller, offers) === "same";
}

// "same": exactly the observed articles and copies, at any price. "removed": only fewer of them.
// "changed": anything else (added, swapped, or not provably the same articles).
function observedShipmentChange(seller, offers) {
  const items = Array.isArray(seller?.items) ? seller.items : [];
  if (!items.length || !Array.isArray(offers) || !offers.length) return "changed";
  const byIndex = new Map();
  for (const offer of offers) {
    const itemIndex = Number(offer.itemIndex);
    if (!Number.isInteger(itemIndex) || itemIndex < 0 || itemIndex >= items.length) return "changed";
    if (!byIndex.has(itemIndex)) byIndex.set(itemIndex, []);
    byIndex.get(itemIndex).push(offer);
  }
  let removed = byIndex.size < items.length;
  for (const [itemIndex, groupedOffers] of byIndex) {
    const item = items[itemIndex];
    const offer = groupedOffers[0];
    if (groupedOffers.some((other) => !sameOfferIdentity(offer, other))) return "changed";
    const originalQuantity = Number(item.quantity || 1);
    const selectedQuantity = groupedOffers.reduce((sum, selected) => {
      const quantity = Number(selected.requiredQuantity ?? selected.quantity ?? 1);
      return Number.isFinite(quantity) ? sum + quantity : Number.NaN;
    }, 0);
    const originalPrice = Number(item.price);
    // A new price in the seller stock does not make it another article.
    const selectedPrice = Number(offer.cartUnitPrice ?? offer.unitPrice);
    const sameArticle = selectedQuantity > 0 && selectedQuantity <= originalQuantity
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
    if (!sameArticle) return "changed";
    if (selectedQuantity < originalQuantity) removed = true;
  }
  return removed ? "removed" : "same";
}

function sameOfferIdentity(left, right) {
  const textFields = ["cardName", "setName", "collectorNumber", "language", "condition"];
  if (textFields.some((field) => normalizeIdentityText(left[field]) !== normalizeIdentityText(right[field]))) return false;
  if (String(left.articleId ?? "") !== String(right.articleId ?? "")) return false;
  if (String(left.productId ?? "") !== String(right.productId ?? "")) return false;
  return left.foil === right.foil && left.signed === right.signed && left.altered === right.altered
    && Number.isFinite(Number(left.unitPrice))
    && Number.isFinite(Number(right.unitPrice))
    && Math.abs(Number(left.unitPrice) - Number(right.unitPrice)) < 0.005;
}

function normalizeIdentityText(value) {
  return String(value ?? "").trim().toLowerCase();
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
