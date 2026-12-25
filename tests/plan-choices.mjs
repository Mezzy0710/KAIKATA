// Price against parcels (src/plan-choices.mjs): the cheapest plan found for every lower number of
// parcels, and what switching one card to another loaded offer does to the whole total.
import assert from "node:assert/strict";
import { applyWantsCapture, currentPlanChoices } from "../src/candidates-flow.mjs?v=20261225m9";
import { host } from "../src/host.mjs?v=20261225m9";
import { createPlanChoices } from "../src/plan-choices.mjs?v=20261225m9";
import { buildShippingIndex } from "../src/parser.mjs?v=20261225m9";
import { scoreSelection } from "../src/optimizer-search.mjs?v=20261225m9";
import { buildSellerShippingRecords } from "../src/shipping-calibration.mjs?v=20261225m9";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261225m9";
import { buildOfferGroups, capture, findItem, fullStock, itemsOf, listData, optimizeCart, read, round, SOURCES, start, state, stockRow, suite, wizardResult, withStock } from "./helpers/december.mjs";

const { test, finish } = suite("plan-choices");
host.surface = "panel"; // a Wizard plan always has a total there
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 0.005, `${what}: ${actual}, expected ${expected}`);
function random(seed) { return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }

// items: [cardName, price, quantity?, details?]
const seller = (sellerName, items, sellerCountry = "Germany") => ({
  sellerName, sellerCountry, countrySource: "manual", shippingMethod: "", trackingStatus: "untracked", shippingValue: 0, trusteeValue: null,
  articleValue: items.reduce((sum, [, price, quantity = 1]) => sum + price * quantity, 0), total: null,
  items: items.map(([cardName, price, quantity = 1, details = {}], index) => ({ id: `${sellerName}-${index}`, cardName, setName: "", condition: "NM", language: "English", quantity, price, ...details }))
});
function choicesFor(sellers, desired = {}) {
  start({ sellers });
  for (const name of Object.keys(state.desiredQuantityByCard)) state.desiredQuantityByCard[name] = desired[name] ?? 1;
  const offerGroups = buildOfferGroups(sellers);
  const plan = optimizeCart(sellers, offerGroups);
  return { plan, choices: createPlanChoices({ sellers, offerGroups, plan, optimize: optimizeCart }) };
}
const parcelsOf = result => new Set(result.selectedOffers.map(offer => offer.sellerIndex)).size;
const row = (cards, name) => cards.find(card => card.cardName === name);

await test("one parcel fewer: the dearer card, minus the shipping that is saved", () => {
  const { plan, choices } = choicesFor([
    seller("A", [["Alpha", 5], ["Beta", 5]]),
    seller("B", [["Beta", 2]])
  ]);
  assert.equal(parcelsOf(plan), 2);
  const { state: status, plans } = choices.parcelPlans();
  assert.equal(status, "ready");
  assert.deepEqual(plans.map(entry => entry.parcels), [2, 1]);
  near(plans[0].total, plan.selectedTotal, "first row is the cheapest plan");
  assert.equal(plans[0].extra, 0);
  const shipping = plan.sellerCosts.find(cost => cost.sellerIndex === 1).totalCost;
  assert.ok(shipping > 1);
  near(plans[1].extra, 3 - shipping, "extra");
  near(plans[1].total, plans[1].result.selectedTotal, "the row's plan has the row's total");
});

await test("a card only one seller has is never dropped to save a parcel", () => {
  const { choices } = choicesFor([
    seller("A", [["Alpha", 5], ["Beta", 9]]),
    seller("B", [["Beta", 2]]),
    seller("C", [["Gamma", 1]])
  ]);
  const { plans } = choices.parcelPlans();
  assert.deepEqual(plans.map(entry => entry.parcels), [3, 2]);
  for (const { result } of plans) assert.deepEqual(result.selectedOffers.map(offer => offer.cardName).sort(), ["Alpha", "Beta", "Gamma"]);
});

