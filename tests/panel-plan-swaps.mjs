// Swap, Undo and a reload on the Plan screen (src/panel-plan-choices.mjs, swapCard and planFrom).
import assert from "node:assert/strict";
import { currentPlanChoices, currentRunPlan, runPlanOptimization } from "../src/candidates-flow.mjs?v=20261225z1";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261225z1";
import { listingKey } from "../src/plan-choices.mjs?v=20261225z1";
import { round, state, suite } from "./helpers/december.mjs";
import { articlesOf, copies, panel, ready, september, stocked, total } from "./helpers/plan-choices.mjs";

const { test, finish } = suite("panel-plan-swaps");
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 0.005, `${what}: ${actual}, expected ${expected}`);

await test("choose 12, swap a card, reload, confirm: the plan on screen, with its articles, copies and total", async () => {
  await september();
  const one = panel();
  one.settle();
  await one.choices.choose(12);
  const view = one.settle(), offer = ready(view).filter(({ figure }) => figure.parcels <= 12 && figure.extra > 0.3).sort((a, b) => a.figure.extra - b.figure.extra)[0];
  assert.ok(offer);
  const before = total();
  const after = await one.done(one.choices.swap(offer.id));
  assert.ok(total() <= round(before + offer.figure.extra), `${total()} is not above ${before} + ${offer.figure.extra}`);
  assert.ok(state.optimizationResult.usedSellers.length <= 12);
  assert.equal(after.own.count, 1);
  const wanted = Object.values(state.desiredQuantityByCard).reduce((sum, count) => sum + count, 0);
  assert.equal(copies(state.optimizationResult), wanted);
  const shown = { total: total(), articles: articlesOf(state.optimizationResult) }, saved = one.choices.saved();
  assert.deepEqual([saved.parcels, saved.swaps.length, saved.swaps[0].card], [12, 1, offer.demand]);

  await september();
  const again = panel({ saved, ready: false });
  assert.equal(again.choices.view().waiting, true, "nothing can be confirmed until the stock is back");
  assert.deepEqual(again.choices.saved(), saved, "and the choices stay saved");
  again.ready = true;
  again.choices.sync();
  assert.deepEqual({ total: total(), articles: articlesOf(state.optimizationResult) }, shown, "at once, without a search");
  assert.equal(again.choices.view().waiting, false);
  again.settle();
  assert.deepEqual({ total: total(), articles: articlesOf(state.optimizationResult) }, shown, "and after it");
  assert.deepEqual(again.toasts, []);
  const plan = await buildConfirmedPlan(state.parsed, state.optimizationResult);
  near(plan.totals.selectedTotal, shown.total, "confirmed total");
  assert.deepEqual(plan.rows.filter((row) => row.selectedQuantity).map((row) => `${state.parsed.sellers[row.sellerIndex].sellerName}|${row.articleId || row.itemIndex}|${row.selectedQuantity}`).sort(), shown.articles);
});

await test("the calculation behind a swap keeps every choice and copy, and a plan is found again by its listings", async () => {
  stocked();
  runPlanOptimization();
  const choices = currentPlanChoices(), plan = currentRunPlan(), [first, second] = choices.cards().filter((card) => card.others.length);
  const locks = [{ card: second, other: second.others[0] }], from = choices.swapCard(second, second.others[0]).result;
  const alone = choices.switchCard(first, first.others[0], { from }), effect = choices.swapCard(first, first.others[0], { from, locks });
  assert.equal(effect.state, "ready");
  assert.ok(effect.total <= alone.total + 0.005, "moving the other cards too is never dearer than leaving them");
  for (const { card, other } of [...locks, { card: first, other: first.others[0] }]) {
    const used = effect.result.allocations.filter((entry) => entry.demandIndex === card.demandIndex);
    assert.deepEqual([...new Set(used.map(listingKey))], [listingKey(other.offer)], `${card.demand} stays at the chosen offer`);
  }
  for (const { result } of choices.parcelPlans({ locks, known: [plan] }).plans) {
    assert.ok(result.allocations.filter((entry) => entry.demandIndex === second.demandIndex).every((entry) => listingKey(entry) === listingKey(second.others[0].offer)), "a known plan without the choice is not an answer");
  }
  assert.equal(copies(effect.result), copies(plan));
  near(effect.extra, effect.total - from.selectedTotal, "the figure compares with the plan it was asked for");
  const keys = new Set(effect.result.allocations.map(listingKey));
  assert.deepEqual(articlesOf(choices.planFrom(keys)), articlesOf(effect.result));
  assert.equal(choices.planFrom(new Set([...keys].slice(1))), null, "one listing is gone: no plan with missing copies");
});

await test("undo of one choice and of all of them returns to the earlier total to the cent", async () => {
  await september();
  const one = panel();
  const first = one.settle(), base = total();
  const pickAt = (view, skip) => ready(view).filter(({ figure, demand }) => figure.extra > 0.2 && demand !== skip).sort((a, b) => a.figure.extra - b.figure.extra)[0];
  const a = pickAt(first);
  await one.choices.swap(a.id);
  const middle = one.settle(), afterA = total();
  assert.equal(middle.own.above, `€${round(afterA - base).toFixed(2)} above the cheapest`);
  const b = pickAt(middle, a.demand);
  await one.choices.swap(b.id);
  assert.equal(one.settle().own.count, 2);
  await one.done(one.choices.undo(b.demand));
  assert.equal(total(), afterA);
  await one.done(one.choices.swap(pickAt(one.settle(), a.demand).id));
  await one.done(one.undo()); // the toast
  assert.equal(total(), afterA);
  await one.choices.undoAll();
  assert.deepEqual([one.settle().own, total(), one.choices.saved()], [null, base, null]);
});

await test("undo while a level is chosen returns to that level, also when the swap needed another shipment", async () => {
  await september();
  const one = panel();
  one.settle();
  await one.choices.choose(11);
  const view = one.settle(), before = total();
  assert.ok(ready(view).every(({ figure }) => Number.isInteger(figure.parcels)));
  const more = ready(view).find(({ figure }) => figure.parcels > 11) || ready(view)[0];
  await one.done(one.choices.swap(more.id));
  await one.done(one.choices.undo(more.demand));
  assert.deepEqual([total(), state.optimizationResult.usedSellers.length], [before, 11]);
});

finish("choose, swap, undo, reload, confirm");
