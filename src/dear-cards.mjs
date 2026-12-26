// Which cards of a plan are worth a look at their own page on Cardmarket, and which of the sellers found there
// are worth a look at their stock. Pure; facts and estimates only, never a promise to save.
//
// What a card costs in the plan: its price plus what its parcel would no longer cost without it. Compared
// with the usual price plus the cheapest delivery of a new parcel. So a cheap card with a dear parcel counts
// like a dear card. A dear parcel shared by a few cards is looked at as a whole, because without only one of
// them it would cost the same.
import { estimateSellerCost } from './seller-cost.mjs?v=20261230a1';
import { deliveryCost } from './card-offers.mjs?v=20261230a1';
import { cardPageTarget, COUNTRIES } from './card-page-address.mjs?v=20261230a1';
import { normalizeSellerName } from './candidates.mjs?v=20261230a1';
import { roundMoney } from './format.mjs?v=20261230a1';
import { lookupFor } from './price-hit.mjs';
import { isPlayableVersion } from './edition-names.mjs';

export const MIN_GAIN = 2; // € below this a page is not worth reading
export const MAX_SHARED = 5; // cards of one parcel that are looked at together
const COUNTRY_MARGIN = { share: 0.15, min: 1, max: 5 }; // how much dearer a country's delivery may be
const sum = values => values.reduce((total, value) => total + value, 0);
const listing = offer => `${offer.sellerIndex}:${offer.itemIndex}`;

// The countries to look in: those that send this much for little more than the cheapest one.
export function cheapCountries({ copies, value, records }) {
  const costs = COUNTRIES.map(country => ({ country, cost: deliveryCost({ country, copies, value, records }) })).filter(({ cost }) => cost !== null).sort((a, b) => a.cost - b.cost);
  if (!costs.length) return { cheapest: null, countries: [] };
  const margin = Math.min(COUNTRY_MARGIN.max, Math.max(COUNTRY_MARGIN.min, value * COUNTRY_MARGIN.share));
  return { cheapest: costs[0].cost, countries: costs.filter(({ cost }) => cost <= costs[0].cost + margin).map(({ country }) => country) };
}

// What a card's page has to show, from the applied wants row, else the copies the Wizard chose. Null: the rules are not known.
export function pageRule(group, cardName) {
  const want = group?.selectedWant;
  if (want) {
    if (!['any', 'product'].includes(want.productPath) || (want.productPath === 'product' && !want.idProduct)) return null;
    return { cardName, version: want.productPath === 'product' ? String(want.idProduct) : '', pagePath: want.pagePath || '', languages: want.languageAny === true ? [] : want.languages || [], minCondition: want.minCondition || '' };
  }
  const chosen = group?.wizardSelection ? (group.offers || []).filter(offer => offer.source !== 'candidate') : [], ids = group?.printingRule?.productIds || [];
  if (!chosen.length || ids.length !== 1) return null;
  const languages = [...new Set(chosen.map(offer => offer.language).filter(Boolean))];
  return { cardName, version: String(ids[0]), pagePath: '', languages, minCondition: chosen.length === 1 ? chosen[0].conditionCode || chosen[0].condition || '' : '' };
}

// (group, row) → what the cheapest version the user accepts usually costs, by Cardmarket's price guide; null: not known.
// One price per version for all conditions and languages, and a trend is not an offer: only a reason to look.
export function usualPriceFrom(guide) {
  const prices = guide ? lookupFor(guide) : null;
  return (group, { current }) => {
    const own = prices && current[0].offer.productId ? prices.productFor(current[0].offer.productId) : null;
    if (!own) return null;
    const want = group.selectedWant, any = want?.productPath === 'any' && own.idMetacard != null;
    const finishes = { yes: [true], no: [false], any: [false, true] }[want?.foil] || [current[0].offer.foil === true];
    const costs = (any ? prices.printingsOf(own.idMetacard).filter(isPlayableVersion) : [own]).flatMap(({ idProduct }) => finishes.map(foil => {
      const low = prices.lowFor({ idProduct, foil }), trend = prices.trendFor({ idProduct, foil });
      return low === null || trend === null ? Infinity : Math.max(low, trend);
    }));
    const least = Math.min(...costs);
    return Number.isFinite(least) ? least : null;
  };
}

