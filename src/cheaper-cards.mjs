// Cheaper cards that do the same job as an expensive one: which ones, what they cost today and what they do worse.
// Pure and without any screen, so that every part of KAIKATA can ask. The choice of cards is a list read card by card
// (cheaper-cards-list.mjs, docs/cheaper-cards.md); a formula alone was right for fewer than half of the cards tried.
import { REPLACEMENTS, NOTHING } from './cheaper-cards-list.mjs';
import { guidePrices, lookupFor } from './price-hit.mjs';
import { cardNameKey } from './upcoming-printings.mjs';

export const CHECKED_FROM_EUR = 10; // the list covers played cards from this price
export const MAX_SHARE = 0.5;       // a replacement costs at most half

const keyOf = name => cardNameKey(String(name ?? '').replace(' / ', ' // '));
// Cardmarket names some two-sided cards by their front only.
const keysOf = name => { const key = keyOf(name); return [...new Set([key, key.split(' / ')[0]])]; };
const listed = new Map([...Object.entries(REPLACEMENTS), ...[...NOTHING].map(name => [name, []])].flatMap(([name, picks]) => keysOf(name).map(key => [key, picks])));

/** The replacements of a card by its name: [[name, what it does worse], …], [] when none comes close, null when it was not checked. */
export const replacementsOf = name => keysOf(name).map(key => listed.get(key)).find(Boolean) ?? null;

const cardsByKey = new WeakMap();
function metacardOf(guide, name) {
  if (!cardsByKey.has(guide)) {
    const all = new Map();
    for (const [id, one] of Object.entries(guide.names || {})) for (const key of keysOf(one)) if (!all.has(key)) all.set(key, id);
    cardsByKey.set(guide, all);
  }
  return keysOf(name).map(key => cardsByKey.get(guide).get(key)).find(Boolean) ?? '';
}

// What a card costs in its cheapest printing, and which one that is. The trend can be old: then the lowest offer counts, if it is higher.
export function priceOf(guide, metacardId) {
  for (const foil of [false, true]) {
    const { trend, low, productId } = guidePrices(guide, { metacardId }, foil);
    if (trend !== null || low !== null) return { price: Math.max(trend ?? 0, low ?? 0), productId };
  }
  return { price: null, productId: '' };
}

/**
 * state: "cards", "none" (nothing comes close), "dear" (the listed ones cost more than half today) or "unchecked".
 * cards: [{ metacardId, name, worse, needs, price, productId }]; when "dear" the ones that are too dear. price: the card itself, its cheapest printing; productId: that printing, for the picture.
 * needs: colors a deck must have for this replacement although the card itself fits without them, such as "G"; else "".
 * Null when there is nothing to say: no price, or a cheap card that is not on the list.
 */
export function cheaperCards(guide, { metacardId, name }) {
  if (!lookupFor(guide)) return null;
  const { price } = priceOf(guide, metacardId), picks = replacementsOf(name);
  if (price === null || (!picks && price < CHECKED_FROM_EUR)) return null;
  if (!picks?.length) return { state: picks ? 'none' : 'unchecked', price, cards: [] };
  const cards = picks.map(([other, worse, needs = '']) => {
    const id = metacardOf(guide, other);
    return { metacardId: id, name: other, worse, needs, ...priceOf(guide, id) };
  }).filter(card => card.price !== null);
  const cheap = cards.filter(card => card.price <= price * MAX_SHARE);
  return cheap.length ? { state: 'cards', price, cards: cheap } : { state: 'dear', price, cards };
}
