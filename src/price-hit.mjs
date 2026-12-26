// What a price hit is, in one place: the lowest offer known now is at or below the price of the watch.
// The notification, the number on Home and the Watchlist row all ask here. Pure, and loaded by the
// extension's worker too.
import { createPriceGuideLookup } from "./price-guide.mjs";
import { isPlayableVersion } from "./edition-names.mjs";
import { MAX_LOW_TO_TREND } from "./insights.mjs";

// A guide day counts until the next one can be there: Cardmarket makes the file at about 02:45
// Berlin, the public price files hold it from about 12:40, so in the morning the newest day is
// up to 34 hours old. With 24 hours a panel opened only in the morning never raised an alert.
export const GUIDE_MAX_AGE_MS = 36 * 3600000;
export const OFFER_MAX_AGE_MS = 24 * 3600000;

const lookups = new WeakMap();
export function lookupFor(guide) {
  if (!guide) return null;
  if (!lookups.has(guide)) lookups.set(guide, createPriceGuideLookup(guide));
  return lookups.get(guide);
}

// Every version of a card that counts as the card: no gold-bordered, collector or oversized one.
export function playable(guide, metacardId) {
  return (lookupFor(guide)?.printingsOf(metacardId) || []).filter(isPlayableVersion);
}

// Lowest and trend price in euros from the daily guide. Both are of one printing: the given one, or
// of all printings the one with the lowest offer (productId says which). An offer above twice its
// trend means the trend is stale: such a printing is only taken when no other has an offer.
// The Watchlist row, the price view and the price alerts all choose through this.
export function guidePrices(guide, { productId, metacardId, excluded = [] } = {}, foil = false) {
  const lookup = lookupFor(guide);
  const ids = productId ? [productId] : metacardId && lookup ? playable(guide, metacardId).map(product => product.idProduct).filter(id => !excluded.includes(String(id))) : [];
  const rows = lookup ? ids.map(idProduct => ({ idProduct, low: lookup.lowFor({ idProduct, foil }), trend: lookup.trendFor({ idProduct, foil }) })) : [];
  const plausible = rows.filter(row => row.low === null || row.trend === null || row.low <= MAX_LOW_TO_TREND * row.trend);
  const cheapest = (list, key) => list.filter(row => row[key] !== null).sort((a, b) => a[key] - b[key])[0];
  const best = cheapest(plausible, "low") || cheapest(rows, "low") || cheapest(rows, "trend");
  return { low: best?.low ?? null, trend: best?.trend ?? null, productId: best ? String(best.idProduct) : productId || "" };
}

// A delivered total for several copies cannot be compared with the price of one card.
const comparable = entry => !entry.paused && entry.targetBasis === "unit";

// The lowest offer of the daily guide for this watch, or null when there is none or the guide is too
// old. The guide knows neither condition nor language.
export function guideOffer(entry, guide, now) {
  const observedAt = Date.parse(guide?.priceGuideCreatedAt);
  if (!comparable(entry) || !Number.isFinite(observedAt) || observedAt > now || now - observedAt >= GUIDE_MAX_AGE_MS) return null;
  const { low } = guidePrices(guide, entry.printing, entry.finish === "foil");
  const unitCents = Math.round((low || 0) * 100);
  return unitCents > 0 ? { unitCents, observedAt } : null;
}

// The cheapest offer read on a seller's page in the last 24 hours that meets the watch, or null.
function seenOffer(entry, alerts, now, after) {
  const prices = Object.entries(alerts?.crossings || {}).flatMap(([key, item]) => {
    if (item.ruleId !== entry.id || !item.below || item.observedAt > now || item.observedAt <= after || now - item.observedAt >= OFFER_MAX_AGE_MS) return [];
    let kind;
    try { [, kind] = JSON.parse(key); } catch { return []; }
    // The price of the watch may have been changed after this offer was compared.
    return kind === "offer" && item.unitCents <= entry.targetCents ? [item] : [];
  });
  return prices.sort((a, b) => a.unitCents - b.unitCents)[0] || null;
}

/**
 * The price hit of a watch, or null. `seen`: an offer in the wanted condition and language was read on a
 * seller's page; otherwise the lowest offer of the daily guide is low enough.
 * check: what the card's own pages showed (watch-check.mjs). "dear": no copy is worth it with its delivery,
 * which ends the hit, unless a seller's page read later has one at the price.
 */
export function priceHit(entry, { guide = null, alerts = null, now = Date.now(), check = null } = {}) {
  if (!comparable(entry)) return null;
  const dearSince = check?.verdict === "dear" ? check.at : -1;
  const seen = seenOffer(entry, alerts, now, dearSince);
  if (seen) return { unitCents: seen.unitCents, seen: true };
  if (dearSince >= 0) return null;
  const offer = guideOffer(entry, guide, now);
  return offer && offer.unitCents <= entry.targetCents ? { unitCents: offer.unitCents, seen: false } : null;
}
