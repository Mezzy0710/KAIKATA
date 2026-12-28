// The address of a seller's page, filtered for one planned card (docs/ux/three-step-panel/spec.md, 8). Pure.
// The filter only brings the offer onto the page: extension/wants-page.js still looks for the article ID.
import { conditionRank } from './offer-check.mjs?v=20270101a1';
import { cardmarketUrl } from './panel-view.mjs?v=20270101a1';

// Cardmarket's numbers. A language that is not listed here is left out of the address.
const LANGUAGE_IDS = {
  english: 1, french: 2, german: 3, spanish: 4, italian: 5, 's-chinese': 6, 'simplified chinese': 6, japanese: 7,
  portuguese: 8, russian: 9, korean: 10, 't-chinese': 11, 'traditional chinese': 11
};
export const languageId = name => LANGUAGE_IDS[String(name || '').trim().toLowerCase()] ?? null;
const yesNo = value => (typeof value === 'boolean' ? (value ? 'Y' : 'N') : '');
const numeric = value => (/^[1-9]\d*$/.test(String(value ?? '')) ? String(value) : '');

// row: a row of the confirmed plan. known: Cardmarket addresses, for the user's own site language.
// Returns the filtered address and the one with the name alone, for when the first shows nothing.
export function sellerPageAddresses(row, ...known) {
  const rank = [row.conditionCode, row.condition].map(conditionRank).find(value => value >= 0) ?? -1; // 0 Poor … 6 Mint
  const name = String(row.cardName || '').replace(/\s*\(V\.\d+\)\s*$/i, '').trim();
  const address = filters => cardmarketUrl(`Users/${encodeURIComponent(row.sellerDisplayName)}/Offers/Singles?${
    Object.entries({ name, ...filters, sortBy: 'name_asc' }).filter(([, value]) => value !== '').map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')}`, ...known);
  return [address({
    idExpansions: numeric(row.expansionId),
    idLanguages: languageId(row.language) ?? '',
    condition: rank < 0 ? '' : 7 - rank, // the worst condition that is shown: 1 Mint … 7 Poor
    isFoil: yesNo(row.foil), isSigned: yesNo(row.signed), isAltered: yesNo(row.altered)
  }), address({})];
}

// languages: names, [] for any.
// A printing's product page, showing offers of the watched languages, lowest condition and finish.
// Cardmarket's product page filters were not tried on the live site yet.
export function productPageAddress({ productId, languages = [], condition, foil }, ...known) {
  const rank = condition ? conditionRank(condition) : -1, ids = languages.map(languageId);
  const filters = Object.entries({
    idProduct: numeric(productId), language: ids.every(Boolean) ? ids.join(',') : '',
    minCondition: rank < 0 ? '' : 7 - rank, isFoil: yesNo(foil)
  }).filter(([, value]) => value !== '');
  return numeric(productId) ? cardmarketUrl(`Products?${filters.map(([key, value]) => `${key}=${value}`).join('&')}`, ...known) : '';
}
