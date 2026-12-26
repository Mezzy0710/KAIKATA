// Invented markets: 60 sellers, two Wizard results (cheapest cards / few sellers), then the stock of the
// five suggested sellers. Every wanted copy stays, no listing is oversold, and more offers never cost more.
// MARKET_RUNS=100 for a longer run; it prints the average totals.
import assert from "node:assert/strict";
import { LIST, round, start, state } from "./helpers/december.mjs";
import { runPlanOptimization } from "../src/candidates-flow.mjs?v=20261226b1";
import { host } from "../src/host.mjs?v=20261226b1";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261226b1";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261226b1";
import { buildShippingIndex } from "../src/parser.mjs?v=20261226b1";
import { suggestSellers } from "../src/seller-stock-sync.mjs?v=20261226b1";
import { calculateShippingCost } from "../src/shipping.mjs?v=20261226b1";
import { baseResult } from "../src/wizard-results.mjs?v=20261226b1";

host.surface = "panel"; // totals with estimated trustee fees
console.info = () => {};
const RUNS = Number(process.env.MARKET_RUNS) || 20;
const COUNTRIES = ["Germany", "Germany", "Germany", "France", "Italy", "Spain", "Netherlands", "Austria", "Czech Republic"];
const shippingRecords = buildShippingIndex(state.shippingData);
const shipping = (country, cardCount, orderValue) => calculateShippingCost({ shippingRecords, country, cardCount, orderValue }).cost;
const now = Date.now();
const at = (minutes) => new Date(now - minutes * 60000).toISOString();
let seed = 20261224;
const next = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const whole = (limit) => Math.floor(next() * limit);
const sum = (values) => values.reduce((total, value) => total + value, 0);

function market(cards) {
  let article = 0;
  return Array.from({ length: 60 }, (_, index) => {
    const professional = index < 20;
    return {
      name: `M${index}`, professional, country: COUNTRIES[whole(COUNTRIES.length)],
      offers: cards.filter(() => next() < (professional ? 0.7 : 0.15))
        .map((card) => ({ card, id: String(++article), price: round(card.price * ((professional ? 0.95 : 0.8) + next() * 0.6)), quantity: 1 + whole(4) }))
    };
  });
}

// Buys from the sellers in the given order until nothing is missing: [{ seller, offer, quantity }].
function buy(cards, offers) {
  const left = new Map(cards.map((card) => [card, card.want]));
  const bought = offers.flatMap(({ seller, offer }) => {
    const quantity = Math.min(offer.quantity, left.get(offer.card));
    left.set(offer.card, left.get(offer.card) - quantity);
    return quantity ? [{ seller, offer, quantity }] : [];
  });
  return [...left.values()].some(Boolean) ? null : bought;
}
const everyOffer = (sellers) => sellers.flatMap((seller) => seller.offers.map((offer) => ({ seller, offer })));
const cheapestCards = (cards, sellers) => buy(cards, everyOffer(sellers).sort((a, b) => a.offer.price - b.offer.price));
const fewSellers = (cards, sellers) => buy(cards, everyOffer([...sellers].sort((a, b) => sum(b.offers.map(copiesFor)) - sum(a.offers.map(copiesFor)))));
const copiesFor = (offer) => Math.min(offer.quantity, offer.card.want);

function wizardCapture(bought, minutes) {
  const sellers = [...new Set(bought.map(({ seller }) => seller))].map((seller) => {
    const rows = bought.filter((row) => row.seller === seller);
    const articleValue = round(sum(rows.map(({ offer, quantity }) => offer.price * quantity)));
    const cost = shipping(seller.country, sum(rows.map(({ quantity }) => quantity)), articleValue);
    return {
      sellerName: seller.name, country: seller.country, articleValue, shipping: cost, total: round(articleValue + cost), warnings: [],
      articles: rows.map(({ offer, quantity }) => ({
        idArticle: offer.id, idProduct: offer.card.id, cardName: offer.card.name, expansion: "", idExpansion: 1, condition: "NM", conditionName: "Near Mint",
        language: "English", quantity, unitPrice: offer.price, foil: false, extras: [], warnings: []
      }))
    };
  });
  return { schemaVersion: 1, kind: "wizard", capturedAt: at(minutes), sourceUrl: `https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard/Results/${minutes}`, data: { warnings: [], sellers } };
}
const stockOf = (seller) => ({
  sellerName: seller.name, sellerCountry: seller.country, wantsListId: LIST, capturedAt: at(0), complete: true,
  offers: seller.offers.map((offer) => ({
    idArticle: offer.id, productId: String(offer.card.id), sellerName: seller.name, cardName: offer.card.name, expansion: "", condition: "NM", language: "English",
    foil: false, extras: [], signed: false, altered: false, price: offer.price, available: offer.quantity, wantsListId: LIST
  }))
});

const totals = [[], [], []];
while (totals[0].length < RUNS) {
  const copies = totals[0].length % 2 ? 4 : 1;
  const cards = Array.from({ length: 14 }, (_, index) => ({ name: `Card ${String.fromCharCode(65 + index)}`, id: 1000 + index, price: 0.2 + next() * next() * 20, want: 1 + whole(copies) }));
  const sellers = market(cards);
  const picks = [cheapestCards(cards, sellers), fewSellers(cards, sellers)];
  if (picks.includes(null)) continue;
  const results = picks.map((bought, index) => wizardCapture(bought, 2 - index));
  const base = baseResult(results[1], results, [], now);
  const listed = new Map(everyOffer(sellers).map(({ offer }) => [offer.id, offer]));
  const plan = (wizardResults, stock) => {
    start(parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload(base)), state.shippingData).parsed);
    Object.assign(state, { wizardResults, candidateSellers: stock });
    const result = runPlanOptimization();
    const bought = new Map(), used = new Map();
    for (const { articleId, requiredQuantity } of result.selectedOffers) {
      const { card } = listed.get(articleId);
      bought.set(card, (bought.get(card) || 0) + requiredQuantity);
      used.set(articleId, (used.get(articleId) || 0) + requiredQuantity);
    }
    for (const card of cards) assert.equal(bought.get(card), card.want, `${card.name}: wanted copies`);
    for (const [id, count] of used) assert.ok(count <= listed.get(id).quantity, `article ${id} oversold`);
    return result.selectedTotal;
  };
  const single = plan([base], []);
  const known = [...new Set(picks.flat().map(({ seller }) => ({ sellerName: seller.name })))];
  const topSellers = { loaded: true, readAt: at(1), sellers: sellers.filter((seller) => seller.professional).map((seller) => ({ sellerName: seller.name, country: seller.country, copies: sum(seller.offers.map(copiesFor)) })) };
  const suggested = suggestSellers({ topSellers, sellers: known, now, shippingFrom: (country) => shipping(country, 1, 1) });
  const combined = plan(results, []);
  const more = plan(results, suggested.map(({ sellerName }) => stockOf(sellers.find((seller) => seller.name === sellerName))));
  assert.ok(combined <= single + 0.005, `combined ${combined}, best single result ${single}`);
  assert.ok(more <= combined + 0.005, `with stock ${more}, without ${combined}`);
  [single, combined, more].forEach((total, index) => totals[index].push(total));
}
const average = totals.map((list) => (sum(list) / RUNS).toFixed(2));
assert.ok(totals[1].filter((total, index) => total < totals[0][index] - 0.005).length > RUNS / 4, "a second result helps in some markets");
console.log(`✓ wizard-results-market: ${RUNS} invented markets; best single result ${average[0]} €, combined ${average[1]} €, with 5 suggested sellers ${average[2]} €`);
