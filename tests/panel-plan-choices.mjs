// The user's choices on the Plan screen (src/panel-plan-choices.mjs) with their engine: price against
// shipments, a new run, a confirmed plan, the worker, and what the screen shows of it.
import assert from "node:assert/strict";
import { currentPlanChoices, currentRunPlan, stockOutcomes } from "../src/candidates-flow.mjs?v=20261226p1";
import { MAX_ROWS, changeText, createPlanChoicesPanel, signedMoney } from "../src/panel-plan-choices.mjs?v=20261226p1";
import { drawPlanStep, planStepModel } from "../src/panel-step-plan.mjs?v=20261226p1";
import { createChoiceEngine, createChoiceRunner } from "../src/plan-choice-engine.mjs?v=20261226p1";
import { round, state, suite, wizardResult, capture, stockRow } from "./helpers/december.mjs";
import { fakeDocument } from "./helpers/fake-dom.mjs";
import { decemberCart, copies, panel, ready, rowsOf, september, stocked, total } from "./helpers/plan-choices.mjs";

const { test, finish } = suite("panel-plan-choices");
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 0.005, `${what}: ${actual}, expected ${expected}`);

await test("September: 13 cheapest, 12 +€3.00, 11 +€24.24, and the first row is the plan", async () => {
  await september();
  const one = panel();
  assert.deepEqual([one.choices.view().rows, one.choices.view().searching], [[], true], "nothing to choose until the search is done");
  const view = one.settle();
  assert.deepEqual(rowsOf(view), ["13 cheapest *", "12 +€3.00", "11 +€24.24"]);
  assert.deepEqual([total(), view.searching, view.own], [211.69, false, null]);
  assert.equal(one.choices.saved(), null, "nothing chosen, nothing saved");
  await one.choices.choose(12);
  assert.deepEqual(rowsOf(one.choices.view()), ["13 cheapest", "12 +€3.00 *", "11 +€24.24"]);
  assert.deepEqual([total(), state.optimizationResult.usedSellers.length], [214.69, 12]);
  assert.equal(one.toasts.at(-1), "Total +€3.00, 12 shipments instead of 13");
  await one.undo();
  assert.deepEqual([total(), one.choices.saved()], [211.69, null]);
});

await test("the search runs in small steps, and a new one ends the old one", async () => {
  await september();
  const one = panel();
  one.settle(30);
  assert.ok(one.choices.view().searching && one.queue.length === 1, "one step waits at a time");
  one.rerun(); // new stock, another quantity: the running search is about an old plan
  assert.ok(one.choices.view().searching);
  assert.equal(rowsOf(one.settle()).length, 3);
  assert.equal(one.queue.length, 0, "nothing goes on in the background");
  const posted = [];
  const engine = createChoiceEngine({ createChoices: () => ({ parcelSearch: ({ locks }) => { let left = 3; return { next: () => left-- > 0, outcome: () => ({ plans: locks }) }; } }), post: (message) => posted.push(message.id), schedule: (step) => one.queue.push(step), slice: 0 });
  engine.receive({ type: "run", run: 1, input: null });
  engine.receive({ type: "search", searches: [{ id: "old", locks: [], known: [] }] });
  one.queue.shift()(); one.queue.shift()();
  engine.receive({ type: "search", searches: [{ id: "new", locks: [], known: [] }, { id: "next", locks: [], known: [] }] });
  while (one.queue.length) one.queue.shift()();
  assert.deepEqual(posted, ["new", "next"]);
});

await test("a new run keeps the choices; an offer that is gone, sold or too old is dropped and named", async () => {
  stocked();
  const one = panel();
  const chosen = ready(one.settle()).find(({ offer }) => offer.articleId === "7010"); // Cavern of Souls at FreshSeller
  await one.done(one.choices.swap(chosen.id));
  const kept = total();
  state.candidateSellers = state.candidateSellers.map((entry) => ({ ...entry })); // read again, nothing new
  one.rerun();
  assert.deepEqual([one.choices.view().own.count, one.choices.view().waiting, total()], [1, false, kept]);
  one.settle();
  assert.equal(total(), kept);
  const saved = one.choices.saved();
  for (const change of [
    (entry) => ({ ...entry, offers: entry.offers.filter((offer) => offer.idArticle !== "7010") }), // sold
    (entry) => ({ ...entry, offers: entry.offers.map((offer) => (offer.idArticle === "7010" ? { ...offer, available: 0 } : offer)) }),
    null // a reload after more than 24 hours: the host no longer sends the reading
  ]) {
    stocked();
    state.candidateSellers = change ? state.candidateSellers.map(change) : [];
    const later = panel({ saved });
    assert.equal(later.toasts.length, 1);
    assert.match(later.toasts[0], /^Your choice for Cavern of Souls was dropped: the offer is sold, changed or was read more than 24 hours ago\.$/);
    assert.deepEqual([later.settle().own, later.choices.view().waiting, state.optimizationResult.selectedOffers.some((offer) => offer.articleId === "7010")], [null, false, false]);
    assert.equal(later.choices.saved(), null);
  }
});

