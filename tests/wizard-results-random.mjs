// Random small orders with several Wizard results and stock pages, read at different times: listings sell
// out, prices and shipping change, and a parcel's shipping is not what the table says.
//   1. Every wanted copy is planned once, from listings that the newest reading still shows, at its price.
//   2. More offers never cost more: the plan is not dearer than the plan from any part of the readings
//      (at the same prices and charges), nor than any single result that can still be ordered.
//   3. The saving compares with the cheapest single result that can still be ordered, or is not given.
// ORDER_RUNS=2000 for a longer run, ORDER_SEED for another one.
import assert from "node:assert/strict";
import { LIST, round, start, state, optimizeCart } from "./helpers/december.mjs";
import { offerContext, runPlanOptimization } from "../src/candidates-flow.mjs?v=20261225z7";
import { host } from "../src/host.mjs?v=20261225z7";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261225z7";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261225z7";
import { rememberResult } from "../src/page-captures.mjs?v=20261225z7";
import { withEstimatedTrustee } from "../src/seller-cost.mjs?v=20261225z7";
import { baseResult } from "../src/wizard-results.mjs?v=20261225z7";

host.surface = "panel"; // totals with estimated trustee fees
console.info = () => {};
const RUNS = Number(process.env.ORDER_RUNS) || 30;
const now = Date.now();
const at = (minutes) => new Date(now - minutes * 60000).toISOString();
let seed = Number(process.env.ORDER_SEED) || 115;
const next = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const whole = (limit) => Math.floor(next() * limit);
const pick = (values) => values[whole(values.length)];
const sum = (values) => values.reduce((total, value) => total + value, 0);

const newMarket = (cards) => {
  let id = 0;
  return Array.from({ length: 4 + whole(5) }, (_, index) => ({
    name: `S${index}`, country: pick(["Germany", "Germany", "France", "Spain"]), level: pick([1, 1, 1.6, 4]),
    offers: cards.flatMap((card) => Array.from({ length: next() < 0.65 ? 1 + whole(3) : 0 }, () => ({ card, id: String(++id), price: round(card.price * (0.6 + next())), quantity: 1 + whole(3), from: 0 })))
  }));
};
// Between two readings: some listings sell out or come back, some prices move, some sellers change shipping.
function change(market) {
  for (const seller of market) {
    if (next() < 0.15) seller.level = pick([1, 1.6, 4]);
    for (const offer of seller.offers) {
      if (next() < 0.1) offer.quantity = whole(4);
      if (next() < 0.12) offer.price = round(offer.price * (0.5 + next()));
    }
  }
}
// What the Wizard would choose: the listings in a random mood between cheap cards and few sellers.
function wizard(cards, market, minutes) {
  const love = new Map(market.map((seller) => [seller, next() * pick([0, 1, 5])]));
  const rows = [];
  for (const card of cards) {
    let left = card.want;
    const offers = market.flatMap((seller) => seller.offers.filter((offer) => offer.card === card && offer.quantity > 0).map((offer) => ({ seller, offer })));
    for (const { seller, offer } of offers.sort((a, b) => a.offer.price - love.get(a.seller) - b.offer.price + love.get(b.seller))) {
      const quantity = Math.min(left, offer.quantity);
      if (quantity) rows.push({ seller, offer, quantity });
      left -= quantity;
    }
    if (left) return null;
  }
  const sellers = [...new Set(rows.map(({ seller }) => seller))].map((seller) => {
    const own = rows.filter((row) => row.seller === seller);
    const articleValue = round(sum(own.map(({ offer, quantity }) => offer.price * quantity)));
    const shipping = round((1.25 + 0.4 * sum(own.map(({ quantity }) => quantity)) + (articleValue >= 25 ? 2.5 : 0)) * seller.level * (0.9 + next() * 0.2));
    return {
      sellerName: seller.name, country: seller.country, articleValue, shipping, total: round(articleValue + shipping), warnings: [],
      articles: own.map(({ offer, quantity }) => ({
        idArticle: offer.id, idProduct: offer.card.id, cardName: offer.card.name, expansion: "", idExpansion: 1, condition: "NM", conditionName: "Near Mint",
        language: "English", quantity, unitPrice: offer.price, foil: false, extras: [], warnings: []
      }))
    };
  });
  return { schemaVersion: 1, kind: "wizard", capturedAt: at(minutes), sourceUrl: `https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard/Results/${minutes}`, data: { warnings: [], sellers } };
}
// The user's own cart may hold copies: they are missing from the page, which then proves nothing about them.
const wantsList = (cards) => ({ [LIST]: { capture: { data: { wants: cards.map((card) => ({ cardName: card.name, quantity: card.want, productPath: "any", idProduct: null, languages: ["English"], minCondition: "EX", foil: "any", signed: "any", altered: "any", warnings: [] })) } } } });
const stockOf = (seller, minutes, inCart = next() < 0.3 ? 0.5 : 0) => ({
  sellerName: seller.name, sellerCountry: seller.country, wantsListId: LIST, capturedAt: at(minutes), complete: true, filtered: false, cartEmpty: !inCart,
  offers: seller.offers.map((offer) => ({ ...offer, quantity: inCart && next() < inCart ? whole(offer.quantity + 1) : offer.quantity })).filter((offer) => offer.quantity > 0).map((offer) => ({
    idArticle: offer.id, productId: String(offer.card.id), sellerName: seller.name, cardName: offer.card.name, expansion: "", condition: "Near Mint", language: "English",
    foil: false, extras: [], signed: false, altered: false, price: offer.price, available: offer.quantity, wantsListId: LIST
  }))
});

