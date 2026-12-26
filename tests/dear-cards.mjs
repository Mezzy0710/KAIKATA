// Cheaper copies from the pages of single cards: which cards are worth a look, the order that started it
// (Cavern of Souls from Spain, 57.66 € with shipping) and what the found offers do to a plan.
import assert from "node:assert/strict";
import { LIST, capture, read, round, state, suite } from "./helpers/december.mjs";
import vm from "node:vm";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261226a1";
import { sellerPageAddresses } from "../src/seller-page-address.mjs?v=20261226a1";
import { article, cavernPage, order, readPages, want, wizardSeller } from "./helpers/card-pages.mjs";
import { host } from "../src/host.mjs?v=20261226a1";
import { currentPlanChoices, lastInputs, planCosts, runPlanOptimization, setPlanCartOnly, usableCardOffers } from "../src/candidates-flow.mjs?v=20261226a1";
import { buildOfferGroups } from "../src/offer-groups.mjs?v=20261226a1";
import { freshReadings, withCardOffers, withoutDominated } from "../src/card-offers.mjs?v=20261226a1";
import { cheapCountries, dearCards, sellersWorthReading, usualPriceFrom } from "../src/dear-cards.mjs?v=20261226a1";
import { buildShippingIndex } from "../src/parser.mjs?v=20261226a1";

host.surface = "panel";
const { test, finish } = suite("dear-cards");
const records = buildShippingIndex(state.shippingData);
const cardsOf = (result, options = {}) => dearCards({ ...planCosts(), groups: state.activeDemandGroups || buildOfferGroups(state.parsed.sellers), result, rows: currentPlanChoices().cards(result), ...options });
const now = () => new Date().toISOString();
const found = (idArticle, sellerName, price, changes = {}) => ({
  idArticle: String(idArticle), productId: "366215", idExpansion: "1", cardName: "Cavern of Souls", sellerName, sellerCountry: "Germany", sellerType: "", sellerSales: 500, sellerItems: 900, expansion: "", condition: "Near Mint",
  conditionCode: "NM", language: "English", foil: false, extras: [], comment: "", price, available: 1, ...changes
});
const reading = (offers, changes = {}) => ({ key: "Cards/Cavern-of-Souls", cardName: "Cavern of Souls", capturedAt: now(), countries: ["Germany"], filterApplied: true, shown: offers.length, more: false, lastPrice: 50, otherOffers: 0, offers, ...changes });

await test("the Cavern case ends at the cheaper plan", async () => {
  order();
  const before = runPlanOptimization();
  assert.equal(round(before.selectedTotal), 60.91); // 57.66 € for Cavern alone
  const cards = cardsOf(before);
  assert.deepEqual(cards.map(({ cardName, price, inPlan, gain }) => ({ cardName, price, inPlan, gain })), [{ cardName: "Cavern of Souls", price: 44.95, inPlan: 57.66, gain: 8.31 }]);
  assert.match(cards[0].target.url, /\/Cards\/Cavern-of-Souls\?sellerCountry=7,.*&language=1&minCondition=3$/);
  assert.ok(cards[0].target.countries.every(({ name }) => name !== "Spain"));

  // The real page: it was filtered for Germany and France.
  const countries = cards[0].target.countries.filter(({ name }) => ["Germany", "France"].includes(name));
  const run = await readPages([{ ...cards[0].target, countries }], () => ({ html: cavernPage }));
  assert.equal(run.result.cards[0].state, "read");
  state.cardPages = freshReadings(run.stored.kaikataCardPagesV1);
  const after = runPlanOptimization(), cavern = after.selectedOffers.find((offer) => offer.cardName === "Cavern of Souls");
  assert.deepEqual([cavern.sellerName, cavern.unitPrice, cavern.source, cavern.articleId], ["Seller08", 42, "candidate", "2226320912"]);
  assert.ok(after.selectedTotal < before.selectedTotal - 10);
  // Card, estimated shipping and trustee fee of the new parcel; the other parcel is untouched.
  const cost = after.sellerCosts.find((one) => one.sellerIndex === cavern.sellerIndex), other = after.sellerCosts.find((one) => one !== cost);
  assert.equal(round(after.selectedTotal), round(42 + cost.totalCost + 3.25));
  assert.equal(round(other.articleValue + other.totalCost), 3.25);
  assert.ok(cost.tracked !== false && cost.totalCost >= 4, "tracked shipping and the fee are in it");
  assert.deepEqual(cardsOf(after), [], "nothing left that is worth a page");
});

