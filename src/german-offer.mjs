// The lowest offer from Germany for the card on the Price Guide's screen, from one page of Cardmarket that the
// user asked for. Pure. It is only called the lowest when the page proves it: Cardmarket shows the cheapest
// offers first, so a page of German offers, or a page without any filter, cannot hide a cheaper German one.
import { delivered, targetFor, wantedOffer } from './watch-check.mjs?v=20261227c1';
import { freshReadings } from './card-offers.mjs?v=20261227b1';
import { conditionRank } from './offer-check.mjs?v=20261227b1';
import { roundMoney } from './format.mjs?v=20261227b1';

export const GERMANY = 'Germany';

// entry: { cardName, printing: { productId }, finish, filters: {} }, like a watch. Null without a usable address.
export const germanTarget = (entry, ...known) => targetFor(entry, [GERMANY], ...known);

/**
 * null: not read in the last 24 hours. Otherwise { at, offer, better, proven, why, shown }.
 * offer: the lowest German one in any condition and language; better: the lowest in Near Mint or Mint where that is
 * another one. Both { price, delivery, total, seller, condition, language }. proven: nothing cheaper (or, without
 * an offer, nothing at all) is for sale in Germany. why not: 'filter', 'more' or 'unread'.
 */
export function germanOffer(entry, { readings = [], records = null, now = Date.now() }) {
  const key = germanTarget(entry)?.key;
  const page = key && freshReadings(readings, now).find(reading => reading.key === key);
  if (!page || !records) return null;
  const offers = page.offers.filter(offer => offer.sellerCountry === GERMANY && wantedOffer(entry)(offer)).sort((a, b) => a.price - b.price).flatMap(offer => {
    const delivery = delivered(GERMANY, offer.price, records, { trackedOnly: offer.trackedOnly === true, sales: offer.sellerSales ?? null });
    return delivery === null ? [] : [{ price: offer.price, delivery, total: roundMoney(offer.price + delivery), seller: offer.sellerName, condition: offer.condition, language: offer.language }];
  });
  const [offer = null] = offers, near = offers.find(one => conditionRank(one.condition) >= conditionRank('NM')) || null;
  const why = !page.filterApplied && !page.unfiltered ? 'filter' : page.unread ? 'unread' : !offer && page.more ? 'more' : '';
  return { at: Date.parse(page.capturedAt), offer, better: near !== offer ? near : null, proven: !why, why, shown: page.shown };
}
