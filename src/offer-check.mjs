// What makes a stock offer usable at all, and how conditions compare (pure).

// Only what was really read counts: an unread price is not €0, an unread quantity not one copy.
// €0 as a price that was read is valid. The extension applies the same check when it saves a
// capture (isReadableOffer in extension/cartforge-stock-capture.js; a test keeps both equal).
export function isReadableOffer(offer) {
  return Boolean(offer)
    && /^\d+$/.test(String(offer.idArticle ?? "")) && Number(offer.idArticle) > 0
    && String(offer.cardName ?? "").trim() !== ""
    && offer.stockUnknown !== true && Number.isInteger(offer.available) && offer.available > 0
    && Number.isFinite(offer.price) && offer.price >= 0;
}

// Worst to best. Wants lists, carts and Wizard results carry the code, stock pages the full name.
const CONDITION_RANKS = new Map([["po", "poor"], ["pl", "played"], ["lp", "light played"], ["gd", "good"], ["ex", "excellent"], ["nm", "near mint"], ["mt", "mint"], ["m", "mint"]]
  .flatMap(([code, name], rank) => [[code, Math.min(rank, 6)], [name, Math.min(rank, 6)]]));

// -1 = unknown.
export const conditionRank = (value) => CONDITION_RANKS.get(String(value ?? "").trim().toLowerCase()) ?? -1;

// One offer with the sign is enough: how a seller ships does not depend on the card.
export const shipsTrackedOnly = (capture) => capture?.trackedOnly === true || Boolean(capture?.offers?.some((offer) => offer?.trackedOnly === true));