await test("no choices for the moment are not lost choices", async () => {
  await september();
  const one = panel();
  await one.done(one.choices.swap(ready(one.settle())[0].id));
  const saved = one.choices.saved();
  state.optimizationStale = true; // stock is being read, or something else plans for now
  one.choices.sync();
  assert.deepEqual([one.choices.view(), one.toasts.filter((text) => /dropped/.test(text)), one.choices.saved()], [null, [], saved]);
});

await test("a confirmed plan is never replaced by itself, and a swap asks first", async () => {
  await september();
  const one = panel({ fixed: true });
  const plan = state.optimizationResult, view = one.settle();
  assert.equal(state.optimizationResult, plan);
  one.allow = false;
  await one.done(one.choices.swap(ready(view)[0].id));
  assert.deepEqual([one.asked, state.optimizationResult === plan, one.choices.saved()], [1, true, null]);
  one.allow = true;
  await one.choices.swap(ready(view)[0].id);
  assert.deepEqual([one.asked, one.settle().own.count], [2, 1]);
  await one.choices.choose(one.choices.view().rows.at(-1).parcels);
  assert.equal(one.asked, 2, "asked once");
});

await test("a better plan found by the search becomes the plan on screen, and survives a reload", async () => {
  await september();
  const one = panel();
  // The optimizer's own plan, made worse on purpose: its choices start from a plan with 11 shipments.
  const eleven = currentPlanChoices().parcelPlans().plans.at(-1).result, base = currentRunPlan();
  const worse = Object.assign(Object.create(null), eleven);
  const choices = { ...currentPlanChoices() };
  const other = createPlanChoicesPanel({
    read: () => ({ choices, base: worse, result: state.optimizationResult, fixed: false, ready: true, open: true }),
    adopt: (result) => (state.optimizationResult = result), changed: () => other.sync(), toast: (text) => one.toasts.push(text),
    createRunner: (onMessage) => { const engine = createChoiceEngine({ createChoices: () => choices, post: onMessage, schedule: (step) => one.queue.push(step), slice: 0 }); return { local: true, send: engine.receive }; }
  });
  one.queue.length = 0;
  other.sync();
  near(state.optimizationResult.selectedTotal, eleven.selectedTotal, "the run's plan first");
  one.settle();
  near(state.optimizationResult.selectedTotal, base.selectedTotal, "then the cheapest one");
  assert.ok(other.view().rows[0].selected, "the first row is the plan on screen");
  assert.ok(other.saved().plan.length > 10);
  assert.deepEqual([other.saved().parcels, other.saved().swaps, one.toasts], [null, [], []]);
});

await test("a chosen Wizard plan has the saving and the warnings of a normal run", async () => {
  stocked(wizardResult);
  const one = panel();
  const view = one.settle(), offer = ready(view).sort((a, b) => b.figure.extra - a.figure.extra)[0], before = state.optimizationResult;
  assert.ok(Number.isFinite(before.savings));
  await one.done(one.choices.swap(offer.id));
  const result = state.optimizationResult;
  near(result.savings, result.comparisonTotal - result.selectedTotal, "saving");
  near(result.comparisonTotal, before.comparisonTotal, "the same Wizard result to compare with");
  assert.ok(Array.isArray(result.unshownCopies) && result.estimated);
  const model = planStepModel({ parsed: state.parsed, result, choices: one.choices.view() });
  assert.ok(result.savings < 0 ? / more than now$/.test(model.saving.text) : / saved/.test(model.saving.text), model.saving.text);
});

await test("at most four choices, the chosen one always among them; texts", () => {
  assert.equal(MAX_ROWS, 4);
  assert.deepEqual([1.2, -0.4, 0.001].map(signedMoney), ["+€1.20", "−€0.40", "€0.00"]);
  const plan = (selectedTotal, parcels) => ({ selectedTotal, usedSellers: Array(parcels).fill({}) });
  assert.equal(changeText(plan(10, 8), plan(10.8, 7)), "Total +€0.80, 7 shipments instead of 8");
  assert.equal(changeText(plan(10, 1), plan(10, 1)), "Total unchanged, still 1 shipment");
});

