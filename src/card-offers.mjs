// Offers read on the pages of single cards (extension/cartforge-card-sync.js), as extra sellers of a plan. Pure.
// A card's page shows the cheapest copies of all sellers. It proves that these exist, and nothing else: an
// article that is missing there is not sold, and a seller found there may have more cards of the list.
import { normalizeSellerName } from './candidates.mjs?v=20261228b1';
import { calculateShippingCost, calculateTrusteeFee } from './shipping.mjs?v=20261228b1';
import { roundMoney } from './format.mjs?v=20261228b1';

export const CARD_PAGES_KEY = 'kaikataCardPagesV1';
const FRESH_MS = 24 * 60 * 60 * 1000;
const nameKey = normalizeSellerName;
const timeOf = value => Date.parse(value || '') || 0;

export function freshReadings(stored, now = Date.now()) {
  return Object.values(stored && typeof stored === 'object' ? stored : {})
    .filter(reading => reading && Array.isArray(reading.offers) && now - timeOf(reading.capturedAt) >= 0 && now - timeOf(reading.capturedAt) <= FRESH_MS);
}

// Shipping to Germany and trustee fee for a parcel of a seller nobody has seen yet; null: no way to send it.
export function deliveryCost({ country, copies, value, records, sales = null }) {
  const shipping = calculateShippingCost({ shippingRecords: records, country, cardCount: copies, orderValue: value });
  if (!shipping.ok) return null;
  const { fee } = calculateTrusteeFee({ articleValue: value, shippingMethod: shipping.method, tracked: shipping.tracked, isRegistered: shipping.isRegistered, sellerLifetimeSales: sales });
  return roundMoney(shipping.cost + fee);
}

// captures: what the plan uses besides (one entry per seller, candidates.mjs). readings: freshReadings().
// imported: the sellers of the cart or Wizard result. Returns the captures with the offers of the card
// pages: one entry per seller, and of two readings of one article the newer price.
export function withCardOffers(captures, readings, { wantsListId = '', imported = [] } = {}) {
  if (!readings.length) return captures;
  const bySeller = new Map(captures.map(capture => [nameKey(capture.sellerName), capture]));
  const inOrder = new Map(imported.flatMap(seller => (seller.items || []).map(item => [`${nameKey(seller.sellerName)}|${item.articleId}`, Number(item.quantity) || 1])));
  for (const reading of [...readings].sort((a, b) => timeOf(a.capturedAt) - timeOf(b.capturedAt))) for (const found of reading.offers) {
    if (found.unavailable === true) continue;
    const key = nameKey(found.sellerName), known = bySeller.get(key), id = String(found.idArticle);
    if (!key || gone(known, id, reading)) continue;
    const least = inOrder.get(`${key}|${id}`) || 0; // copies in the user's cart are missing from every page
    const offer = { ...found, available: Math.max(found.available, least), wantsListId, capturedAt: reading.capturedAt };
    if (!known) {
      bySeller.set(key, {
        sellerName: found.sellerName, sellerCountry: found.sellerCountry, capturedAt: reading.capturedAt, wantsListId, offers: [offer],
        cardPage: about(found)
      });
      continue;
    }
    const at = known.offers.findIndex(one => String(one.idArticle) === id), before = known.offers[at];
    if (before && timeOf(before.capturedAt || known.capturedAt) > timeOf(reading.capturedAt)) continue;
    const offers = [...known.offers];
    if (before) offers[at] = { ...before, price: offer.price, available: before.atLeast ? Math.max(before.available, offer.available) : offer.available, capturedAt: offer.capturedAt, ...(offer.trackedOnly ? { trackedOnly: true } : {}) };
    else offers.push(offer);
    // A stock page does not always say where the seller is, and never how often they sold.
    bySeller.set(key, { ...known, sellerCountry: known.sellerCountry || found.sellerCountry, ...(known.cardPage ? {} : { cardPage: about(found), stockRead: true }), offers });
  }
  return [...bySeller.values()];
}

const about = found => ({ sales: found.sellerSales ?? null, items: found.sellerItems ?? null, type: found.sellerType || '' });
// Known to be gone: sold by an earlier reading, or missing on a newer complete stock page of the seller.
const gone = (known, id, reading) => Boolean(known) && (known.soldOut?.includes(id)
  || (known.complete === true && known.filtered === false && timeOf(known.capturedAt) > timeOf(reading.capturedAt) && !known.offers.some(one => String(one.idArticle) === id)));

// A page names up to 50 sellers. One that is only there for a single card of the order can never be better than
// another such seller of the same country with a cheaper copy: both would send one parcel for the same price.
// Only the cheapest of them stay, which keeps the calculation fast. demandsOf: article → [{ demand, wanted }].
export function withoutDominated(captures, demandsOf) {
  const single = new Map(), drop = new Set();
  for (const capture of captures) {
    if (!capture.cardPage || capture.stockRead) continue;
    const served = capture.offers.map(offer => ({ offer, demands: demandsOf(offer) })).filter(({ demands }) => demands.length);
    const demands = new Set(served.flatMap(entry => entry.demands.map(({ demand }) => demand)));
    if (!demands.size) drop.add(capture);
    if (demands.size !== 1) continue;
    const [{ demand, wanted }] = served[0].demands, offers = served.map(({ offer }) => offer);
    const group = [demand, capture.sellerCountry, capture.offers.some(offer => offer.trackedOnly), capture.cardPage.sales !== null && capture.cardPage.sales < 5].join('|');
    if (!single.has(group)) single.set(group, []);
    single.get(group).push({ capture, wanted, price: Math.min(...offers.map(offer => offer.price)), whole: Math.min(Infinity, ...offers.filter(offer => offer.available >= wanted).map(offer => offer.price)) });
  }
  for (const list of single.values()) {
    const keep = new Set([...[...list].sort((a, b) => a.price - b.price).slice(0, list[0].wanted), ...[...list].filter(one => one.whole < Infinity).sort((a, b) => a.whole - b.whole).slice(0, 1)]);
    for (const one of list) if (!keep.has(one)) drop.add(one.capture);
  }
  return drop.size ? captures.filter(capture => !drop.has(capture)) : captures;
}
