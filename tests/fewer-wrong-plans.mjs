// Two rules of Cardmarket no plan may break: at most 8 copies of one product from several sellers, and no
// untracked price for a seller who only ships tracked. The search and the exact calculation against every
// possible plan of small random orders. LIMIT_RUNS=1000 LIMIT_SEED=2 for a longer run.
import assert from "node:assert/strict";
import { optimizeCart, planProblem } from "../src/cart-optimizer.mjs?v=20261225p1";
import { exactPlans } from "../src/exact-plan.mjs?v=20261225p1";
import { createPlanChoices } from "../src/plan-choices.mjs?v=20261225p1";
import { copiesTooMany, withinLimit } from "../src/product-limit.mjs?v=20261225p1";
import { round, start, state, suite } from "./helpers/december.mjs";
import { breaksLimit, everyPlan, highs, lowestOf, random } from "./helpers/exact.mjs";

const { test, finish } = suite("fewer-wrong-plans");
const RUNS = Number(process.env.LIMIT_RUNS) || 80;
const sum = (values) => values.reduce((total, value) => total + value, 0);
const chosenOf = (result) => result.selectedOffers.map((offer) => [offer, offer.requiredQuantity]);

// shops: [{ country, trackedOnly, offers: [[card, product, price, copies]] }]; wants: [[card, copies]], the same card twice = two demands.
function market(wants, shops) {
  start({ sellers: [] });
  const sellers = shops.map(({ country = "Germany", trackedOnly }, index) => ({ sellerName: `S${index}`, sellerCountry: country, countrySource: "capture", source: "candidate", shippingCostOverride: null, observedShipping: null, items: [], total: null, ...(trackedOnly ? { trackedOnly: true } : {}) }));
  const groups = wants.map(([card], demand) => ({ cardName: `${card} (${demand})`, displayCardName: card, requiredQuantity: 1, offers: shops.flatMap(({ offers }, sellerIndex) => offers.flatMap(([name, productId, unitPrice, quantity], index) => (name === card
    ? [{ sellerIndex, itemIndex: `cand:${sellerIndex}-${index}`, articleId: `${sellerIndex}${index}`, sellerName: `S${sellerIndex}`, cardName: name, productId, unitPrice, quantity, source: "candidate", condition: "Near Mint", language: "English" }] : []))) }));
  state.desiredQuantityByCard = Object.fromEntries(wants.map(([, copies], demand) => [groups[demand].cardName, copies]));
  return { sellers, groups };
}
const solve = ({ sellers, groups }, options = {}) => [...exactPlans({ highs, sellers, problem: planProblem(sellers, groups), plan: (picks) => optimizeCart(sellers, groups, { picks }), ...options })];

await test("more than 8 copies of a product come from one seller, or not at all", () => {
  const cheap = [["Bolt", "1", 0.1, 5]], shops = [{ offers: cheap }, { offers: cheap }, { offers: [["Bolt", "1", 0.5, 12]] }];
  const one = market([["Bolt", 10]], shops), plan = optimizeCart(one.sellers, one.groups);
  assert.deepEqual([plan.usedSellers.map(({ sellerIndex }) => sellerIndex), plan.insufficientGroups.length], [[2], 0]);
  // 8 of them may be split, and another printing is another product.
  const eight = market([["Bolt", 8]], shops), split = optimizeCart(eight.sellers, eight.groups);
  assert.equal(split.selectedOffers.every((offer) => offer.limitedProduct === undefined), true, "an order of 8 copies cannot break the limit");
  const mixed = market([["Bolt", 10]], [{ offers: cheap }, { offers: [...cheap, ["Bolt", "2", 0.2, 5]] }]), both = optimizeCart(mixed.sellers, mixed.groups);
  assert.equal(both.insufficientGroups.length, 0);
  assert.ok(!breaksLimit(chosenOf(both)));
});

await test("copies that nobody may sell together are missing, and the plan says why", () => {
  const { sellers, groups } = market([["Bolt", 12]], [0, 1, 2].map(() => ({ offers: [["Bolt", "1", 0.1, 4]] }))), plan = optimizeCart(sellers, groups);
  assert.deepEqual([plan.partialPlan, plan.insufficientGroups[0].missingQuantity, plan.overLimit], [true, 4, 4]);
  assert.match(plan.warnings.join(" "), /at most 8 copies of one printing from different sellers/);
  assert.equal(solve({ sellers, groups }).filter(({ result }) => result).length, 0);
  const picks = [0, 1, 2].map((sellerIndex) => ({ demandIndex: 0, sellerIndex, itemIndex: `cand:${sellerIndex}-0`, quantity: 4 }));
  assert.equal(optimizeCart(sellers, groups, { picks }).partialPlan, true, "a saved plan that breaks the limit is not taken over");
});