await test("without a worker the same engine runs in the page, and a worker that fails is replaced", async () => {
  const messages = [];
  const local = createChoiceRunner((message) => messages.push(message), () => {}, { Worker: undefined });
  assert.equal(local.local, true);
  let failed = 0, listeners = {};
  class Broken { constructor(url, options) { assert.match(String(url), /plan-choice-worker\.mjs\?v=/); assert.equal(options.type, "module"); } addEventListener(type, run) { listeners[type] = run; } postMessage() {} terminate() { failed += 1; } }
  const warn = console.warn; console.warn = () => {};
  assert.equal(createChoiceRunner(() => {}, () => { failed += 1; }, { Worker: Broken }).local, false);
  listeners.error({ message: "blocked" });
  console.warn = warn;
  assert.equal(failed, 2);
  assert.equal(createChoiceRunner(() => {}, () => {}, { Worker: Broken }).local, true);
});

// ── on the screen ───────────────────────────────────────────────────────────────────────────
await test("the screen: choices, seller rows, Swap, Keep and Undo", async () => {
  fakeDocument();
  stocked();
  const one = panel(), actions = [], root = document.createElement("div");
  const draw = (extra = {}) => {
    const model = planStepModel({ parsed: state.parsed, result: state.optimizationResult, outcomes: stockOutcomes(), choices: one.choices.view(), ...extra });
    drawPlanStep(root, model, (action, detail) => actions.push([action, detail]));
    return model;
  };
  assert.equal(draw().dial.searching, true);
  assert.match(root.text, /Comparing price and shipments/);
  one.settle();
  const model = draw(), swaps = [...model.sellers.buy, ...model.sellers.rest, ...model.sellers.save].flatMap((seller) => seller.swaps);
  assert.ok(swaps.length >= 3 && swaps.every((line) => line.action === "swap" && /^(up to )?[+−]?€/.test(line.change)));
  assert.equal(root.querySelectorAll("button").filter((node) => node.dataset.key?.startsWith("shipments-")).length, model.dial.rows.length);
  const button = root.querySelectorAll("button").find((node) => node.dataset.key === `use-${swaps[0].key}`);
  assert.match(button.attributes["aria-label"], /^Swap .+ from here for €[\d.]+, total (up to )?[+−]?€[\d.]+$/);
  await button.fire("click");
  assert.deepEqual(actions, [["swap", { id: swaps[0].id }]]);
  await one.done(one.choices.swap(swaps[0].id));
  const after = draw(), lines = [...after.sellers.buy].flatMap((seller) => seller.planned).filter((line) => line.action === "undo");
  assert.equal(lines.length, 1);
  assert.match(root.text, /1 choice of yours/);
  assert.ok(model.sellers.gone.length && model.sellers.gone.every((seller) => /^(up to )?\+€/.test(seller.total)), 'closed rows say what keeping the seller costs');
  // The seller it came from can be kept, at a cost that stands on the closed row.
  const keep = [...after.sellers.buy, ...after.sellers.gone].flatMap((seller) => seller.swaps).filter((line) => line.inCart);
  assert.ok(keep.length >= 1 && root.text.includes("Keep"));
  for (const seller of after.sellers.gone) assert.match(seller.total, /^((up to )?[+−]?€[\d.]+)?$/);
  // Nothing can be used while a choice is still being worked out.
  assert.equal(planStepModel({ parsed: state.parsed, result: state.optimizationResult, choices: { waiting: true, rows: [], offers: [], chosen: [], own: null } }).primary.disabled, true);
});

await test("an offer without enough copies says so and has no button", async () => {
  decemberCart();
  const swamp = state.parsed.sellers.flatMap((seller) => seller.items.map((item) => ({ seller, item }))).find(({ item }) => item.quantity > 2);
  state.candidateSellers = [capture("FreshSeller", [stockRow(swamp, { idArticle: "7100", price: round(swamp.item.price + 0.5), available: 2 }), stockRow(swamp, { idArticle: "7101", price: round(swamp.item.price + 0.6), available: 40 }), stockRow(swamp, { idArticle: "7102", price: round(swamp.item.price + 0.7), available: 40 })])];
  const one = panel();
  one.settle();
  const model = planStepModel({ parsed: state.parsed, result: state.optimizationResult, outcomes: stockOutcomes(), choices: one.choices.view() });
  const [line] = [...model.sellers.rest, ...model.sellers.save, ...model.sellers.buy].find((seller) => seller.name === "FreshSeller").swaps;
  assert.deepEqual([line.action, line.more.map((entry) => [entry.action, entry.reason])], ["swap", [["swap", ""], ["", `Only 2 of ${line.quantity} available`]]], "one line per card, the usable cheapest first");
});

finish("shipments, new runs, lost offers, confirmed plans, Wizard savings, worker, screen");