await test("Apply can add the found copy: its seller page, and the rules for KAIKATA's own press", async () => {
  order();
  const run = await readPages(cardsOf(runPlanOptimization()).map(({ target }) => ({ ...target, countries: target.countries.filter(({ name }) => ["Germany", "France"].includes(name)) })), () => ({ html: cavernPage }));
  state.cardPages = freshReadings(run.stored.kaikataCardPagesV1);
  const plan = await buildConfirmedPlan(state.parsed, runPlanOptimization()), index = plan.rows.findIndex(({ decision }) => decision === "add"), row = plan.rows[index];
  assert.deepEqual([row.sellerDisplayName, row.articleId, row.unitPrice, row.addQuantity], ["Seller08", "2226320912", 42, 1]);
  assert.match(sellerPageAddresses(row)[0], /\/Users\/Seller08\/Offers\/Singles\?name=Cavern%20of%20Souls&.*idLanguages=1/);
  const press = vm.createContext({}), at = Date.now(), sessionId = plan.optimizationSessionId;
  vm.runInContext(await read("../extension/cartforge-cart-press.js"), press);
  const ask = (price) => press.CartforgeCartPress.decideAdd({
    entry: { plan, expiresAt: new Date(at + 3600000).toISOString() }, consent: { runId: "r", sessionId, kind: "add", rows: [index], heartbeatAt: at }, added: undefined, record: undefined, now: at,
    check: { status: "ok", sessionId, rows: [], cartCount: 0, loadedAt: new Date(at).toISOString() }, runId: "r", row: index, quantity: 1, seller: "Seller08", offer: { idArticle: "2226320912", price, available: 1, conditionCode: "EX" }
  });
  assert.equal(ask(42).ok, true, ask(42).error);
  assert.equal(ask(43).code, "dearer");
});

await test("a page that ignored the filter adds none of its wrong offers", async () => {
  order();
  const before = runPlanOptimization(), [card] = cardsOf(before);
  // Asked for Austria alone; the page shows Germany and France.
  const run = await readPages([{ ...card.target, countries: [{ id: 1, name: "Austria" }] }], () => ({ html: cavernPage }));
  assert.equal(run.result.cards[0].state, "filter-ignored");
  state.cardPages = freshReadings(run.stored.kaikataCardPagesV1);
  assert.equal(runPlanOptimization().selectedTotal, before.selectedTotal);
  assert.equal(lastInputs().sellers.length, state.parsed.sellers.length);
});

await test("a cheap card in a dear parcel counts like a dear card, and so does a dear parcel shared by a few", () => {
  const rest = wizardSeller("Isar", "Germany", 1.25, [article(1, 9001, "Sol Ring", 1.2)]);
  order([wizardSeller("Iberia", "Spain", 12.71, [article(2, 9002, "Arcane Signet", 0.8)]), rest], [want("Arcane Signet", 9002), want("Sol Ring", 9001)]);
  let cards = cardsOf(runPlanOptimization());
  assert.deepEqual(cards.map(({ cardName, inPlan }) => [cardName, inPlan]), [["Arcane Signet", 13.51]]);
  assert.ok(cards[0].gain > 10);

  // Three cheap cards: without only one of them the parcel would cost the same.
  const three = [article(2, 9002, "Arcane Signet", 0.8), article(3, 9003, "Mind Stone", 0.5), article(4, 9004, "Thought Vessel", 0.6)];
  order([wizardSeller("Iberia", "Spain", 12.71, three), rest], [...three.map((one) => want(one.cardName, one.idProduct)), want("Sol Ring", 9001)]);
  cards = cardsOf(runPlanOptimization());
  assert.deepEqual(cards.map(({ cardName, shared }) => [cardName, shared]).sort(), three.map((one) => [one.cardName, { cards: 3, parcel: 12.71 }]).sort());
  assert.ok(cards.every(({ gain }) => gain > 3 && gain < 12.71 / 3));

  // Everything cheap and near already: nothing to read.
  order([wizardSeller("Isar", "Germany", 1.25, three)], three.map((one) => want(one.cardName, one.idProduct)));
  assert.deepEqual(cardsOf(runPlanOptimization()), []);
});

await test("most promising first, with the usual price where it is known", () => {
  order([wizardSeller("Iberia", "Spain", 12.71, [article(1, 366215, "Cavern of Souls", 44.95)]), wizardSeller("Roma", "Italy", 9, [article(2, 9001, "Sol Ring", 1.2)])], [want("Cavern of Souls", 366215), want("Sol Ring", 9001)]);
  const result = runPlanOptimization();
  assert.deepEqual(cardsOf(result).map(({ cardName }) => cardName), ["Cavern of Souls", "Sol Ring"]);
  const guided = cardsOf(result, { usualPrice: (_group, { cardName }) => (cardName === "Cavern of Souls" ? 30 : null) });
  assert.deepEqual([guided[0].usual, guided[1].usual], [30, null]);
  assert.ok(guided[0].gain > cardsOf(result)[0].gain + 14);
  // A usual price above the plan's is no reason to look elsewhere for less.
  assert.equal(cardsOf(result, { usualPrice: () => 900 })[0].expected, 44.95);
  assert.equal(usualPriceFrom(null)({}, { current: [{ offer: { productId: "1" } }] }), null);
});

