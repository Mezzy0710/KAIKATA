// Savings vs Wizard safeguards. This module never changes optimizer scoring: it checks
// that the captured Wizard basket is complete, equivalent, and re-scored per seller.
import { estimateSellerCost } from './seller-cost.mjs?v=20261218a';

export const WIZARD_COMPARISON_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const RECONCILIATION_TOLERANCE_CENTS = 5;
const hasValue = value => value !== null && value !== undefined && value !== '';
const finiteMoney = value => hasValue(value) && Number.isFinite(Number(value));
const moneyCents = value => Math.round(Number(value) * 100);
const dollars = cents => Number.isInteger(cents) ? cents / 100 : null;
const norm = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

export function compareWizardBasket({
  source,
  capturedAt,
  summary,
  sellers = [],
  warnings = [],
  result,
  demandGroups = null,
  variantPreferences = {},
  now = Date.now()
} = {}) {
  if (source !== 'wizard-capture') return null;

  const reasons = [];
  const addReason = message => { if (!reasons.includes(message)) reasons.push(message); };
  const parsedCaptureTime = Date.parse(capturedAt || '');
  const dateIsValid = Number.isFinite(parsedCaptureTime);
  if (!dateIsValid) addReason('The Wizard capture date is missing or invalid, so freshness cannot be checked.');
  else if (parsedCaptureTime > now + 5 * 60 * 1000) addReason('The Wizard capture date is in the future. Refresh the Wizard result before comparing.');
  else if (now - parsedCaptureTime >= WIZARD_COMPARISON_MAX_AGE_MS) addReason('The Wizard result is older than 24 hours. Refresh it before comparing.');

  if (!Array.isArray(sellers) || !sellers.length) {
    addReason('The original Wizard seller rows are missing.');
    sellers = [];
  }
  if (Array.isArray(warnings) && warnings.length) {
    addReason('The Wizard capture has parser warnings, so its original basket may be partial.');
  }
  if (!summary || typeof summary !== 'object') addReason('The Wizard summary is missing.');

  const sourceCopies = sellers.reduce((total, seller) => total + (seller.items || []).reduce((sum, item) => {
    const quantity = Number(item.quantity);
    return sum + (Number.isInteger(quantity) && quantity > 0 ? quantity : 0);
  }, 0), 0);
  const originalArticleCents = sumSellerField(sellers, 'articleValue');
  const originalShippingCents = sumSellerField(sellers, 'shippingValue');
  const originalSubtotalCents = sumSellerField(sellers, 'total');
  const originalTrusteeKnown = sellers.length > 0 && sellers.every(seller =>
    seller.trusteeUnknown !== true && finiteMoney(seller.trusteeValue));
  const originalTrusteeCents = originalTrusteeKnown ? sumSellerField(sellers, 'trusteeValue') : null;
  const originalKnownCents = originalSubtotalCents === null ? null : originalSubtotalCents + (originalTrusteeCents || 0);

  if (summary) {
    const summarySellerCount = Number(summary.shipments);
    const summaryCopies = Number(summary.articles ?? summary.wantedArticles);
    if (!Number.isInteger(summarySellerCount) || summarySellerCount !== sellers.length) {
      addReason('The Wizard summary seller count does not match the captured seller rows.');
    }
    if (!Number.isInteger(summaryCopies) || summaryCopies !== sourceCopies) {
      addReason('The Wizard summary quantity does not match the captured article rows.');
    }
    for (const [field, observedCents, label] of [
      ['articleValue', originalArticleCents, 'article value'],
      ['shipping', originalShippingCents, 'shipping'],
      ['total', originalSubtotalCents, 'known subtotal']
    ]) {
      if (!finiteMoney(summary[field]) || observedCents === null || Math.abs(moneyCents(summary[field]) - observedCents) > RECONCILIATION_TOLERANCE_CENTS) {
        addReason(`The Wizard summary ${label} does not reconcile with the captured seller rows.`);
      }
    }
  }

  if (sellers.some(seller => !finiteMoney(seller.trusteeValue) || seller.trusteeUnknown === true)) {
    addReason('Trustee fees are missing from the original Wizard total.');
  }

  for (const [sellerIndex, seller] of sellers.entries()) {
    const sellerName = seller.sellerName || `Seller ${sellerIndex + 1}`;
    if (!Array.isArray(seller.items) || !seller.items.length) {
      addReason(`${sellerName}: Wizard article rows are missing.`);
      continue;
    }
    if (!finiteMoney(seller.articleValue) || !finiteMoney(seller.shippingValue) || !finiteMoney(seller.total)) {
      addReason(`${sellerName}: article, shipping, or total cost is missing.`);
      continue;
    }
    if (seller.shippingCostObserved !== true || !finiteMoney(seller.shippingCostOverride)) {
      addReason(`${sellerName}: the original shipping amount is not recorded as observed.`);
      continue;
    }
    const offers = [];
    let sellerRowsComplete = true;
    seller.items.forEach((item, itemIndex) => {
      if (!validDemandIdentity(item) || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) < 1 || !finiteMoney(item.price) || Number(item.price) < 0) {
        sellerRowsComplete = false;
        return;
      }
      offers.push({
        ...item,
        sellerIndex,
        itemIndex,
        quantity: Number(item.quantity),
        requiredQuantity: Number(item.quantity),
        unitPrice: Number(item.price)
      });
    });
    if (!sellerRowsComplete || offers.length !== seller.items.length) {
      addReason(`${sellerName}: a required copy is missing product, finish, language, condition, price, or quantity data.`);
      continue;
    }

    const rescored = estimateSellerCost(seller, sellerIndex, offers, []);
    if (rescored.shippingUnknown || !Number.isFinite(rescored.shippingValue)) {
      addReason(`${sellerName}: the original Wizard shipment could not be re-scored with its observed shipping amount.`);
      continue;
    }
    const articleDelta = Math.abs(moneyCents(rescored.articleValue) - moneyCents(seller.articleValue));
    const shippingDelta = Math.abs(moneyCents(rescored.shippingValue) - moneyCents(seller.shippingValue));
    const totalDelta = Math.abs(moneyCents(rescored.articleValue + rescored.shippingValue) - moneyCents(seller.total));
    if (articleDelta > RECONCILIATION_TOLERANCE_CENTS || shippingDelta > RECONCILIATION_TOLERANCE_CENTS || totalDelta > RECONCILIATION_TOLERANCE_CENTS) {
      addReason(`${sellerName}: the original Wizard basket does not re-score within €0.05 for this seller.`);
    }
  }

  const sourceSignature = demandSignature(sellers.flatMap((seller, sellerIndex) => (seller.items || []).map((item, itemIndex) => ({
    ...item,
    requiredQuantity: item.quantity,
    sellerIndex,
    itemIndex
  }))));
  const selectedOffers = Array.isArray(result?.selectedOffers) ? result.selectedOffers : [];
  const selectedSignature = demandSignature(selectedOffers);
  const equivalentDemand = sourceSignature !== null && selectedSignature !== null && sameSignature(sourceSignature, selectedSignature);
  if (!equivalentDemand) {
    addReason('The selected plan does not contain the same required copies, printings, finishes, languages, and conditions as the Wizard basket.');
  }
  if (selectedOffers.some(offer => offer.source === 'candidate')) {
    addReason('The selected plan includes offers outside the captured Wizard basket.');
  }

  if (Array.isArray(demandGroups)) {
    const preferenceFilteredGroups = demandGroups.map(group => ({
      ...group,
      offers: eligibleOffersForGroup(group, variantPreferences)
    }));
    const groupedCopies = preferenceFilteredGroups.reduce((sum, group) => sum + (Number.isInteger(Number(group.requiredQuantity)) && Number(group.requiredQuantity) > 0 ? Number(group.requiredQuantity) : 0), 0);
    if (groupedCopies !== sourceCopies) addReason('Explicit demand quantities or restrictions differ from the original Wizard basket.');
    const membership = new Map();
    for (const group of preferenceFilteredGroups) {
      for (const offer of group.offers || []) {
        const key = listingKey(offer);
        if (key) membership.set(key, (membership.get(key) || 0) + 1);
      }
    }
    const originalKeys = sellers.flatMap((seller, sellerIndex) => (seller.items || []).map((item, itemIndex) => `${sellerIndex}:${itemIndex}`));
    if (originalKeys.some(key => membership.get(key) !== 1)) {
      addReason('The original Wizard basket does not satisfy the active offer restrictions, or the restrictions overlap ambiguously.');
    }
    if (selectedOffers.some(offer => membership.get(listingKey(offer)) !== 1)) {
      addReason('A selected offer is outside the active printing, finish, language, condition, or explicit want restrictions.');
    }
  }

  if (result?.partialPlan === true || (Array.isArray(result?.insufficientGroups) && result.insufficientGroups.length)) {
    addReason('Some required copies are unavailable in the selected plan.');
  }

  const selectedArticleCents = selectedOffers.length ? sumOfferArticles(selectedOffers) : 0;
  const reportedArticleCents = finiteMoney(result?.cardTotal) ? moneyCents(result.cardTotal) : null;
  if (reportedArticleCents === null || Math.abs(reportedArticleCents - selectedArticleCents) > RECONCILIATION_TOLERANCE_CENTS) {
    addReason('The selected article amount does not reconcile with the selected copies.');
  }

  const usedSellerIndexes = [...new Set(selectedOffers.map(offer => Number(offer.sellerIndex)).filter(Number.isInteger))];
  const selectedCostsBySeller = new Map((Array.isArray(result?.sellerCosts) ? result.sellerCosts : []).map(cost => [Number(cost.sellerIndex), cost]));
  let selectedShippingCents = 0;
  let selectedTrusteeCents = 0;
  let selectedFeeCents = 0;
  let selectedShippingUnknown = false;
  let selectedTrusteeUnknown = false;
  const sellersWithUnknownShipping = [];
  const sellersWithUnknownTrustee = [];
  for (const sellerIndex of usedSellerIndexes) {
    const cost = selectedCostsBySeller.get(sellerIndex);
    const sellerName = result?.usedSellers?.find(entry => Number(entry.sellerIndex) === sellerIndex)?.seller?.sellerName || `Selected seller ${sellerIndex + 1}`;
    if (!cost) {
      selectedShippingUnknown = true;
      selectedTrusteeUnknown = true;
      sellersWithUnknownShipping.push(sellerName);
      sellersWithUnknownTrustee.push(sellerName);
      addReason(`${sellerName}: selected seller costs are missing.`);
      continue;
    }
    if (cost.shippingUnknown === true || !finiteMoney(cost.shippingValue)) {
      selectedShippingUnknown = true;
      sellersWithUnknownShipping.push(sellerName);
    } else selectedShippingCents += moneyCents(cost.shippingValue);
    if (cost.trusteeUnknown === true || !finiteMoney(cost.trusteeFeeValue)) {
      selectedTrusteeUnknown = true;
      sellersWithUnknownTrustee.push(sellerName);
    } else selectedTrusteeCents += moneyCents(cost.trusteeFeeValue);
    if (!finiteMoney(cost.cardmarketFeeValue ?? 0)) addReason(`${sellerName}: a selected Cardmarket fee is unknown.`);
    else selectedFeeCents += moneyCents(cost.cardmarketFeeValue ?? 0);
  }
  if (sellersWithUnknownShipping.length) {
    addReason(`Shipping is unknown for ${sellersWithUnknownShipping.length} selected seller(s); no Wizard shipping is extrapolated to a changed shipment.`);
  }
  if (sellersWithUnknownTrustee.length) {
    addReason(`Trustee fees are unknown for ${sellersWithUnknownTrustee.length} selected seller(s).`);
  }
  if (result?.shippingIncomplete === true && !selectedShippingUnknown) {
    selectedShippingUnknown = true;
    addReason('Selected shipping costs are marked incomplete.');
  }
  if (result?.trusteeIncomplete === true && !selectedTrusteeUnknown) {
    selectedTrusteeUnknown = true;
    addReason('Selected trustee fees are marked incomplete.');
  }
  if (result?.totalIncomplete === true && !selectedShippingUnknown && !selectedTrusteeUnknown) {
    addReason('The optimizer marks the selected total incomplete.');
  }
  const selectedKnownCents = selectedArticleCents + selectedShippingCents + selectedTrusteeCents + selectedFeeCents;
  const reportedSelectedCents = finiteMoney(result?.selectedTotal) ? moneyCents(result.selectedTotal) : null;
  if (reportedSelectedCents === null || Math.abs(reportedSelectedCents - selectedKnownCents) > RECONCILIATION_TOLERANCE_CENTS) {
    addReason('The selected known amount does not reconcile with its article and seller cost components.');
  }

  const complete = reasons.length === 0;
  return {
    complete,
    savings: complete && originalKnownCents !== null ? dollars(originalKnownCents - selectedKnownCents) : null,
    reasons,
    equivalentDemand,
    reconciled: !reasons.some(reason => /re-score|reconcile|summary .* does not/i.test(reason)),
    capturedAt: dateIsValid ? new Date(parsedCaptureTime).toISOString() : null,
    original: {
      sellerCount: sellers.length,
      copies: sourceCopies,
      articleValue: dollars(originalArticleCents),
      shippingValue: dollars(originalShippingCents),
      trusteeValue: originalTrusteeCents === null ? null : dollars(originalTrusteeCents),
      trusteeUnknown: !originalTrusteeKnown,
      totalKnown: dollars(originalKnownCents)
    },
    selected: {
      sellerCount: usedSellerIndexes.length,
      copies: selectedOffers.reduce((sum, offer) => sum + offerQuantity(offer), 0),
      articleValue: dollars(selectedArticleCents),
      shippingValue: dollars(selectedShippingCents),
      shippingUnknown: selectedShippingUnknown,
      trusteeValue: selectedTrusteeUnknown ? null : dollars(selectedTrusteeCents),
      trusteeUnknown: selectedTrusteeUnknown,
      totalKnown: dollars(selectedKnownCents)
    }
  };
}