// rows: cards() of the plan choices. result: the plan. sellers, sellerRecords: what it was made with (planCosts() in
// candidates-flow.mjs). records: the shipping table. usualPrice(group, current) → € per copy or null.
// Returns the cards, best chance per page first: { demandIndex, cardName, productId, set, copies, price, usual, inPlan, gain, shared, target }.
export function dearCards({ rows, groups, result, sellers, sellerRecords, records, usualPrice = () => null, known = [] }) {
  const costOf = new Map(result.sellerCosts.map(cost => [cost.sellerIndex, cost.totalCost]));
  const bought = new Map();
  for (const offer of result.selectedOffers) bought.set(offer.sellerIndex, [...(bought.get(offer.sellerIndex) || []), offer]);
  // What the plan's parcels cost less without this card.
  const parcelShare = ({ current }) => sum([...new Set(current.map(({ offer }) => offer.sellerIndex))].map(sellerIndex => {
    const taken = new Map(current.filter(({ offer }) => offer.sellerIndex === sellerIndex).map(({ offer, quantity }) => [offer.articleId || listing(offer), quantity]));
    const left = bought.get(sellerIndex).flatMap(offer => {
      const key = [offer.articleId, listing(offer)].find(one => taken.has(one)), without = Math.min(Number(offer.requiredQuantity), taken.get(key) || 0);
      if (without) taken.set(key, taken.get(key) - without);
      return Number(offer.requiredQuantity) > without ? [{ ...offer, requiredQuantity: Number(offer.requiredQuantity) - without }] : [];
    });
    const now = costOf.get(sellerIndex);
    return Number.isFinite(now) ? Math.max(0, now - (left.length ? estimateSellerCost(sellers[sellerIndex], sellerIndex, left, sellerRecords).totalCost : 0)) : NaN;
  }));

  const cards = rows.flatMap(row => {
    const group = groups[row.demandIndex], rule = pageRule(group, row.cardName), price = sum(row.current.map(({ offer, quantity }) => offer.unitPrice * quantity));
    const share = parcelShare(row);
    if (!rule || !Number.isFinite(share) || !Number.isFinite(price)) return [];
    const usualEach = usualPrice(group, row), usual = usualEach === null ? price : Math.min(price, usualEach * row.wanted);
    const { cheapest, countries } = cheapCountries({ copies: row.wanted, value: usual, records });
    const target = cheapest === null ? null : cardPageTarget(rule, countries, ...known);
    if (!target) return [];
    const inPlan = roundMoney(price + share), sellersOfCard = [...new Set(row.current.map(({ offer }) => offer.sellerIndex))];
    return [{ demandIndex: row.demandIndex, cardName: row.cardName, productId: String(row.current[0].offer.productId || ''), set: row.current[0].offer.setName || '', copies: row.wanted, price: roundMoney(price), usual: usualEach === null ? null : roundMoney(usual), expected: usual,
      delivery: cheapest, inPlan, gain: roundMoney(inPlan - usual - cheapest), shared: null, target, sellerIndex: sellersOfCard.length === 1 ? sellersOfCard[0] : null }];
  });

  // Parcels of a few cards, as if one new seller had all of them.
  for (const sellerIndex of bought.keys()) {
    const together = cards.filter(card => card.sellerIndex === sellerIndex), parcel = costOf.get(sellerIndex);
    const copies = sum(bought.get(sellerIndex).map(offer => Number(offer.requiredQuantity)));
    if (together.length < 2 || together.length > MAX_SHARED || sum(together.map(card => card.copies)) !== copies || !Number.isFinite(parcel)) continue;
    const expected = sum(together.map(card => card.expected)), { cheapest } = cheapCountries({ copies, value: expected, records });
    if (cheapest === null) continue;
    const gain = roundMoney((sum(together.map(card => card.price)) + parcel - expected - cheapest) / together.length);
    for (const card of together) if (gain * together.length >= MIN_GAIN && gain > card.gain) Object.assign(card, { gain, shared: { cards: together.length, parcel: roundMoney(parcel) } });
  }
  return cards.filter(card => card.gain * (card.shared?.cards || 1) >= MIN_GAIN).sort((a, b) => b.gain - a.gain);
}

// A seller with a large stock is more likely to have other cards of the list: worth up to 3 € (100,000 cards).
const range = ({ items }) => Math.min(3, Math.max(0, Math.log10((items || 1) / 100)));
const MAX_FOR_ONE_CARD = 3; // sellers whose only known card of the list is the same one

// Sellers from the card pages whose whole stock for the list is worth reading, because one parcel pays off with
// several cards: those that already save, or miss it by little. offersOf(reading) → [{ demandIndex, offer }] that the rules allow.
// cards: dearCards() before the pages were read. known: names whose stock is read or belongs to the order.
export function sellersWorthReading({ found, cards, records, known = new Set(), limit = 10, missBy = 3 }) {
  const byDemand = new Map(cards.map(card => [card.demandIndex, card])), sellers = new Map();
  for (const { demandIndex, offer } of found) {
    const card = byDemand.get(demandIndex), key = normalizeSellerName(offer.sellerName);
    if (!card || known.has(key) || offer.available < card.copies) continue;
    if (!sellers.has(key)) sellers.set(key, { sellerName: offer.sellerName, country: offer.sellerCountry, sales: offer.sellerSales ?? null, items: offer.sellerItems ?? null, prices: new Map() });
    const { prices } = sellers.get(key);
    prices.set(demandIndex, Math.min(prices.get(demandIndex) ?? Infinity, offer.price * card.copies));
  }
  const perCard = new Map();
  return [...sellers.values()].flatMap(({ prices, ...seller }) => {
    // Only the cards that are cheaper there than in the plan would move.
    const paid = card => (card.shared ? card.price + card.shared.parcel / card.shared.cards : card.inPlan);
    const moving = [...prices].filter(([demandIndex, price]) => price < paid(byDemand.get(demandIndex)));
    const value = sum(moving.map(([, price]) => price)), copies = sum(moving.map(([demandIndex]) => byDemand.get(demandIndex).copies));
    const delivery = moving.length ? deliveryCost({ country: seller.country, copies, value, records, sales: seller.sales }) : null;
    if (delivery === null) return [];
    const gain = roundMoney(sum(moving.map(([demandIndex]) => paid(byDemand.get(demandIndex)))) - value - delivery);
    // Next to nothing for sale: nothing else of the list to hope for.
    return gain <= -missBy || (seller.items !== null && seller.items < 20) ? [] : [{ ...seller, gain, cards: moving.length, only: moving.length === 1 ? moving[0][0] : null }];
  }).sort((a, b) => b.gain + range(b) - a.gain - range(a)).filter(({ only }) => {
    if (only !== null) perCard.set(only, (perCard.get(only) || 0) + 1);
    return only === null || perCard.get(only) <= MAX_FOR_ONE_CARD;
  }).slice(0, limit).map(({ only, ...seller }) => seller);
}
