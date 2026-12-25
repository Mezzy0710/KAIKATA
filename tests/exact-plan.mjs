// The cheapest plan, proven (src/exact-model.mjs, src/exact-plan.mjs), against every possible plan of small orders.
import assert from "node:assert/strict";
import { runPlanOptimization, planChoicesInput, setPlanHold } from "../src/candidates-flow.mjs?v=20261225z3";
import { optimizeCart, planProblem } from "../src/cart-optimizer.mjs?v=20261225z3";
import { exactPlans } from "../src/exact-plan.mjs?v=20261225z3";
import { host } from "../src/host.mjs?v=20261225z4";
import { buildOfferGroups, round, state, suite } from "./helpers/december.mjs";
import { everyPlan, highs, lowestOf, order, random } from "./helpers/exact.mjs";
import { decemberCart, september, stocked } from "./helpers/plan-choices.mjs";

const { test, finish } = suite("exact-plan");
host.surface = "panel";
console.info = () => {};
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 0.005, `${what}: ${actual}, expected ${expected}`);
const solve = (sellers, groups, options = {}) => {
  const { allows, wanted, ...rest } = options;
  return [...exactPlans({ highs, sellers, problem: planProblem(sellers, groups, { allows, wanted }), plan: (picks) => optimizeCart(sellers, groups, { allows, wanted, picks }), ...rest })];
};
const copiesOf = (result) => result.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0);

// Two orders of 25 Dec 2026 with cards wanted several times, where the search stops too early. (Since the
// 1 % fee of 3.2.2 the plans of the search cost 0.31 € more; the cheapest ones stay as they were.)
const MISSED = [
  [151.35, 147.09, { "Card A": 4, "Card B": 2, "Card C": 3, "Card D": 3, "Card E": 2, "Card F": 2 }, [
    ["S0", "Spain", [["Card B", 9.87, 1], ["Card E", 0.4, 3]]], ["S1", "France", [["Card A", 8.07, 3], ["Card B", 8.54, 2], ["Card C", 5.24, 4], ["Card F", 2.12, 4]]],
    ["S2", "Spain", [["Card A", 5.36, 4], ["Card B", 11.41, 1], ["Card C", 5.06, 3], ["Card D", 23.89, 1], ["Card E", 0.44, 3], ["Card F", 2.54, 4]]],
    ["S3", "Italy", [["Card B", 9.13, 4], ["Card C", 4.02, 3], ["Card E", 0.61, 1], ["Card F", 1.84, 4]]], ["S4", "France", [["Card B", 9.28, 4], ["Card E", 0.38, 4], ["Card F", 1.31, 1]]],
    ["S5", "Germany", [["Card B", 11.08, 1], ["Card C", 6.47, 4], ["Card D", 19.29, 1], ["Card E", 0.54, 1], ["Card F", 1.46, 2]]],
    ["S6", "Germany", [["Card A", 6.31, 2], ["Card B", 11.01, 1], ["Card C", 5.41, 1], ["Card D", 26, 1], ["Card E", 0.64, 1], ["Card F", 2.01, 3]]]]],
  [168.65, 166.44, { "Card A": 3, "Card B": 3, "Card C": 3, "Card D": 4, "Card E": 1, "Card F": 2 }, [
    ["S0", "Germany", [["Card A", 19.09, 3], ["Card B", 5.66, 2], ["Card C", 7.78, 1], ["Card D", 13.31, 3], ["Card E", 6.72, 2]]],
    ["S1", "Germany", [["Card A", 21.42, 1], ["Card C", 7.93, 2], ["Card D", 19.39, 2], ["Card E", 7.73, 1], ["Card F", 13.62, 3]]],
    ["S2", "Germany", [["Card B", 5.12, 1], ["Card C", 6.67, 3], ["Card F", 23.26, 1]]], ["S3", "Germany", [["Card C", 7.52, 2], ["Card D", 19.82, 3], ["Card F", 12.18, 3]]],
    ["S4", "Spain", [["Card A", 12.32, 2], ["Card B", 3.77, 3], ["Card C", 8.57, 4], ["Card D", 13.95, 3], ["Card E", 5.71, 1]]],
    ["S5", "Italy", [["Card B", 3.72, 2], ["Card C", 4.69, 1], ["Card D", 12.45, 4], ["Card E", 4.68, 1]]], ["S6", "Italy", [["Card D", 17.82, 1], ["Card E", 5.78, 4]]],
    ["S7", "Germany", [["Card B", 3.58, 1], ["Card C", 5.87, 2], ["Card E", 3.99, 4], ["Card F", 12.83, 3]]]]]
];
await test("cards wanted several times: finds the cheaper plan the search misses", () => {
  for (const [searched, cheapest, wants, shops] of MISSED) {
    const sellers = order(wants, shops), groups = buildOfferGroups(sellers), plan = optimizeCart(sellers, groups);
    const [{ result, proven }] = solve(sellers, groups, { rows: 1, start: plan.allocations });
    assert.deepEqual([round(result.selectedTotal), proven], [cheapest, true]);
    assert.equal(copiesOf(result), Object.values(wants).reduce((sum, copies) => sum + copies, 0));
    assert.ok(plan.selectedTotal >= result.selectedTotal && plan.selectedTotal <= searched + 0.005, "a better search is welcome, a worse one is not");
  }
});

