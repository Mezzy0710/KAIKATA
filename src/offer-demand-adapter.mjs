// Explicit boundary between 6B page captures and the existing cart offer groups.
// Every unresolved field remains a blocking ambiguity until the user records an override.
import { normalizeOfferKey } from './offer-groups.mjs?v=20261223c';

// Worst to best. Wants lists carry the code, offers the full name.
const CONDITION_RANKS = new Map([['po', 'poor'], ['pl', 'played'], ['lp', 'light played'], ['gd', 'good'], ['ex', 'excellent'], ['nm', 'near mint'], ['mt', 'mint'], ['m', 'mint']]
  .flatMap(([code, name], rank) => [[code, Math.min(rank, 6)], [name, Math.min(rank, 6)]]));
const conditionRank = value => CONDITION_RANKS.get(norm(value)) ?? -1;
const norm = value => String(value ?? '').trim().toLocaleLowerCase();
const has = value => value !== null && value !== undefined && value !== '';

function offerFlag(offer, field) {
  if (typeof offer[field] === 'boolean') return { known: true, value: offer[field] };
  const source = [offer.comment, ...(Array.isArray(offer.extras) ? offer.extras : [])].filter(has).join(' ');
  if (!source) return { known: false, value: null };
  const yes = new RegExp(`\\b${field}\\b`, 'i').test(source);
  return { known: true, value: yes };
}

function checkWantOffer(want, offer) {
  const reasons = [];
  // The product ID is the printing. Set names are not compared: each page words them differently.
  if (want.productPath === 'product') {
    if (!has(want.idProduct) || !has(offer.productId)) reasons.push('printing is unknown');
    else if (String(want.idProduct) !== String(offer.productId)) return { eligible: false, reasons: [] };
  } else if (want.productPath !== 'any') reasons.push('printing rule is unknown');

  if (want.languageAny !== true) {
    if (!Array.isArray(want.languages) || !want.languages.length) reasons.push('language rule is unknown');
    else if (!has(offer.language)) reasons.push('offer language is unknown');
    else if (!want.languages.some(language => norm(language) === norm(offer.language))) return { eligible: false, reasons: [] };
  }

  if (!has(want.minCondition)) reasons.push('minimum condition is unknown');
  else if (!has(offer.condition)) reasons.push('offer condition is unknown');
  else {
    const minimum = conditionRank(want.minCondition);
    const actual = conditionRank(offer.condition);
    if (minimum < 0 || actual < 0) reasons.push('condition cannot be compared');
    else if (actual < minimum) return { eligible: false, reasons: [] };
  }

  for (const field of ['foil', 'signed', 'altered']) {
    if (!['yes', 'no', 'any'].includes(want[field])) reasons.push(`${field} rule is unknown`);
    else if (want[field] !== 'any') {
      const observed = offerFlag(offer, field);
      if (!observed.known) reasons.push(`${field} status is unknown`);
      else if (observed.value !== (want[field] === 'yes')) return { eligible: false, reasons: [] };
    }
  }
  return { eligible: reasons.length === 0, reasons };
}

export function candidateOfferEligible({ want, offer, allowedUnknownReasons = [] } = {}) {
  if (!want || typeof want !== 'object') return true;
  const check = checkWantOffer(want, offer || {});
  return check.eligible || (check.reasons.length > 0 && check.reasons.every(reason => allowedUnknownReasons.includes(reason)));
}