// The newest reading of every article: { price, most } (most = copies if a stock page or a result limits them).
function newest(results, stocks) {
  const known = new Map();
  const readings = [...results.map((capture) => ({ capture, rows: capture.data.sellers.flatMap((seller) => seller.articles.map((article) => ({ id: article.idArticle, price: article.unitPrice, copies: article.quantity, seller: seller.sellerName }))) })),
    ...stocks.map((capture) => ({ capture, page: capture.cartEmpty && capture.sellerName, rows: capture.offers.map((offer) => ({ id: offer.idArticle, price: offer.price, copies: offer.available, seller: capture.sellerName })) }))]
    .sort((a, b) => Date.parse(a.capture.capturedAt) - Date.parse(b.capture.capturedAt));
  for (const { page, rows } of readings) {
    if (page) for (const [id, entry] of known) if (entry.seller === page) known.delete(id);
    for (const row of rows) known.set(row.id, { ...row, copies: page ? row.copies : Math.max(row.copies, known.get(row.id)?.copies || 0) });
  }
  return known;
}

const stats = { dearer: 0, worst: 0, savings: 0, soldOut: 0, unshown: 0, compared: 0 };
for (let run = 0; run < RUNS;) {
  const cards = Array.from({ length: 2 + whole(6) }, (_, index) => ({ name: `Card ${String.fromCharCode(65 + index)}`, id: 1000 + index, price: 0.3 + next() * next() * 24, want: next() < 0.6 ? 1 : 1 + whole(4) }));
  const market = newMarket(cards);
  let results = []; // oldest first; kept like the panel keeps them
  const stocks = new Map();
  let minutes = 200;
  for (let step = 2 + whole(5); step > 0; step -= 1) {
    minutes -= 10;
    const read = next() < 0.6 || !results.length ? wizard(cards, market, minutes) : null;
    if (read) results = rememberResult([...results].reverse(), read, now).reverse();
    else { const seller = pick(market); stocks.set(seller.name, stockOf(seller, minutes)); }
    change(market);
  }
  if (!results.length) continue;
  run += 1;
  const captures = [...stocks.values()];
  const base = baseResult(results.at(-1), results, [], now, { stock: captures });
  start(parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload(base)), state.shippingData).parsed);
  Object.assign(state, { wizardResults: [...results].reverse(), candidateSellers: captures, wantsLists: wantsList(cards) });
  const plan = runPlanOptimization();
  const label = `order ${run} (seed ${process.env.ORDER_SEED || 115})`;

  const known = newest(results, captures);
  const enough = cards.every((card) => {
    const ids = new Set(market.flatMap((seller) => seller.offers.filter((offer) => offer.card === card).map((offer) => offer.id)));
    return sum([...known].filter(([id]) => ids.has(id)).map(([, entry]) => entry.copies)) >= card.want;
  });
  assert.equal(plan.partialPlan, !enough, `${label}: complete whenever the readings hold enough copies`);
  const used = new Map();
  for (const { articleId, requiredQuantity, unitPrice } of plan.selectedOffers) {
    assert.ok(known.has(articleId), `${label}: article ${articleId} was sold`);
    assert.equal(unitPrice, known.get(articleId).price, `${label}: price of article ${articleId}`);
    used.set(articleId, (used.get(articleId) || 0) + requiredQuantity);
  }
  for (const [id, copies] of used) assert.ok(copies <= known.get(id).copies, `${label}: article ${id} oversold`);
  // Copies that the newest reading of an article (page or Wizard result) does not show are named, and only those.
  const unshown = [...used].flatMap(([id, copies]) => {
    const page = captures.find((capture) => capture.sellerName === known.get(id).seller), chosen = results.filter((capture) => capture.data.sellers.some((seller) => seller.articles.some((article) => article.idArticle === id)));
    if (!chosen.length) return [];
    const newer = chosen.filter((capture) => !page || capture.capturedAt > page.capturedAt).sort((a, b) => (a.capturedAt < b.capturedAt ? 1 : -1))[0];
    if (newer) {
      const took = sum(newer.data.sellers.flatMap((seller) => seller.articles).filter((article) => article.idArticle === id).map((article) => article.quantity));
      return took < copies ? [`${known.get(id).seller} ${copies} ${took}`] : [];
    }
    const shown = page.offers.find((offer) => offer.idArticle === id)?.available || 0;
    return shown < copies ? [`${page.sellerName} ${copies} ${shown}`] : [];
  });
  assert.deepEqual(plan.unshownCopies.map((one) => `${one.sellerName} ${one.quantity} ${one.shown}`).sort(), unshown.sort(), `${label}: copies to check`);
  stats.unshown += unshown.length;
  if (!enough) { stats.soldOut += 1; continue; }
  assert.equal(sum([...used.values()]), sum(cards.map((card) => card.want)), `${label}: wanted copies`);

  // Every single result as it can be ordered today, with the newest charge seen for the same parcel.
  const contents = (seller) => `${seller.sellerName}:${seller.articles.map((article) => `${article.idArticle}x${article.quantity}`).sort()}`;
  const charge = new Map(results.flatMap((capture) => capture.data.sellers.map((seller) => [contents(seller), seller.shipping])));
  const singles = results.filter((capture) => capture.data.sellers.every((seller) => seller.articles.every((article) => known.get(article.idArticle)?.copies >= article.quantity)))
    .map((capture) => sum(capture.data.sellers.map((seller) => {
      const value = round(sum(seller.articles.map((article) => article.quantity * known.get(article.idArticle).price)));
      return value + charge.get(contents(seller)) + (value >= 25 ? round(value * 0.01) : 0);
    })));
  if (plan.savings === null) assert.equal(singles.length, 0, `${label}: no saving although a result can still be ordered`);
  else assert.ok(plan.savings <= Math.min(...singles) - plan.selectedTotal + 0.02, `${label}: saving ${plan.savings}, cheapest single result ${Math.min(...singles)}, plan ${plan.selectedTotal}`);

  // The same prices and charges with a part of the offers only.
  const { sellers, offerGroups } = offerContext();
  const parts = [...results.map((capture) => capture.data.sellers.flatMap((seller) => seller.articles.map((article) => String(article.idArticle)))), ...captures.map((capture) => capture.offers.map((offer) => offer.idArticle))];
  for (let mask = 1; mask < 2 ** parts.length - 1; mask += 1) {
    const ids = new Set(parts.flatMap((part, index) => (mask & (1 << index) ? part : [])));
    const less = optimizeCart(withEstimatedTrustee(sellers), offerGroups, { allows: (offer) => ids.has(String(offer.articleId)) });
    if (less.partialPlan) continue;
    stats.compared += 1;
    const extra = plan.selectedTotal - less.selectedTotal;
    if (extra > 0.005) { stats.dearer += 1; stats.worst = Math.max(stats.worst, extra); if (!process.env.ORDER_COUNT) assert.fail(`${label}: ${round(plan.selectedTotal)} with every reading, ${round(less.selectedTotal)} with a part of them`); }
  }
}
console.log(`✓ wizard-results-random: ${RUNS} random orders (${stats.soldOut} sold out, ${stats.unshown} times copies to check), ${stats.compared} plans from a part of the readings, ${stats.dearer} of them cheaper (${round(stats.worst)} €)`);