await test("a cart that holds more shows that the limit does not count for it", () => {
  const { sellers, groups } = market([["Bolt", 12]], [0, 1, 2].map(() => ({ offers: [["Bolt", "1", 0.1, 4]] })));
  for (const offer of groups[0].offers) offer.source = "cart";
  assert.equal(optimizeCart(sellers, groups).partialPlan, false);
});

await test("the copies above the limit are counted and taken out", () => {
  assert.deepEqual([[4, 4], [9], [5, 5], [9, 1], [12, 3, 3]].map(copiesTooMany), [0, 0, 2, 1, 6]);
  const offer = (sellerIndex, unitPrice, requiredQuantity) => ({ sellerIndex, unitPrice, requiredQuantity, limitedProduct: "1" });
  assert.deepEqual(withinLimit([offer(0, 1, 5), offer(1, 2, 5)]).map((one) => one.requiredQuantity), [5, 3]);
  assert.deepEqual(withinLimit([offer(0, 3, 9), offer(1, 1, 1)]).map((one) => one.sellerIndex), [0]);
});

await test("random orders with both rules: never an impossible plan, never a wrong proof", () => {
  const next = random(Number(process.env.LIMIT_SEED) || 88), whole = (limit) => Math.floor(next() * limit), pick = (list) => list[whole(list.length)];
  const stats = { orders: 0, complete: 0, missed: 0, dearer: 0, bound: 0, choices: 0 };
  while (stats.orders < RUNS) {
    const wants = pick([[["Bolt", 9 + whole(4)]], [["Bolt", 4 + whole(4)], ["Bolt", 4 + whole(3)]], [["Bolt", 9 + whole(3)], ["Ring", 1 + whole(2)]]]);
    const price = 0.1 + next() * 4;
    const shops = Array.from({ length: 3 + whole(2) }, () => ({ country: pick(["Germany", "France", "Spain"]), trackedOnly: next() < 0.3,
      offers: [["Bolt", "1", price, 0.9], ["Bolt", "2", price * 1.5, 0.4], ["Ring", "3", 8, 0.6]].flatMap(([card, product, level, chance]) => (next() < chance ? [[card, product, round(level * (0.6 + next())), pick([3, 4, 5, 6, 12])]] : [])) }));
    const one = market(wants, shops), { sellers, groups } = one, problem = planProblem(sellers, groups);
    const lowest = everyPlan(problem, sellers, { limit: true, most: 60000 });
    if (!lowest) continue;
    const label = `order ${stats.orders += 1}`, plan = optimizeCart(sellers, groups), cheapest = lowestOf(lowest);
    const free = everyPlan(problem, sellers, { most: 60000 });
    stats.bound += lowestOf(free) < cheapest - 0.005;
    assert.ok(!breaksLimit(chosenOf(plan)), `${label}: the plan breaks the limit`);
    for (const { sellerIndex, trackingStatus } of plan.sellerCosts) if (shops[sellerIndex].trackedOnly) assert.equal(trackingStatus, "tracked", label);
    if (Number.isFinite(cheapest)) {
      stats.complete += 1;
      if (plan.partialPlan) stats.missed += 1;
      else { assert.ok(plan.selectedTotal >= cheapest - 0.005, `${label}: ${plan.selectedTotal} below ${cheapest}`); stats.dearer += plan.selectedTotal > cheapest + 0.005; }
    } else assert.ok(plan.partialPlan, `${label}: no plan is possible`);
    for (const { result, proven, atMost } of solve(one, { start: plan.partialPlan ? null : plan.allocations })) {
      const low = lowestOf(lowest, atMost), total = result?.selectedTotal ?? Infinity;
      assert.ok(proven && (total === low || Math.abs(total - low) < 0.005), `${label}, at most ${atMost}: ${total}, cheapest ${low}, proven ${proven}`);
    }
    if (plan.partialPlan) continue;
    const choices = createPlanChoices({ sellers, offerGroups: groups, plan, optimize: (all, own, options) => optimizeCart(all, own, options) });
    for (const row of choices.parcelPlans().plans) assert.ok(!breaksLimit(chosenOf(row.result)), `${label}: ${row.parcels} shipments`);
    for (const card of choices.cards().slice(0, 1)) for (const other of card.others) {
      const { result } = choices.swapCard(card, other);
      if (result) { stats.choices += 1; assert.ok(!breaksLimit(chosenOf(result)), `${label}: swap`); }
    }
  }
  assert.ok(stats.bound > RUNS / 10 && stats.choices > RUNS / 4, JSON.stringify(stats));
  // The search can miss a complete plan (about 1 in 1,000 such orders): then copies are named as missing.
  assert.ok(stats.missed <= RUNS / 100, JSON.stringify(stats));
});

finish("search, exact calculation, shipment counts and swaps against every plan of random orders with both rules");