await test("random orders: every row is the cheapest of all plans, and always proven", () => {
  const next = random(2512), whole = (limit) => Math.floor(next() * limit);
  let tried = 0, rows = 0, severalCopies = 0;
  while (tried < 60) {
    const cards = Array.from({ length: 2 + whole(3) }, (_, index) => ({ name: `Card ${index}`, price: 0.3 + next() * next() * 60, want: 1 + whole(3) }));
    const sellers = order(Object.fromEntries(cards.map(({ name, want }) => [name, want])), Array.from({ length: 3 + whole(4) }, (_, index) => [`S${index}`, ["Germany", "Germany", "France", "Italy", "Spain"][whole(5)],
      cards.filter(() => next() < 0.7).map(({ name, price }) => [name, round(price * (0.7 + next() * 0.7)), 1 + whole(3)])]).filter(([, , items]) => items.length));
    const groups = buildOfferGroups(sellers), problem = planProblem(sellers, groups);
    // Only the copies of cards that somebody holds are wanted, but there may be too few of them.
    const lowest = everyPlan(problem, sellers);
    if (!lowest?.size) { assert.deepEqual(lowest ? solve(sellers, groups).filter(({ result }) => result) : [], []); continue; }
    tried += 1;
    severalCopies += cards.some(({ want }) => want > 1);
    for (const { result, proven, atMost } of solve(sellers, groups, { rows: 9 })) {
      assert.ok(proven);
      assert.equal(Number.isFinite(lowestOf(lowest, atMost)), result !== null, `a plan with at most ${atMost} shipments`);
      if (!result) continue;
      rows += 1;
      near(result.selectedTotal, lowestOf(lowest, atMost), `at most ${atMost} shipments`);
      assert.ok(atMost === null || result.usedSellers.length <= atMost);
    }
  }
  assert.ok(rows > 100 && severalCopies > 40, `${rows} rows, ${severalCopies} orders with several copies`);
});

await test("a chosen offer stays, and excluded versions stay out", () => {
  const [, , wants, shops] = MISSED[0], sellers = order(wants, shops), groups = buildOfferGroups(sellers);
  const demandIndex = groups.findIndex((group) => group.cardName === "Card D"), free = solve(sellers, groups, { rows: 1 })[0].result;
  const allows = (offer, index) => index !== groups.findIndex((group) => group.cardName === "Card C") || offer.sellerIndex === 5;
  const { result, proven } = solve(sellers, groups, { rows: 1, allows })[0];
  assert.ok(proven && result.selectedTotal > free.selectedTotal);
  assert.deepEqual(result.selectedOffers.filter((offer) => offer.cardName === "Card C").map((offer) => offer.sellerName ?? sellers[offer.sellerIndex].sellerName), ["S5"]);
  assert.deepEqual(solve(sellers, groups, { allows: (offer, index) => index !== demandIndex || offer.sellerIndex === 2 }), [], "too few copies: no answer, not a partial plan");
});