await test("fewer parcels keep every wanted copy and never use more than a listing holds", () => {
  const { choices } = choicesFor([
    seller("A", [["Alpha", 5], ["Mountain", 3, 5]]),
    seller("B", [["Mountain", 0.1, 4]]),
    seller("C", [["Gamma", 1], ["Mountain", 1, 2]])
  ], { Mountain: 4 });
  const { plans } = choices.parcelPlans();
  assert.deepEqual(plans.map(entry => entry.parcels), [3, 2]);
  for (const { result } of plans) {
    const mountains = result.selectedOffers.filter(offer => offer.cardName === "Mountain");
    assert.equal(mountains.reduce((sum, offer) => sum + offer.requiredQuantity, 0), 4);
    assert.ok(mountains.every(offer => offer.requiredQuantity <= offer.quantity));
  }
});

await test("copies may be split in the plan too, so fewer parcels never look cheaper than the plan", () => {
  // Two half listings at A cost less than a single listing at B.
  const { plan, choices } = choicesFor([
    seller("A", [["Alpha", 5], ["Mountain", 0.1, 2, { condition: "NM" }], ["Mountain", 0.1, 2, { condition: "EX" }]]),
    seller("B", [["Mountain", 0.1, 4]])
  ], { Mountain: 4 });
  const { plans, cheaperThanPlan } = choices.parcelPlans();
  assert.deepEqual([plans.map(entry => entry.parcels), cheaperThanPlan], [[1], 0]);
  near(plans[0].total, plan.selectedTotal, "the plan stays first");
});

await test("two sellers can be replaced by one the cheapest plan does not use", () => {
  const { plan, choices } = choicesFor([
    seller("A", [["Alpha", 5]]), seller("B", [["Beta", 5]]),
    seller("C", [["Alpha", 7], ["Beta", 7]])
  ]);
  assert.equal(parcelsOf(plan), 2);
  const { plans } = choices.parcelPlans();
  assert.deepEqual(plans.map(entry => entry.result.usedSellers.map(({ seller: used }) => used.sellerName)), [["A", "B"], ["C"]]);
});

await test("a plan whose shipping is unknown is never offered as fewer parcels", () => {
  const { choices } = choicesFor([
    seller("A", [["Alpha", 5]]), seller("B", [["Beta", 5]]),
    seller("C", [["Alpha", 5.5], ["Beta", 5.5]], "Unknown")
  ]);
  const { plans } = choices.parcelPlans();
  assert.deepEqual(plans.map(entry => entry.parcels), [2]);
});

await test("no comparison when the plan itself misses copies or costs", () => {
  const short = choicesFor([seller("A", [["Alpha", 5, 1]]), seller("B", [["Beta", 1]])], { Alpha: 3 }).choices.parcelPlans();
  assert.deepEqual([short.state, short.reason, short.plans], ["unavailable", "missing-copies", []]);
  const unknown = choicesFor([seller("A", [["Alpha", 5]], "Unknown"), seller("B", [["Beta", 1]])]).choices.parcelPlans();
  assert.deepEqual([unknown.state, unknown.reason, unknown.plans], ["unavailable", "unknown-costs", []]);
});

await test("the search can run in slices with the same outcome", () => {
  const sellers = [seller("A", [["Alpha", 5], ["Beta", 5], ["Gamma", 4]]), seller("B", [["Beta", 2]]), seller("C", [["Gamma", 1]])];
  const { choices } = choicesFor(sellers);
  const search = choices.parcelSearch();
  let slices = 1;
  while (search.next()) slices += 1;
  assert.ok(slices > 1);
  assert.deepEqual(search.outcome().plans.map(entry => [entry.parcels, entry.total]), choices.parcelPlans().plans.map(entry => [entry.parcels, entry.total]));
});

