// What the price hit of a watch costs delivered. The daily price guide knows the lowest offer of all countries,
// but not where it is. The card's own pages on Cardmarket know (read by extension/cartforge-card-sync.js on the
// user's press). Pure: which page to read next, and what the pages read so far prove.
//
// Worth it: a copy at or below the price of the watch that costs no more delivered than a copy from the user's
// country (home) at that price would. A page shows the 50 cheapest offers, so every offer it does not show costs
// at least as much as its last one; with that, "not worth it" can be proven country by country.
import { cardPageTarget, COUNTRIES } from './card-page-address.mjs?v=20270101a1';
import { lookupFor, priceHit } from './price-hit.mjs';
import { acceptedLanguages } from './watchlist.mjs';
import { deliveryCost, freshReadings } from './card-offers.mjs?v=20270101a1';
import { isPlayableVersion } from './edition-names.mjs';
import { roundMoney } from './format.mjs?v=20270101a1';
import { recordIsTracked } from './shipping.mjs?v=20270101a1';

export const WATCH_PAGES_KEY = 'kaikataWatchPagesV1'; // written by cartforge-card-sync.js
export const HOME_KEY = 'kaikataHomeCountryV1';
export const DEFAULT_HOME = 'Germany';
const MAX_PAGES = 3; // for one card
const EPSILON = 0.005;
// From here import tax is added on arrival. KAIKATA does not know how much: such offers are shown, never counted.
export const OUTSIDE_EU = new Set(['United Kingdom', 'Switzerland', 'Liechtenstein', 'Norway', 'Iceland', 'Singapore', 'Canada', 'Japan']);
export const HOME_COUNTRIES = COUNTRIES.filter(country => !OUTSIDE_EU.has(country)).sort();
const NOT_COMPARABLE = /^(signed|altered|playset)$/i; // a playset has the price of four

// countries: names, or null for all.
export function targetFor(entry, countries, ...known) {
  const { condition = '' } = entry.filters, foil = entry.finish === 'foil';
  const target = cardPageTarget({ cardName: entry.cardName, version: entry.printing.productId || '', languages: acceptedLanguages(entry.filters), minCondition: condition }, countries, ...known);
  if (!target) return null;
  // Not known whether the page understands isFoil; every offer is checked for it anyway.
  const add = text => (foil ? `${text}${text.includes('?') ? '&' : '?'}isFoil=Y` : text);
  return { ...target, url: add(target.url).replace(/\?$/, ''), key: `${add(target.key)}#${target.countries.map(({ id }) => id).join(',') || 'all'}`, store: 'watch' };
}

