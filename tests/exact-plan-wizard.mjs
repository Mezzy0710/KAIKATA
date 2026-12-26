// The exact calculation with Shopping Wizard results: parcels at the price the Wizard showed, several results
// read at different times, new prices, seller stock. Every answer is compared with every possible plan.
// ORDER_RUNS=1000 ORDER_SEED=2 for a longer run.
import assert from "node:assert/strict";
import { planChoicesInput, runPlanOptimization } from "../src/candidates-flow.mjs?v=20261226a1";
import { planProblem } from "../src/cart-optimizer.mjs?v=20261226a1";
import { exactRows } from "../src/exact-plan.mjs?v=20261226a1";
import { host } from "../src/host.mjs?v=20261226a1";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261226a1";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261226a1";
import { LIST, round, start, state } from "./helpers/december.mjs";
import { everyPlan, highs, lowestOf, random } from "./helpers/exact.mjs";

host.surface = "panel";
console.info = () => {};
const RUNS = Number(process.env.ORDER_RUNS) || 120;
const next = random(Number(process.env.ORDER_SEED) || 7), whole = (limit) => Math.floor(next() * limit), pick = (list) => list[whole(list.length)];
const now = Date.now(), at = (minutes) => new Date(now - minutes * 60000).toISOString();
const sum = (values) => values.reduce((total, value) => total + value, 0);

// What a Wizard run chooses, in a random mood between cheap cards and few sellers.
function wizard(cards, market, minutes) {
  const love = new Map(market.map((seller) => [seller, next() * pick([0, 1, 5])])), rows = [];
  for (const card of cards) {
    let left = card.want;
    const offers = market.flatMap((seller) => seller.offers.filter((offer) => offer.card === card && offer.quantity).map((offer) => ({ seller, offer })));
    for (const { seller, offer } of offers.sort((a, b) => a.offer.price - love.get(a.seller) - b.offer.price + love.get(b.seller))) {
      const quantity = Math.min(left, offer.quantity);
      if (quantity) rows.push({ seller, offer, quantity });
      left -= quantity;
    }
    if (left) return null;
  }
  const sellers = [...new Set(rows.map(({ seller }) => seller))].map((seller) => {
    const own = rows.filter((row) => row.seller === seller), articleValue = round(sum(own.map(({ offer, quantity }) => offer.price * quantity)));
    const shipping = round((1.25 + 0.4 * sum(own.map(({ quantity }) => quantity)) + (articleValue >= 25 ? 2.5 : 0)) * seller.level * (0.9 + next() * 0.2));
    return { sellerName: seller.name, country: seller.country, articleValue, shipping, total: round(articleValue + shipping), warnings: [], articles: own.map(({ offer, quantity }) => ({
      idArticle: offer.id, idProduct: offer.card.id, cardName: offer.card.name, expansion: "", idExpansion: 1, condition: "NM", conditionName: "Near Mint", language: "English", quantity, unitPrice: offer.price, foil: false, extras: [], warnings: [] })) };
  });
  return { schemaVersion: 1, kind: "wizard", capturedAt: at(minutes), sourceUrl: `https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard/Results/${minutes}`, data: { warnings: [], sellers } };
}
const stockOf = (seller, minutes) => ({ sellerName: seller.name, sellerCountry: seller.country, wantsListId: LIST, capturedAt: at(minutes), complete: true, filtered: false, cartEmpty: true,
  offers: seller.offers.filter((offer) => offer.quantity).map((offer) => ({ idArticle: offer.id, productId: String(offer.card.id), sellerName: seller.name, cardName: offer.card.name, expansion: "", condition: "Near Mint", language: "English",
    foil: false, extras: [], signed: false, altered: false, price: offer.price, available: offer.quantity, wantsListId: LIST })) });

const stats = { orders: 0, proven: 0, several: 0, repriced: 0, behind: 0 };
while (stats.orders < RUNS) {
  const cards = Array.from({ length: 2 + whole(4) }, (_, index) => ({ name: `Card ${index}`, id: 1000 + index, price: 0.3 + next() * next() * 30, want: 1 + whole(3) }));
  let id = 0;
  const market = Array.from({ length: 3 + whole(4) }, (_, index) => ({ name: `S${index}`, country: pick(["Germany", "Germany", "France", "Spain"]), level: pick([1, 1, 1.6, 4]),
    offers: cards.flatMap((card) => (next() < 0.7 ? [{ card, id: String(++id), price: round(card.price * (0.6 + next())), quantity: 1 + whole(3) }] : [])) }));
  const results = [], stocks = [];
  for (let step = 0; step < 4; step += 1) {
    if (step === 0 || next() < 0.5) results.unshift(wizard(cards, market, 100 - step * 10));
    else { const seller = pick(market); stocks.push(stockOf(seller, 100 - step * 10)); }
    if (results.includes(null)) break;
    for (const seller of market) for (const offer of seller.offers) if (next() < 0.1) offer.price = round(offer.price * (0.5 + next()));
  }
  if (results.includes(null)) continue;
  start(parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload(results[0])), state.shippingData).parsed);
  Object.assign(state, { wizardResults: results, candidateSellers: [...new Map(stocks.map((stock) => [stock.sellerName, stock])).values()],
    wantsLists: { [LIST]: { capture: { data: { wants: cards.map((card) => ({ cardName: card.name, quantity: card.want, productPath: "any", idProduct: null, languages: ["English"], minCondition: "EX", foil: "any", signed: "any", altered: "any", warnings: [] })) } } } } });
  const plan = runPlanOptimization(), input = planChoicesInput();
  if (plan.totalIncomplete) continue;
  const lowest = everyPlan(planProblem(input.sellers, input.every, { wanted: input.context.desiredQuantityByCard }), input.sellers);
  if (!lowest) continue;
  stats.orders += 1;
  stats.several += results.length > 1;
  stats.repriced += input.every.some((group) => group.offers.some((offer) => offer.cartUnitPrice !== undefined));
  for (const { result, proven, atMost } of exactRows({ highs, input, job: { start: input.plan.allocations } })) {
    const cheapest = lowestOf(lowest, atMost), total = result?.selectedTotal ?? Infinity, label = `order ${stats.orders}, at most ${atMost}`;
    assert.ok(total >= cheapest - 0.005, `${label}: ${total} is below the cheapest plan ${cheapest}, so its price is wrong`);
    // The promise of this module: "proven" is never said about a plan that is not the cheapest.
    if (proven) assert.ok(total === cheapest || Math.abs(total - cheapest) < 0.005, `${label}: called proven at ${total}, but ${cheapest} is possible`);
    if (atMost === null) { stats.proven += proven; stats.behind += total > cheapest + 0.005; }
  }
}
// Readings that contradict each other may cost the proof, but only now and then.
assert.ok(stats.proven >= RUNS * 0.95 && stats.several > RUNS / 2 && stats.repriced > RUNS / 20, JSON.stringify(stats));
console.log(`✓ exact-plan-wizard: ${RUNS} random orders (${stats.several} with several Wizard results, ${stats.repriced} with new prices), ${stats.proven} proven, none wrongly, ${stats.behind} not the cheapest and not called so`);