// ── one card ────────────────────────────────────────────────────────────────────────────────
await test("switching a card: card price, shipping, fee and parcels, all other cards unchanged", () => {
  const { plan, choices } = choicesFor([
    seller("A", [["Alpha", 5], ["Beta", 5]]),
    seller("B", [["Beta", 2]]),
    seller("C", [["Beta", 2.5], ["Alpha", 30]])
  ]);
  const beta = row(choices.cards(), "Beta");
  assert.deepEqual(beta.current.map(({ offer, quantity }) => [offer.sellerName, quantity]), [["B", 1]]);
  assert.deepEqual(beta.others.map(({ offer, unitDifference }) => [offer.sellerName, unitDifference]), [["C", 0.5], ["A", 3]]);
  const [atC, atA] = beta.others.map(other => choices.switchCard(beta, other));
  const cost = (result, index) => result.sellerCosts.find(entry => entry.sellerIndex === index).totalCost;
  assert.deepEqual([atA.state, atA.parcels, atA.parcelChange], ["ready", 1, -1]);
  near(atA.extra, 3 - cost(plan, 1) + cost(atA.result, 0) - cost(plan, 0), "to A");
  assert.deepEqual([atC.parcels, atC.parcelChange], [2, 0]);
  near(atC.extra, 0.5 + cost(atC.result, 2) - cost(plan, 1), "to C");
  // 30 € crosses the 25 € line: tracked shipping and the trustee fee are part of the figure.
  const alpha = row(choices.cards(), "Alpha");
  const dear = choices.switchCard(alpha, alpha.others[0]);
  assert.ok(dear.result.trusteeTotal > 0);
  assert.ok(dear.extra > 25 + 1, `more than the card's own difference: ${dear.extra}`);
});

await test("an offer without enough copies gets no figure", () => {
  const { choices } = choicesFor([seller("A", [["Mountain", 1, 4]]), seller("B", [["Mountain", 0.9, 3]])], { Mountain: 4 });
  const mountain = row(choices.cards(), "Mountain");
  const effect = choices.switchCard(mountain, mountain.others[0]);
  assert.deepEqual([effect.state, effect.extra, effect.available, effect.wanted], ["too-few-copies", null, 3, 4]);
});

await test("an offer with unknown shipping gets no figure", () => {
  const { choices } = choicesFor([seller("A", [["Alpha", 5]]), seller("B", [["Alpha", 4]], "Unknown")]);
  const alpha = row(choices.cards(), "Alpha");
  assert.deepEqual([alpha.others.length, choices.switchCard(alpha, alpha.others[0]).state, choices.switchCard(alpha, alpha.others[0]).extra], [1, "unknown-costs", null]);
});

await test("a chosen offer stays in every plan, and planning again is never dearer than the plain switch", () => {
  const { choices } = choicesFor([
    seller("A", [["Alpha", 5], ["Beta", 5], ["Gamma", 3]]),
    seller("B", [["Beta", 2]]), seller("C", [["Beta", 2.5], ["Gamma", 3.2]]), seller("D", [["Gamma", 1]])
  ]);
  const beta = row(choices.cards(), "Beta");
  const chosen = beta.others.find(({ offer }) => offer.sellerName === "C");
  const plain = choices.switchCard(beta, chosen);
  const { plans } = choices.parcelPlans({ locks: [{ card: beta, other: chosen }], known: [plain.result] });
  assert.ok(plans.length);
  for (const { result } of plans) assert.equal(result.selectedOffers.find(offer => offer.cardName === "Beta").sellerName, "C");
  assert.ok(plans[0].total <= plain.total + 0.005);
});