function sumSellerField(sellers, field) {
  if (sellers.some(seller => !finiteMoney(seller?.[field]))) return null;
  return sellers.reduce((sum, seller) => sum + moneyCents(seller[field]), 0);
}

function validDemandIdentity(item) {
  return Boolean(norm(item?.cardName))
    && hasValue(item?.productId)
    && typeof item?.foil === 'boolean'
    && Boolean(norm(item?.language))
    && Boolean(norm(item?.condition))
    && typeof item?.signed === 'boolean'
    && typeof item?.altered === 'boolean';
}

function demandSignature(offers) {
  const counts = new Map();
  for (const offer of offers || []) {
    if (!validDemandIdentity(offer)) return null;
    const quantity = offerQuantity(offer);
    if (!Number.isInteger(quantity) || quantity < 1) return null;
    const identity = JSON.stringify([
      norm(offer.cardName), String(offer.productId), offer.foil,
      norm(offer.language), norm(offer.condition), offer.signed, offer.altered
    ]);
    counts.set(identity, (counts.get(identity) || 0) + quantity);
  }
  return counts;
}

function sameSignature(left, right) {
  return left.size === right.size && [...left].every(([key, count]) => right.get(key) === count);
}

function offerQuantity(offer) {
  const quantity = Number(offer?.requiredQuantity ?? offer?.quantity);
  return Number.isInteger(quantity) && quantity > 0 ? quantity : 0;
}

function sumOfferArticles(offers) {
  return offers.reduce((sum, offer) => {
    const price = Number(offer.unitPrice ?? offer.price);
    const quantity = offerQuantity(offer);
    return sum + (Number.isFinite(price) && price >= 0 ? moneyCents(price) * quantity : 0);
  }, 0);
}

function listingKey(offer) {
  return Number.isInteger(Number(offer?.sellerIndex)) && Number.isInteger(Number(offer?.itemIndex))
    ? `${Number(offer.sellerIndex)}:${Number(offer.itemIndex)}`
    : '';
}

function eligibleOffersForGroup(group, variantPreferences) {
  const preferences = variantPreferences?.[group.cardName] || {};
  const hasRequired = Object.values(preferences).some(value => value === 'require');
  return (group.offers || []).filter(offer => {
    const variantKey = [offer.setName || '', offer.collectorNumber || '', offer.language || '', offer.condition || ''].join('|');
    const preference = preferences[variantKey] || 'any';
    return preference !== 'exclude' && (!hasRequired || preference === 'require');
  });
}