await test("without a wants list only the Wizard's exact version is looked for", () => {
  order(undefined, null);
  const [card] = cardsOf(runPlanOptimization());
  assert.match(card.target.url, /\/Products\?idProduct=366215&sellerCountry=/);
});

await test("countries: the cheap ones, more of them for a dear card, never one without a price", () => {
  const cheap = cheapCountries({ copies: 1, value: 2, records }), dear = cheapCountries({ copies: 1, value: 60, records });
  assert.ok(cheap.countries.includes("Germany") && dear.countries.includes("Germany"));
  assert.ok(!cheap.countries.includes("Spain") && !cheap.countries.includes("United Kingdom"));
  assert.ok(dear.cheapest > cheap.cheapest, "tracked shipping and the trustee fee from 25 €");
  assert.deepEqual(cheapCountries({ copies: 1, value: 2, records: [] }), { cheapest: null, countries: [] });
});

await test("offers of a card page join the stock: newer price wins, sold stays sold, the cart's own copies stay", () => {
  const old = new Date(Date.now() - 3600000).toISOString();
  const stock = capture("Isar", [found(1, "Isar", 50), found(2, "Isar", 60)], { capturedAt: old, complete: true, filtered: false, soldOut: ["3"] });
  const page = reading([found(1, "Isar", 45, { available: 2 }), found(3, "Isar", 1), found(4, "Isar", 40), found(5, "Elbe", 41), found(6, "Oder", 1, { unavailable: true })]);
  const [isar, elbe, none] = withCardOffers([stock], [page], { wantsListId: LIST });
  assert.deepEqual(isar.offers.map(({ idArticle, price, available }) => [idArticle, price, available]), [["1", 45, 2], ["2", 60, 1], ["4", 40, 1]]);
  assert.deepEqual([elbe.sellerName, elbe.cardPage, none], ["Elbe", { sales: 500, items: 900, type: "" }, undefined]);
  assert.equal(stock.offers[0].price, 50, "the stored stock is not changed");
  const [placed] = withCardOffers([{ ...stock, sellerCountry: "" }], [page]);
  assert.deepEqual([placed.sellerCountry, placed.cardPage.sales, placed.stockRead], ["Germany", 500, true]);
  // The seller's page is newer than the card's: it decides, also about what is gone.
  const [newer] = withCardOffers([{ ...stock, capturedAt: now() }], [{ ...page, capturedAt: old }]);
  assert.deepEqual(newer.offers.map(({ idArticle, price }) => [idArticle, price]), [["1", 50], ["2", 60]]);
  // Two readings: the later one, whatever their order.
  const twice = [reading([found(5, "Elbe", 30)], { capturedAt: old }), reading([found(5, "Elbe", 41)])];
  for (const list of [twice, [...twice].reverse()]) assert.equal(withCardOffers([], list)[0].offers[0].price, 41);
  const [own] = withCardOffers([], [reading([found(5, "Elbe", 41)])], { imported: [{ sellerName: "Elbe", items: [{ articleId: "5", quantity: 3 }] }] });
  assert.equal(own.offers[0].available, 3);
  assert.equal(withCardOffers([stock], []).length, 1);
  assert.deepEqual(freshReadings({ a: page, b: { ...page, capturedAt: new Date(Date.now() - 25 * 3600000).toISOString() }, c: null }).length, 1);
});

await test("an offer with the sign for tracked shipping never gets a cheap letter", () => {
  const cheap = (changes) => {
    order([wizardSeller("Iberia", "Spain", 12.71, [article(2, 9002, "Arcane Signet", 0.8)])], [want("Arcane Signet", 9002)]);
    state.cardPages = [reading([found(7, "Elbe", 0.8, { cardName: "Arcane Signet", productId: "9002", ...changes })])];
    return runPlanOptimization();
  };
  const letter = cheap({}), tracked = cheap({ trackedOnly: true });
  assert.ok(letter.selectedTotal < 3);
  assert.ok(tracked.selectedTotal > letter.selectedTotal + 1.5 && tracked.selectedTotal < 13.51);
});

