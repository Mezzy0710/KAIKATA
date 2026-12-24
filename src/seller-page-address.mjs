// The address of a seller's page, filtered for one planned card (docs/ux/three-step-panel/spec.md, 8). Pure.
// The filter only brings the offer onto the page: extension/wants-page.js still looks for the article ID.
import { conditionRank } from './offer-check.mjs?v=20261225a';
import { cardmarketUrl } from './panel-view.mjs?v=20261225a';

// Cardmarket's numbers. A language that is not listed here is left out of the address.
const LANGUAGE_IDS = {
  english: 1, french: 2, german: 3, spanish: 4, italian: 5, 's-chinese': 6, 'simplified chinese': 6, japanese: 7,
  portuguese: 8, russian: 9, 't-chinese': 11, 'traditional chinese': 11
};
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
    idLanguages: LANGUAGE_IDS[String(row.language || '').trim().toLowerCase()] ?? '',
    condition: rank < 0 ? '' : 7 - rank, // the worst condition that is shown: 1 Mint … 7 Poor
    isFoil: yesNo(row.foil), isSigned: yesNo(row.signed), isAltered: yesNo(row.altered)
  }), address({})];
}
