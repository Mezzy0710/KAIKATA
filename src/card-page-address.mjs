// The address of one card's page on Cardmarket, filtered for what the user accepts. Pure.
// Seen to work (25 Dec 2026, page saved while logged in): /Cards/<name> with sellerCountry, language and
// minCondition. The filters of a single version's page were not tried; extension/cartforge-card-sync.js
// compares what each page says about its filter and never trusts the address.
import { conditionRank } from './offer-check.mjs?v=20261227c1';
import { languageId } from './seller-page-address.mjs?v=20261227c1';
import { cardmarketUrl } from './panel-view.mjs?v=20261227c1';

// Cardmarket's numbers, from the page's own filter form.
const COUNTRY_IDS = {
  Austria: 1, Belgium: 2, Bulgaria: 3, Switzerland: 4, Cyprus: 5, 'Czech Republic': 6, Germany: 7, Denmark: 8, Estonia: 9, Spain: 10, Finland: 11, France: 12,
  'United Kingdom': 13, Greece: 14, Hungary: 15, Ireland: 16, Italy: 17, Liechtenstein: 18, Lithuania: 19, Luxembourg: 20, Latvia: 21, Malta: 22, Netherlands: 23,
  Norway: 24, Poland: 25, Portugal: 26, Romania: 27, Sweden: 28, Singapore: 29, Slovenia: 30, Slovakia: 31, Canada: 33, Croatia: 35, Japan: 36, Iceland: 37
};
export const COUNTRIES = Object.keys(COUNTRY_IDS);
const CODES = ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];

// "Minamo, School at Water's Edge" → Minamo-School-at-Waters-Edge
const slug = name => String(name || '').replace(/\s*\(V\.\d+\)\s*$/i, '').replace(/Æ/g, 'Ae').replace(/æ/g, 'ae').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/['’.,:!?"()]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');

// rule: { cardName, version (product ID or ''), pagePath (as the wants list links it), languages (names, [] = any),
// minCondition ('' = any) }. countries: names, or null for offers from everywhere. Null without a usable address.
export function cardPageTarget({ cardName, version = '', pagePath = '', languages = [], minCondition = '' }, countries, ...known) {
  const linked = /^(Cards\/[^/]+|Products\/Singles\/[^/]+\/[^/]+)$/.test(pagePath || '') && /^Cards/.test(pagePath) === !version ? pagePath : '';
  const path = linked || (version ? (/^\d+$/.test(version) ? 'Products' : '') : slug(cardName) && `Cards/${slug(cardName)}`);
  const from = (countries || []).filter(name => COUNTRY_IDS[name]).map(name => ({ id: COUNTRY_IDS[name], name }));
  if (!path || (countries && !from.length)) return null;
  // A language without a known number: no language filter, the offers are checked anyway.
  const spoken = languages.map(name => ({ id: languageId(name), name })), all = spoken.length && spoken.every(({ id }) => id) ? spoken : [];
  const rank = minCondition ? conditionRank(minCondition) : -1, conditions = rank > 0 ? CODES.slice(0, 7 - rank) : [];
  const place = from.length ? ['sellerCountry', from.map(({ id }) => id).join(',')] : null;
  const filters = [path === 'Products' && ['idProduct', version], place, all.length && ['language', all.map(({ id }) => id).join(',')],
    conditions.length && ['minCondition', conditions.length]].filter(Boolean);
  const query = list => list.map(([key, value]) => `${key}=${value}`).join('&'), url = cardmarketUrl(`${path}?${query(filters)}`, ...known);
  // One reading per card and rule, whichever countries were asked: they follow from the price of the day.
  return { key: `${path}?${query(filters.filter(filter => filter !== place))}`, cardName, url, countries: from, languages: all, conditions };
}
