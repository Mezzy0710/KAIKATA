// The lowest offers of one card in the languages asked for, from one page of Cardmarket that the user asked for.
// Pure. Cardmarket's price list has no languages: only offers read on the card's page can say what an English or a
// German copy costs. Used by the Price Guide ("Card language") and the Watchlist ("The copies you accept").
import { OUTSIDE_EU, delivered, targetFor, wantedOffer } from './watch-check.mjs?v=20270101c1';
import { proofOf } from './german-offer.mjs?v=20270101c1';
import { freshReadings } from './card-offers.mjs?v=20270101a1';
import { conditionRank } from './offer-check.mjs?v=20270101a1';
import { roundMoney } from './format.mjs?v=20270101a1';

const CHEAPEST = 5; // the lowest offer alone can be a damaged copy; this many show what copies are offered for

/**
 * entry: a watch, or the card on the Price Guide's screen ({ cardName, printing, finish, filters: { language } }).
 * null: not read in the last 24 hours. Otherwise { at, offer, better, sent, range, proven, why, shown }.
 * offer: the lowest price; better: the lowest in Near Mint or Mint where that is another one; sent: the one that
 * costs least with shipping, of those read, where that is another one. Each { price, delivery, total, importTax,
 * country, seller, condition, language }; delivery and total are null where shipping is unknown.
 * range: { count, low, high } of the cheapest few. proven and why: see proofOf.
 */
export function languageOffer(entry, { readings = [], records = null, now = Date.now() }) {
  const key = targetFor(entry, null)?.key;
  const page = key && freshReadings(readings, now).find(reading => reading.key === key);
  if (!page || !records) return null;
  const offers = page.offers.filter(wantedOffer(entry)).sort((a, b) => a.price - b.price).map(offer => {
    const delivery = delivered(offer.sellerCountry, offer.price, records, { trackedOnly: offer.trackedOnly === true, sales: offer.sellerSales ?? null });
    return { price: offer.price, delivery, total: delivery === null ? null : roundMoney(offer.price + delivery), importTax: OUTSIDE_EU.has(offer.sellerCountry),
      country: offer.sellerCountry, seller: offer.sellerName, condition: offer.condition, language: offer.language };
  });
  const [offer = null] = offers, near = offers.find(one => conditionRank(one.condition) >= conditionRank('NM')) || null;
  const sent = offers.filter(one => one.total !== null && !one.importTax).reduce((best, one) => (!best || one.total < best.total ? one : best), null);
  const few = offers.slice(0, CHEAPEST);
  return {
    at: Date.parse(page.capturedAt), offer, better: near !== offer ? near : null, sent: sent !== offer ? sent : null,
    range: few.length > 2 ? { count: few.length, low: few[0].price, high: few.at(-1).price } : null, ...proofOf(page, offer), shown: page.shown
  };
}