await test("a number of shipments beyond the first rows is looked for as well", () => {
  const [, , wants, shops] = MISSED[1], sellers = order(wants, shops), groups = buildOfferGroups(sellers);
  const all = solve(sellers, groups, { rows: 9 }).filter(({ result }) => result), fewest = all.at(-1).result.usedSellers.length;
  const rows = solve(sellers, groups, { rows: 1, atMost: fewest });
  assert.deepEqual(rows.map(({ atMost }) => atMost), [null, fewest]);
  near(rows[1].result.selectedTotal, all.at(-1).result.selectedTotal, "the same plan");
});

await test("out of time: nothing is called proven, and nothing is lost", () => {
  const [, , wants, shops] = MISSED[0], sellers = order(wants, shops), groups = buildOfferGroups(sellers), plan = optimizeCart(sellers, groups);
  assert.deepEqual(solve(sellers, groups, { secondsInAll: 0 }), []);
  const rows = solve(sellers, groups, { rows: 1, start: plan.allocations, seconds: 1e-6, clock: () => 0 });
  for (const { result, proven } of rows) assert.ok(!proven && (!result || result.selectedTotal <= plan.selectedTotal + 0.005));
});

await test("the real carts: the September and December plans are the cheapest", async () => {
  for (const [prepare, total] of [[september, 211.69], [decemberCart, null], [stocked, null]]) {
    await prepare();
    const plan = runPlanOptimization(), { sellers, every, context } = planChoicesInput();
    const [{ result, proven }] = solve(sellers, every, { rows: 1, start: plan.allocations, wanted: context.desiredQuantityByCard });
    assert.ok(proven);
    near(result.selectedTotal, plan.selectedTotal, "the plan of the search");
    if (total) near(result.selectedTotal, total, "September");
  }
});

await test("copies already in the cart stay where they are", () => {
  stocked();
  const offers = runPlanOptimization().selectedOffers, dear = offers.filter((offer) => Number.isInteger(offer.itemIndex)).slice(0, 2);
  const seller = (offer) => state.parsed.sellers[offer.sellerIndex].sellerName;
  setPlanHold({ at: new Date().toISOString(), limits: [], inCart: [], added: [], kept: dear.map((offer) => ({ demand: groupOf(offer), quantity: offer.requiredQuantity, sellerIndex: offer.sellerIndex, sellerName: seller(offer), itemIndex: offer.itemIndex, articleId: String(offer.articleId), offer, seller: null })) });
  try {
    const plan = runPlanOptimization(), { sellers, every, context } = planChoicesInput();
    const [{ result, proven }] = solve(sellers, every, { rows: 1, wanted: context.desiredQuantityByCard });
    assert.ok(proven && result.selectedTotal <= plan.selectedTotal + 0.005);
    for (const offer of dear) assert.ok(result.selectedOffers.find((one) => one.sellerIndex === offer.sellerIndex && one.itemIndex === offer.itemIndex)?.requiredQuantity >= offer.requiredQuantity, `${offer.cardName} stays`);
  } finally { setPlanHold(null); }
});
function groupOf(offer) { return buildOfferGroups(state.parsed.sellers).find((group) => group.offers.some((one) => one.sellerIndex === offer.sellerIndex && one.itemIndex === offer.itemIndex)).cardName; }

finish("against every plan of 60 orders, two orders the search misses, limits, chosen offers, held copies, real carts");
