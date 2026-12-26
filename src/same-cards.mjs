// What the cart, or a Wizard result, costs for only the copies the plan still wants. Pure but for the shipping
// table in optimizeCart (cart-optimizer.mjs).
//
// A saving compares the same cards on both sides. Copies the user no longer wants (quantity lowered, or a row that
// left them out) leave both the plan and the price it is compared with, together with the parcels only they needed.
// Where the cart holds a wanted card at several sellers, the copies that make it cheapest stay, so a saving is
// never too high.
import { optimizeCart } from "./cart-optimizer.mjs?v=20261226a1";
import { buildOfferGroups, normalizeOfferKey } from "./offer-groups.mjs?v=20261226a1";
import { estimateSellerCost } from "./seller-cost.mjs?v=20261226a1";
import { offerSubtotal, roundMoney } from "./format.mjs?v=20261226a1";

const idOf = ({ sellerIndex, itemIndex }) => `${sellerIndex}:${itemIndex}`;
const copies = (offers) => offers.reduce((sum, offer) => sum + offer.quantity, 0);
const copiesOf = (sellers) => sellers.reduce((sum, seller) => sum + seller.items.reduce((all, item) => all + (Number(item.quantity) || 0), 0), 0);

// needs: [{ offers, quantity }], the offers of `sellers` that may stay for each need.
function pick(sellers, needs) {
  const groups = needs.map(({ offers }, index) => ({ cardName: `kept-${index}`, offers }));
  const wanted = Object.fromEntries(needs.map(({ offers, quantity }, index) => [`kept-${index}`, Math.min(quantity, copies(offers))]));
  const kept = new Map();
  for (const one of optimizeCart(sellers, groups, { wanted }).allocations) kept.set(idOf(one), (kept.get(idOf(one)) || 0) + one.quantity);
  return kept;
}

// The copies of the cart or imported result that the plan still wants: { kept: "seller:item" → copies, needs, left }.
// left: how many copies are no longer wanted. Null when every copy still is.
// demands: the groups of the review; a want that replaces a printing or a worse copy of the cart keeps that copy here.
export function wantedCopies(sellers, demands, desired) {
  const every = buildOfferGroups(sellers).flatMap((group) => group.offers);
  const owned = new Set(demands.flatMap((demand) => demand.offers.filter((offer) => offer.source !== "candidate").map(idOf)));
  const needs = [];
  for (const demand of demands) {
    const quantity = desired[demand.cardName] ?? 1;
    if (demand.newCard || !(quantity > 0)) continue;
    const mine = new Set(demand.offers.filter((offer) => offer.source !== "candidate").map(idOf));
    const own = every.filter((offer) => mine.has(idOf(offer))), rest = quantity - copies(own);
    if (own.length) needs.push({ offers: own, quantity });
    const key = demand.cardKey || normalizeOfferKey(demand.cardName);
    const others = rest > 0 ? every.filter((offer) => !owned.has(idOf(offer)) && normalizeOfferKey(offer.cardName) === key) : [];
    if (others.length) needs.push({ offers: others, quantity: rest });
  }
  const kept = pick(sellers, needs), left = copiesOf(sellers) - [...kept.values()].reduce((sum, quantity) => sum + quantity, 0);
  return left > 0 ? { kept, left } : null;
}

// The same wishes in another Wizard result: the same printing first, then any copy of the card. wished: the cards
// that stay, [{ cardName, productId, quantity }]. available: "seller:item" → copies still for sale. Null: it lacks some.
export function copiesFor(sellers, wished, available) {
  const every = buildOfferGroups(sellers).flatMap((group) => group.offers)
    .map((offer) => ({ ...offer, quantity: Math.min(offer.quantity, available.get(idOf(offer)) ?? offer.quantity) })).filter((offer) => offer.quantity > 0);
  const total = wished.reduce((sum, wish) => sum + wish.quantity, 0), needs = [], byCard = new Map();
  for (const { cardName, productId, quantity } of wished) {
    const offers = every.filter((offer) => productId && String(offer.productId) === String(productId)), same = Math.min(quantity, copies(offers));
    if (same) needs.push({ offers, quantity: same });
    if (same < quantity) byCard.set(normalizeOfferKey(cardName), (byCard.get(normalizeOfferKey(cardName)) || 0) + quantity - same);
  }
  const exact = new Set(needs.flatMap(({ offers }) => offers.map(idOf)));
  for (const [key, quantity] of byCard) needs.push({ offers: every.filter((offer) => !exact.has(idOf(offer)) && normalizeOfferKey(offer.cardName) === key), quantity });
  const kept = pick(sellers, needs.filter(({ offers }) => offers.length));
  return [...kept.values()].reduce((sum, quantity) => sum + quantity, 0) === total ? kept : null;
}

// How much less these sellers cost with only the kept copies. A parcel without any falls away with all it costs. One that
// gets smaller costs what KAIKATA's rules say, as in a plan: what the seller charges for the whole parcel ("free over
// 100 €", a tracked method) need not hold for the rest of it.
// priceOf(sellerIndex, itemIndex): today's price, undefined when it did not change. recordsOf(sellerIndex): shipping rows.
export function costOfOthers(sellers, kept, { priceOf = () => undefined, recordsOf }) {
  return roundMoney(sellers.reduce((sum, seller, sellerIndex) => {
    const read = seller.items.map((item, itemIndex) => ({ ...item, itemIndex, requiredQuantity: Number(item.quantity) || 0, unitPrice: item.price }));
    const today = read.map((offer) => {
      const price = priceOf(sellerIndex, offer.itemIndex);
      return price === undefined ? offer : { ...offer, unitPrice: price, cartUnitPrice: offer.unitPrice };
    });
    const rest = today.map((offer) => ({ ...offer, requiredQuantity: kept.get(idOf({ sellerIndex, ...offer })) || 0 })).filter((offer) => offer.requiredQuantity > 0);
    const copiesIn = (offers) => offers.reduce((total, offer) => total + offer.requiredQuantity, 0);
    if (copiesIn(rest) === copiesIn(today)) return sum;
    const cost = (offers) => offerSubtotal(offers) + estimateSellerCost(seller, sellerIndex, offers, recordsOf(sellerIndex)).totalCost;
    // As currentTotalToday (seller-cost.mjs) has it: the seller's real total, moved by what new prices change.
    const whole = Number(seller.total) + (today.some((offer) => offer.cartUnitPrice !== undefined) ? cost(today) - cost(read) : 0);
    return sum + whole - (rest.length ? cost(rest) : 0);
  }, 0));
}