await test("of the sellers with one card of the list only the cheapest of a country are calculated", () => {
  const captures = withCardOffers([capture("Known", [found(1, "Known", 99)])], [reading([found(2, "A", 40), found(3, "B", 41), found(4, "C", 42, { sellerCountry: "Austria" }), found(5, "D", 39, { trackedOnly: true }), found(6, "E", 38, { sellerSales: 2 }), found(7, "F", 45)]),
    reading([found(8, "F", 5, { cardName: "Sol Ring" }), found(9, "G", 1, { cardName: "Other" })], { key: "Cards/Sol-Ring" })]);
  const demandsOf = ({ cardName }) => ({ "Cavern of Souls": [{ demand: 0, wanted: 1 }], "Sol Ring": [{ demand: 1, wanted: 1 }] })[cardName] || [];
  assert.deepEqual(withoutDominated(captures, demandsOf).map(({ sellerName }) => sellerName), ["Known", "A", "C", "D", "E", "F"]);
  // Two copies wanted: the two cheapest sellers and the cheapest with both.
  const pair = withCardOffers([], [reading([found(1, "A", 40), found(2, "B", 41), found(3, "C", 42), found(4, "D", 43, { available: 2 })])]);
  assert.deepEqual(withoutDominated(pair, () => [{ demand: 0, wanted: 2 }]).map(({ sellerName }) => sellerName), ["A", "B", "D"]);
});

await test("the new sellers worth a look at their stock", () => {
  order();
  const cards = cardsOf(runPlanOptimization());
  const all = [found(1, "Best", 42), found(2, "Small", 40, { sellerItems: 5 }), found(3, "Dear", 70), found(4, "Isar", 30), found(5, "Shop", 43, { sellerItems: 60000 }), found(6, "Third", 44), found(7, "Fourth", 45), found(8, "Wrong", 20, { conditionCode: "PO", condition: "Poor" })];
  const usable = usableCardOffers([reading(all)]);
  assert.ok(!usable.some(({ offer }) => offer.sellerName === "Wrong"), "the wants list's rules decide");
  const names = sellersWorthReading({ found: usable, cards, records, known: new Set(["isar"]) }).map(({ sellerName }) => sellerName);
  assert.deepEqual(names, ["Shop", "Best", "Third"], "one card gets three sellers at most, large stocks first");
  assert.equal(sellersWorthReading({ found: usable, cards, records, limit: 1 }).length, 1);
});

await test("the plan with the cart only leaves the card pages out, and so does an order without rules", () => {
  order();
  const before = runPlanOptimization().selectedTotal;
  state.cardPages = [reading([found(1, "Elbe", 20)])];
  assert.ok(runPlanOptimization().selectedTotal < before);
  setPlanCartOnly(true);
  assert.equal(runPlanOptimization().selectedTotal, before);
  setPlanCartOnly(false);
});

await test("more offers never make the plan dearer (invented orders)", () => {
  let seed = 25;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647, pick = (list) => list[Math.floor(random() * list.length)], names = Array.from({ length: 9 }, (_, index) => `Card ${String.fromCharCode(65 + index)}`);
  let cheaper = 0;
  for (let run = 0; run < 40; run += 1) {
    let id = 1000;
    const sellers = ["One", "Two", "Three", "Four"].map((name) => [name, pick(["Germany", "Spain", "Italy", "France"]), []]);
    names.forEach((name, index) => pick(sellers)[2].push(article(id += 1, 100 + index, name, round(0.2 + random() ** 4 * 60), random() < 0.2 ? 2 : 1)));
    const used = sellers.filter(([, , articles]) => articles.length).map(([name, country, articles]) => wizardSeller(name, country, round(1.25 + random() * 12), articles));
    order(used, used.flatMap(({ articles }) => articles.map((one) => want(one.cardName, one.idProduct, { quantity: one.quantity }))));
    let last = runPlanOptimization().selectedTotal;
    const pages = [];
    for (const card of cardsOf(lastResult()).slice(0, 4)) {
      const product = 100 + names.indexOf(card.cardName);
      pages.push(reading(Array.from({ length: 8 }, () => found(id += 1, pick(["Elbe", "Oder", "Rhein", "Main", "Three", "Saar"]), round(card.price / card.copies * (0.6 + random() * 0.8)), {
        cardName: card.cardName, productId: String(product), sellerCountry: "Germany", available: 1 + Math.floor(random() * 2)
      })), { key: card.target.key, cardName: card.cardName }));
      state.cardPages = [...pages];
      const total = runPlanOptimization().selectedTotal;
      assert.ok(total <= last + 0.005, `order ${run}: ${last} → ${total}`);
      if (total < last - 0.005) cheaper += 1;
      last = total;
    }
  }
  assert.ok(cheaper > 20, String(cheaper));
  function lastResult() { return runPlanOptimization(); }
});

finish("Cavern case, ignored filter, ranking, countries, joining, second check, never dearer");