export function adaptSelectedWants({ capture, offerGroups = [], overrides = {} }) {
  const data = capture?.data || capture;
  if (!Array.isArray(data?.wants)) return { groups: [], desiredQuantityByCard: {}, ambiguities: ['Selected wants list is missing or malformed.'], warnings: [] };
  const groups = [];
  const desiredQuantityByCard = {};
  const ambiguities = [];
  const warnings = [...(data.warnings || [])];
  for (const want of data.wants) {
    const key = String(want.idWant || `row-${want.row || groups.length + 1}`);
    let sourceGroups = offerGroups.filter(group => group.offers.some(offer => normalizeOfferKey(offer.cardName) === normalizeOfferKey(want.cardName)));
    if (!sourceGroups.length) {
      ambiguities.push({ key, row: want.row, cardName: want.cardName, reasons: ['no required card with this name exists in the cart or Wizard result'] });
      continue;
    }
    if (want.productPath === 'product') {
      if (!has(want.idProduct)) {
        ambiguities.push({ key, row: want.row, cardName: want.cardName, reasons: ['selected printing ID is unknown'] });
        continue;
      }
      sourceGroups = sourceGroups.filter(group => group.offers.some(offer => String(offer.productId || '') === String(want.idProduct)));
      if (!sourceGroups.length) {
        ambiguities.push({ key, row: want.row, cardName: want.cardName, reasons: ['required printing is absent from the cart or Wizard result'] });
        continue;
      }
    } else if (want.productPath !== 'any') {
      ambiguities.push({ key, row: want.row, cardName: want.cardName, reasons: ['printing rule is unknown'] });
      continue;
    }
    if (!Number.isInteger(want.quantity) || want.quantity < 1) {
      ambiguities.push({ key, row: want.row, cardName: want.cardName, reasons: ['want quantity is missing or invalid'] });
      continue;
    }
    const base = { ...sourceGroups[0], offers: sourceGroups.flatMap(group => group.offers) };
    const checked = base.offers.map(offer => ({ offer, check: checkWantOffer(want, offer) }));
    const unknown = [...new Set(checked.flatMap(item => item.check.reasons))];
    const allowed = new Set(overrides[key] || []);
    const blocking = unknown.filter(reason => !allowed.has(reason));
    if (blocking.length) ambiguities.push({ key, row: want.row, cardName: want.cardName, reasons: blocking });
    const eligible = checked.filter(item => item.check.eligible || (item.check.reasons.length > 0 && item.check.reasons.every(reason => allowed.has(reason)))).map(item => item.offer);
    const demandKey = `want:${key}:${base.cardName}`;
    groups.push({ ...base, cardName: demandKey, displayCardName: base.cardName, cardKey: normalizeOfferKey(want.cardName), printingRule: null, offers: eligible, requiredQuantity: want.quantity, variantCount: new Set(eligible.map(o => `${o.productId}|${o.setName}|${o.language}|${o.condition}|${o.foil}`)).size || 1, wantRow: want.row, wantId: key, exactPrinting: want.productPath === "product", selectedWant: { ...want }, allowedUnknownWantReasons: [...allowed] });
    desiredQuantityByCard[demandKey] = want.quantity;
  }
  return { groups, desiredQuantityByCard, ambiguities, warnings };
}

export function wizardCaptureToCartPayload(capture) {
  const data = capture?.data || capture;
  if (!Array.isArray(data?.sellers) || !data.sellers.length) throw new Error('Wizard capture has no seller rows.');
  const warnings = [...(data.warnings || [])];
  const sellers = data.sellers.map((seller, index) => {
    const sellerName = seller.sellerName || `Wizard seller ${index + 1}`;
    const required = ['sellerName', 'country', 'articleValue', 'shipping', 'total'];
    const missing = required.filter(field => !has(seller[field]));
    if (missing.length) warnings.push(`${sellerName}: Wizard costs/details unknown (${missing.join(', ')}).`);
    for (const warning of seller.warnings || []) warnings.push(`${sellerName}: ${warning}`);
    return {
      sellerName,
      sellerCountry: seller.country || 'Unknown',
      articleValue: seller.articleValue,
      // The Wizard observed this shipment price. Keep it as an observed fixed cost;
      // do not infer a method or extrapolate a different subtotal's shipping.
      shippingValue: seller.shipping,
      shippingCostOverride: Number.isFinite(seller.shipping) ? seller.shipping : null,
      shippingCostObserved: Number.isFinite(seller.shipping),
      shippingMethod: '',
      trackingStatus: 'unknown',
      trusteeValue: null,
      trusteeUnknown: true,
      total: seller.total,
      items: (seller.articles || []).map((article, articleIndex) => {
        const label = article.cardName || `article ${article.idArticle || articleIndex + 1}`;
        for (const warning of article.warnings || []) {
          warnings.push(`${sellerName}: ${label}${article.idArticle ? ` (article ${article.idArticle})` : ''}: ${warning}`);
        }
        return {
          articleId: article.idArticle, productId: article.idProduct, cardName: article.cardName,
          setName: article.expansion, expansionId: article.idExpansion, condition: article.condition,
          language: article.language, quantity: article.quantity, price: article.unitPrice,
          foil: article.foil, signed: Array.isArray(article.extras) ? article.extras.some(value => /signed/i.test(value)) : null,
          altered: Array.isArray(article.extras) ? article.extras.some(value => /altered/i.test(value)) : null,
          comment: (article.extras || []).join(', '), extras: article.extras || []
        };
      })
    };
  });
  return { source: 'wizard-capture', url: capture?.sourceUrl || '', sellers, warnings };
}

export function wantAmbiguityOverrides(want, offers) {
  return [...new Set(offers.flatMap(offer => checkWantOffer(want, offer).reasons))];
}