// ── against brute force ─────────────────────────────────────────────────────────────────────
function bruteForce(sellers) {
  const groups = buildOfferGroups(sellers);
  const records = buildSellerShippingRecords({
    shippingRecords: buildShippingIndex(state.shippingData), sellers,
    cartCardCountBySeller: new Map(sellers.map((entry, index) => [index, entry.items.length]))
  }).recordsBySellerIndex;
  const cheapest = new Map();
  const pick = new Array(groups.length);
  (function visit(index) {
    if (index === groups.length) {
      const score = scoreSelection(pick, sellers, records);
      if (!score.unresolvedCount && score.resolvedTotal < (cheapest.get(score.sellerCount) ?? Infinity)) cheapest.set(score.sellerCount, score.resolvedTotal);
      return;
    }
    for (const offer of groups[index].offers) { pick[index] = { ...offer, requiredQuantity: 1 }; visit(index + 1); }
  })(0);
  // Only counts that cost more than every higher one.
  const rows = [];
  for (const [parcels, total] of [...cheapest].sort((a, b) => a[1] - b[1] || a[0] - b[0])) if (!rows.length || parcels < rows.at(-1)[0]) rows.push([parcels, total]);
  return rows;
}
function randomSellers(next, cardCount, sellerCount, share) {
  const countries = ["Germany", "Germany", "France", "Italy", "Spain", "Netherlands", "Austria"];
  const cards = Array.from({ length: cardCount }, (_, index) => ({ name: `Card ${String.fromCharCode(65 + index)}`, price: 0.3 + next() * next() * 24 }));
  const owned = cards.map(() => Math.floor(next() * sellerCount));
  return Array.from({ length: sellerCount }, (_, index) => seller(`S${index}`, cards
    .filter((_card, card) => owned[card] === index || next() < share)
    .map(card => [card.name, round(card.price * (0.85 + next() * 0.5))]), countries[Math.floor(next() * countries.length)]))
    .filter(entry => entry.items.length);
}
await test("small random carts: the same cheapest plan per parcel count as trying everything", () => {
  const next = random(20261224);
  let rows = 0, missed = 0;
  for (let index = 0; index < 90; index += 1) {
    const sellers = randomSellers(next, 5, 6, 0.4);
    const expected = bruteForce(sellers);
    const found = new Map(choicesFor(sellers).choices.parcelPlans().plans.map(entry => [entry.parcels, entry.total]));
    for (const [parcels, total] of expected) {
      rows += 1;
      const mine = found.get(parcels);
      assert.ok(mine === undefined || mine > total - 0.005, `cart ${index}: ${mine} is cheaper than possible (${total})`);
      if (mine === undefined || mine > total + 0.005) missed += 1;
    }
  }
  assert.ok(rows > 120, `${rows} rows`);
  assert.equal(missed, 0, `${missed} of ${rows} rows missed`);
});

// ── the real pages ──────────────────────────────────────────────────────────────────────────
await test("the September cart: every lower parcel count, same 35 cards", async () => {
  const { parsed } = parseExtractedCartPayload(await read("fixtures/real-cart-2026-09.txt"), state.shippingData);
  const { choices } = choicesFor(parsed.sellers);
  const { plans } = choices.parcelPlans();
  assert.deepEqual([plans[0].parcels, plans[0].total], [13, 211.69]);
  assert.ok(plans[1].parcels === 12 && plans[1].total <= 214.69, `12 parcels: ${plans[1].total}`);
  for (const { result } of plans) assert.equal(new Set(result.selectedOffers.map(offer => offer.comparableCardName)).size, 35);
});

await test("beside a Wizard result, every other parcel count is an estimate", () => {
  wizardResult();
  withStock([capture("Seller08", [stockRow(findItem("Crystalline Entity"), { idArticle: "7001", price: 9 })])]);
  const choices = currentPlanChoices();
  const { state: status, plans } = choices.parcelPlans();
  assert.equal(status, "ready");
  assert.ok(plans.length > 1 && plans.slice(1).every(entry => entry.estimated));
});

await test("the saving of a plan with fewer parcels compares with the cart at today's prices", () => {
  const [, prepare] = SOURCES[0];
  prepare();
  const entity = findItem("Crystalline Entity");
  withStock([
    capture(entity.seller.sellerName, [stockRow(entity, { price: round(entity.item.price + 2) })]),
    capture("Seller08", [stockRow(entity, { idArticle: "7001", price: round(entity.item.price + 4.5) })])
  ]);
  const { plans } = currentPlanChoices().parcelPlans();
  for (const { result } of plans) {
    assert.equal(result.priceChanges.length, 1);
    near(result.savings, plans[0].result.comparisonTotal - result.selectedTotal, "saving");
  }
});

