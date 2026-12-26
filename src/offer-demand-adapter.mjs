// Explicit boundary between 6B page captures and the existing cart offer groups.
// Every unresolved field remains a blocking ambiguity until the user records an override.
import { conditionRank } from './offer-check.mjs?v=20261226a1';
import { normalizeOfferKey } from './offer-groups.mjs?v=20261226a1';

const norm = value => String(value ?? '').trim().toLocaleLowerCase();
const has = value => value !== null && value !== undefined && value !== '';

// A minimum condition the user chose for a want whose list row shows none. It is kept with that
// row's accepted reasons, so it is saved and restored like them.
const CHOICE = 'choice:minCondition:';
export const conditionChoice = code => `${CHOICE}${code}`;
const isChoice = value => String(value).startsWith(CHOICE);
export const chosenOnly = overrides => Object.fromEntries(Object.entries(overrides)
  .map(([key, values]) => [key, values.filter(isChoice)]).filter(([, values]) => values.length));
export const chosenCondition = accepted => (accepted || []).find(isChoice)?.slice(CHOICE.length) || '';
export function withChosenCondition(want, accepted) {
  const code = chosenCondition(accepted);
  return has(want.minCondition) || !code ? want : { ...want, minCondition: code };
}

function offerFlag(offer, field) {
  if (typeof offer[field] === 'boolean') return { known: true, value: offer[field] };
  const source = [offer.comment, ...(Array.isArray(offer.extras) ? offer.extras : [])].filter(has).join(' ');
  // A read list of extras (even an empty one) shows every special mark the page gave the offer.
  if (!source && !Array.isArray(offer.extras)) return { known: false, value: null };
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

// Could a page that lists this want show the offer? Only a known difference rules it out.
export function wantMayShow(want, offer) {
  const check = checkWantOffer(want, offer);
  return check.eligible || check.reasons.length > 0;
}

// Without an applied wants list the Wizard's own choices are the rule for a card: its languages,
// nothing worse than the worst copy it chose, signed or altered only if it chose one. Unknown
// values on either side stay out. (The printing and foil state: printingRule in offer-groups.mjs.)
export function wizardOfferEligible(group, offer) {
  const chosen = (group.offers || []).filter(item => item.source !== 'candidate');
  const languages = new Set(chosen.map(item => norm(item.language)).filter(Boolean));
  const ranks = chosen.map(item => conditionRank(item.condition));
  const marked = (item, field) => typeof item[field] === 'boolean' ? item[field] : Array.isArray(item.extras) ? item.extras.some(value => norm(value) === field) : null;
  const rank = conditionRank(offer.condition);
  return languages.has(norm(offer.language))
    && rank >= 0 && ranks.length > 0 && !ranks.includes(-1) && rank >= Math.min(...ranks)
    && ['signed', 'altered'].every(field => marked(offer, field) === false || (marked(offer, field) === true && chosen.some(item => marked(item, field) === true)));
}

// Is this group's card one the list names? "Swamp (V.1)" on the list says nothing about "Swamp (V.2)".
const versionOf = name => norm(name).match(/\(v\.\d+\)$/)?.[0] || '';
const onList = (group, wants) => wants.some(want => group.offers.some(offer => normalizeOfferKey(offer.cardName) === normalizeOfferKey(want.cardName)
  && (!versionOf(offer.cardName) || !versionOf(want.cardName) || versionOf(offer.cardName) === versionOf(want.cardName))));

// Cart cards the list does not name are kept as they are (notOnList), with the cart's quantity:
// leaving them out would count their price as a saving.
// missingAsDemand (Wizard results): a listed card the result lacks completely becomes a demand without
// offers, so the plan names it and stays incomplete until a seller's page shows a copy or the user
// leaves the row out (its reason among the row's overrides).
// addMissing (the user's press): the same for a cart, and for a card that is there only in another printing. Only
// rows whose rule was read; a missing minimum condition can still be chosen.
// newCard: false where the row takes the place of a printing in the cart, whose price the saving counts.
export const NOT_IN_RESULT = 'no required card with this name exists in the cart or Wizard result';
export const OTHER_PRINTING = 'required printing is absent from the cart or Wizard result';
export const ABSENT = [NOT_IN_RESULT, OTHER_PRINTING];
const validQuantity = want => Number.isInteger(want.quantity) && want.quantity > 0;
export const canLookFor = want => validQuantity(want) && (want.productPath === 'any' || (want.productPath === 'product' && has(want.idProduct)))
  && (want.languageAny === true || want.languages?.length > 0) && ['foil', 'signed', 'altered'].every(field => ['yes', 'no', 'any'].includes(want[field]));
export function adaptSelectedWants({ capture, offerGroups = [], overrides = {}, missingAsDemand = false, addMissing = false }) {
  const data = capture?.data || capture;
  if (!Array.isArray(data?.wants)) return { wants: [], groups: [], desiredQuantityByCard: {}, ambiguities: ['Selected wants list is missing or malformed.'], warnings: [] };
  const wants = []; // the rows with the conditions the user chose
  const groups = [];
  const desiredQuantityByCard = {};
  const ambiguities = [];
  const warnings = [...(data.warnings || [])];
  // A row that could not be used must not take its card out of the plan: the cart's own groups stay.
  const unread = new Set();
  const used = new Set();
  const otherPrintings = []; // [demand, the groups with the card's other printings]
  const addWithoutOffers = (want, key, reason) => {
    if ((overrides[key] || []).includes(reason)) return null;
    const demandKey = `want:${key}:${want.cardName}`;
    const demand = { cardName: demandKey, displayCardName: want.cardName, cardKey: normalizeOfferKey(want.cardName), printingRule: null, offers: [], requiredQuantity: want.quantity, variantCount: 1, wantRow: want.row, wantId: key, exactPrinting: want.productPath === 'product', selectedWant: { ...want }, allowedUnknownWantReasons: (overrides[key] || []).filter(one => one !== reason), missingFromResult: true, newCard: true };
    groups.push(demand);
    desiredQuantityByCard[demandKey] = want.quantity;
    return demand;
  };
  const skip = (found, entry) => { for (const group of found) unread.add(group); ambiguities.push(entry); };
  for (const listed of data.wants) {
    const key = String(listed.idWant || `row-${listed.row || groups.length + 1}`);
    const want = withChosenCondition(listed, overrides[key]);
    wants.push(want);
    let sourceGroups = offerGroups.filter(group => group.offers.some(offer => normalizeOfferKey(offer.cardName) === normalizeOfferKey(want.cardName)));
    const named = sourceGroups;
    if (!sourceGroups.length) {
      ambiguities.push({ key, row: want.row, cardName: want.cardName, reasons: [NOT_IN_RESULT] });
      if ((missingAsDemand && validQuantity(want)) || (addMissing && canLookFor(want))) addWithoutOffers(want, key, NOT_IN_RESULT);
      continue;
    }
    if (want.productPath === 'product') {
      if (!has(want.idProduct)) {
        skip(named, { key, row: want.row, cardName: want.cardName, reasons: ['selected printing ID is unknown'] });
        continue;
      }
      sourceGroups = sourceGroups.filter(group => group.offers.some(offer => String(offer.productId || '') === String(want.idProduct)));
      if (!sourceGroups.length) {
        ambiguities.push({ key, row: want.row, cardName: want.cardName, reasons: [OTHER_PRINTING] });
        const demand = addMissing && canLookFor(want) && addWithoutOffers(want, key, OTHER_PRINTING);
        if (demand) otherPrintings.push([demand, named]);
        continue;
      }
    } else if (want.productPath !== 'any') {
      skip(named, { key, row: want.row, cardName: want.cardName, reasons: ['printing rule is unknown'] });
      continue;
    }
    if (!Number.isInteger(want.quantity) || want.quantity < 1) {
      skip(named, { key, row: want.row, cardName: want.cardName, reasons: ['want quantity is missing or invalid'] });
      continue;
    }
    for (const group of sourceGroups) used.add(group);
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
  // The cart's printing leaves the plan unless another row takes it: then the wanted one replaces it.
  for (const [demand, named] of otherPrintings) {
    demand.replacesPrinting = true;
    demand.newCard = !named.some(group => !used.has(group) && !unread.has(group) && onList(group, data.wants));
  }
  for (const group of offerGroups) {
    if (onList(group, data.wants) && !(unread.has(group) && !used.has(group))) continue;
    groups.push({ ...group, notOnList: true });
    desiredQuantityByCard[group.cardName] = group.requiredQuantity;
  }
  return { wants, groups, desiredQuantityByCard, ambiguities, warnings };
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
      // It includes the trustee fee (see splitWizardCharge in seller-cost.mjs), so the total is complete.
      shippingValue: seller.shipping,
      shippingCostOverride: Number.isFinite(seller.shipping) ? seller.shipping : null,
      shippingCostObserved: Number.isFinite(seller.shipping),
      shippingMethod: '',
      trackingStatus: 'unknown',
      trusteeValue: null,
      trusteeUnknown: !Number.isFinite(seller.shipping),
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
  // When it was read: only newer seller stock may change its prices.
  return { source: 'wizard-capture', url: capture?.sourceUrl || '', ...(capture?.capturedAt ? { extractedAt: capture.capturedAt } : {}), sellers, warnings };
}