// The pages of the newest check of this card: the one of all countries comes first, the others after it.
function pagesOf(entry, readings, now) {
  const start = targetFor(entry, null)?.key, fresh = freshReadings(Object.fromEntries(readings.map(reading => [reading.key, reading])), now);
  const first = fresh.find(reading => reading.key === start), base = start?.replace(/#all$/, '#');
  return first ? [first, ...fresh.filter(reading => reading !== first && reading.key.startsWith(base) && Date.parse(reading.capturedAt) >= Date.parse(first.capturedAt))] : [];
}

export const delivered = (country, value, records, { trackedOnly = false, sales = null } = {}) =>
  deliveryCost({ country, copies: 1, value, records: trackedOnly ? records.filter(recordIsTracked) : records, sales });
const least = (offers, key) => offers.reduce((best, offer) => (!best || offer[key] < best[key] ? offer : best), null);

// Is this offer a copy of what the watch, or the card on screen, stands for?
export const wantedOffer = entry => offer => offer.foil === (entry.finish === 'foil') && offer.price > 0 && !(offer.extras || []).some(extra => NOT_COMPARABLE.test(extra))
  && (entry.printing.productId ? String(offer.productId) === String(entry.printing.productId) : isPlayableVersion({ idProduct: offer.productId, idExpansion: offer.idExpansion })
    && !entry.printing.excluded?.includes(String(offer.productId)));

/**
 * null: no page of the last 24 hours. Otherwise { at, verdict, ignored, limit, offer, home, homeKnown, cheapest, shown, open }.
 * verdict: "worth"; "dear" (no copy is worth it, proven); "open" (none found, but the pages did not show enough).
 * offer: the cheapest copy delivered that is worth it, else the cheapest delivered. home: the same for the user's
 * country; homeKnown without home: there is none. cheapest: the lowest price without delivery. Each of them:
 * { country, seller, price, delivery, total, importTax }.
 */
export function watchCheck(entry, { readings = [], records, home = DEFAULT_HOME, now = Date.now() }) {
  const pages = pagesOf(entry, readings, now), target = entry.targetCents / 100;
  const atHome = pages.length && records ? delivered(home, target, records) : null;
  if (atHome === null) return null;
  const limit = roundMoney(target + atHome), byId = new Map(pages.flatMap(page => page.offers).map(offer => [String(offer.idArticle), offer]));
  const offers = [...byId.values()].filter(wantedOffer(entry)).flatMap(offer => {
    const delivery = delivered(offer.sellerCountry, offer.price, records, { trackedOnly: offer.trackedOnly === true, sales: offer.sellerSales ?? null });
    return delivery === null ? [] : [{ country: offer.sellerCountry, seller: offer.sellerName, price: offer.price, delivery, total: roundMoney(offer.price + delivery), importTax: OUTSIDE_EU.has(offer.sellerCountry) }];
  });
  const counted = offers.filter(offer => !offer.importTax), fits = (price, total) => price <= target + EPSILON && total <= limit + EPSILON;
  const worth = counted.filter(offer => fits(offer.price, offer.total));
  // The lowest price an offer from there can have that no page showed.
  const unseenFrom = country => Math.max(0, ...pages.filter(page => page.filterApplied && (!page.countries.length || page.countries.includes(country))).map(page => (page.more ? page.lastPrice ?? 0 : Infinity)));
  const open = HOME_COUNTRIES.filter(country => {
    const price = unseenFrom(country), delivery = price < Infinity ? delivered(country, price, records) : null;
    return delivery !== null && fits(price, price + delivery);
  });
  return {
    at: Math.min(...pages.map(page => Date.parse(page.capturedAt))), verdict: worth.length ? 'worth' : open.length ? 'open' : 'dear', ignored: pages.some(page => !page.filterApplied),
    limit, offer: least(worth, 'total') || least(counted, 'total'), home: least(counted.filter(offer => offer.country === home), 'total'), homeKnown: unseenFrom(home) === Infinity,
    cheapest: least(offers, 'price'), shown: pages.reduce((sum, page) => sum + page.shown, 0), open,
    // Printings the user left out stand between the others and can fill the 50 offers of a page.
    leftOut: pages.flatMap(page => page.offers).filter(offer => entry.printing.excluded?.includes(String(offer.productId))).length
  };
}

// "Not worth it" ends a price hit until a newer price list is there: a cheaper offer can have come since the page was read.
const outdated = (check, guide) => check?.verdict === 'dear' && check.at < Date.parse(guide?.priceGuideCreatedAt);

// The next page a check of this card needs; null: enough is known, or no page can tell more.
export function nextPage(entry, { guide = null, ...context }, ...known) {
  const page = outdated(watchCheck(entry, context), guide) ? targetFor(entry, null, ...known) : nextTarget(entry, context, ...known);
  // A watch saved on a product page can hold the name of the set in its card name; the reader compares the page's name.
  const name = page && guide?.names?.[entry.printing.metacardId || lookupFor(guide).productFor(entry.printing.productId)?.idMetacard];
  return name ? { ...page, cardName: name } : page;
}
function nextTarget(entry, { readings = [], records, home = DEFAULT_HOME, now = Date.now() }, ...known) {
  const pages = pagesOf(entry, readings, now);
  if (!pages.length) return targetFor(entry, null, ...known);
  const check = watchCheck(entry, { readings, records, home, now });
  if (!check || check.ignored || pages.length >= MAX_PAGES) return null;
  const asked = page => pages.some(({ key }) => key === page?.key);
  if (!check.home && !check.homeKnown) {
    const page = targetFor(entry, [home], ...known);
    if (!asked(page)) return page;
  }
  const page = check.verdict === 'open' ? targetFor(entry, check.open, ...known) : null;
  return asked(page) ? null : page;
}

// The price hit of a watch as the guide or a seller's page shows it (raw), and what is left of it once the card's
// pages were read (hit). For the row and the number on Home alike.
export function checkedHit(entry, { guide = null, alerts = null, readings = [], records = null, home = DEFAULT_HOME, now = Date.now() }) {
  const raw = priceHit(entry, { guide, alerts, now }), read = raw && watchCheck(entry, { readings, records, home, now }), check = outdated(read, guide) ? null : read;
  return { raw, check, hit: check ? priceHit(entry, { guide, alerts, now, check }) : raw };
}

// The offers of one country on Cardmarket, as the check asked for them.
export const countryPage = (entry, country) => targetFor(entry, [country])?.url || '';