await test("every loaded offer the rules allow is listed, also beyond the three the optimizer compares", () => {
  const [, prepare] = SOURCES[0];
  prepare();
  applyWantsCapture({ data: listData });
  const cavern = findItem("Cavern of Souls");
  const offers = [1, 2, 3, 4, 5].map(step => stockRow(cavern, { idArticle: String(7100 + step), expansion: `Set ${step}`, price: cavern.item.price + 20 + step }));
  const refused = stockRow(cavern, { idArticle: "7199", condition: "Poor", price: 1 });
  const unread = stockRow(cavern, { idArticle: "7198", price: null });
  withStock([capture("Seller08", [...offers, refused, unread])]);
  const choices = currentPlanChoices();
  const card = row(choices.cards(), "Cavern of Souls");
  assert.deepEqual(card.others.map(({ offer }) => offer.articleId), ["7101", "7102", "7103", "7104", "7105"]);
  // The last one was not compared by the optimizer; it can still be chosen.
  const effect = choices.switchCard(card, card.others[4]);
  assert.equal(effect.state, "ready");
  const { plans } = choices.parcelPlans({ locks: [{ card, other: card.others[4] }], known: [effect.result] });
  assert.ok(plans.length && plans.every(({ result }) => result.selectedOffers.some(offer => offer.articleId === "7105")));
});

await test("choices end when the plan's inputs change", () => {
  const [, prepare] = SOURCES[0];
  prepare();
  withStock(fullStock());
  assert.ok(currentPlanChoices());
  state.desiredQuantityByCard = { ...state.desiredQuantityByCard, "Cavern of Souls": 2 };
  assert.equal(currentPlanChoices(), null);
});

await test("random stock: every plan and switch keeps wanted copies, stock limits, rules and its own total", () => {
  const next = random(24122026), pick = list => list[Math.floor(next() * list.length)];
  let id = 9000, plansSeen = 0, switches = 0;
  for (let index = 0; index < 24; index += 1) {
    const [source, prepare] = pick(SOURCES);
    prepare();
    if (next() < 0.5) applyWantsCapture({ data: listData });
    const all = itemsOf(state.parsed);
    withStock(["Seller08", "Seller06", "FreshSeller"].map(name => capture(name, Array.from({ length: 10 }, () => {
      const entry = pick(all);
      return stockRow(entry, { idArticle: String(id++), price: next() < 0.1 ? null : round(entry.item.price * (0.8 + next() * 0.6)), available: 1 + Math.floor(next() * 9), language: pick(["English", "English", "German"]) });
    }))));
    const choices = currentPlanChoices();
    const check = (result, what) => {
      const wanted = Object.values(state.desiredQuantityByCard).reduce((sum, count) => sum + count, 0);
      assert.equal(result.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0), wanted, `${index} ${what}: copies`);
      assert.ok(result.selectedOffers.every(offer => offer.unitPrice > 0 && offer.requiredQuantity <= offer.quantity), `${index} ${what}: stock`);
      near(result.selectedTotal, result.cardTotal + result.shippingTotal + result.trusteeTotal, `${index} ${what}: parts`);
      assert.equal(result.usedSellers.length, parcelsOf(result));
    };
    const { state: status, plans } = choices.parcelPlans();
    if (status !== "ready") continue;
    plans.forEach((entry, at) => {
      plansSeen += 1;
      check(entry.result, `${source} ${entry.parcels} parcels`);
      assert.equal(entry.parcels, parcelsOf(entry.result));
      if (at) assert.ok(entry.parcels < plans[at - 1].parcels && entry.total > plans[at - 1].total);
    });
    for (const card of choices.cards()) for (const other of card.others.slice(0, 2)) {
      const effect = choices.switchCard(card, other);
      if (effect.state !== "ready") continue;
      switches += 1;
      check(effect.result, `switch ${card.cardName}`);
      assert.ok(effect.result.selectedOffers.some(offer => offer.sellerIndex === other.offer.sellerIndex && offer.unitPrice === other.offer.unitPrice));
    }
  }
  assert.ok(plansSeen > 30 && switches > 60, `${plansSeen} plans, ${switches} switches`);
});

finish("parcel counts against brute force, card switches, locks, September and December pages");
