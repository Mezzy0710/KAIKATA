// The exact calculation on the Plan screen: a cheaper plan takes the place of the search's one, the screen says
// when it is proven, choices and confirmed plans are respected, and without a worker everything stays as it was.
import assert from "node:assert/strict";
import { createExactRunner } from "../src/exact-runner.mjs?v=20261225z3";
import { drawPlanStep, planStepModel } from "../src/panel-step-plan.mjs?v=20261225z3";
import { state, suite } from "./helpers/december.mjs";
import { exactInPage, order } from "./helpers/exact.mjs";
import { fakeDocument } from "./helpers/fake-dom.mjs";
import { decemberCart, panel, ready, rowsOf, september, stocked, total } from "./helpers/plan-choices.mjs";

const { test, finish } = suite("panel-plan-exact");
// 151.04 for the search, 147.09 at best (tests/exact-plan.mjs).
const missed = () => order({ "Card A": 4, "Card B": 2, "Card C": 3, "Card D": 3, "Card E": 2, "Card F": 2 }, [
  ["S0", "Spain", [["Card B", 9.87, 1], ["Card E", 0.4, 3]]], ["S1", "France", [["Card A", 8.07, 3], ["Card B", 8.54, 2], ["Card C", 5.24, 4], ["Card F", 2.12, 4]]],
  ["S2", "Spain", [["Card A", 5.36, 4], ["Card B", 11.41, 1], ["Card C", 5.06, 3], ["Card D", 23.89, 1], ["Card E", 0.44, 3], ["Card F", 2.54, 4]]],
  ["S3", "Italy", [["Card B", 9.13, 4], ["Card C", 4.02, 3], ["Card E", 0.61, 1], ["Card F", 1.84, 4]]], ["S4", "France", [["Card B", 9.28, 4], ["Card E", 0.38, 4], ["Card F", 1.31, 1]]],
  ["S5", "Germany", [["Card B", 11.08, 1], ["Card C", 6.47, 4], ["Card D", 19.29, 1], ["Card E", 0.54, 1], ["Card F", 1.46, 2]]],
  ["S6", "Germany", [["Card A", 6.31, 2], ["Card B", 11.01, 1], ["Card C", 5.41, 1], ["Card D", 26, 1], ["Card E", 0.64, 1], ["Card F", 2.01, 3]]]]);

await test("the cheaper plan replaces the one on screen, which is then proven", () => {
  missed();
  const exact = exactInPage(), one = panel({ exact });
  assert.ok(total() > 147.1, "the search misses it");
  assert.equal(one.choices.view().proof, "checking");
  exact.drain();
  one.choices.sync();
  assert.deepEqual([total(), one.choices.view().proof, one.choices.view().searching], [147.09, "proven", false], "also before the search has ended");
  const view = one.settle();
  assert.deepEqual([total(), view.proof, view.rows[0].text, view.rows[0].selected], [147.09, "proven", "cheapest", true]);
  assert.deepEqual(one.toasts, [], "nobody pressed anything: no message");
  const saved = one.choices.saved();
  assert.ok(saved.plan.length, "the plan is there again after a reload, before anything is calculated");
  panel({ saved });
  assert.equal(total(), 147.09);
});

await test("rows for fewer shipments: chosen ones are proven for their number", async () => {
  missed();
  const exact = exactInPage(), one = panel({ exact });
  one.settle(); exact.drain();
  const [first, second] = one.settle().rows;
  await one.choices.choose(second.parcels);
  exact.drain();
  assert.deepEqual([one.settle().rows.find(({ selected }) => selected).parcels, one.choices.view().proof], [second.parcels, "proven"]);
  assert.ok(second.parcels < first.parcels && total() > 147.09);
});

await test("a real cart keeps its plan and its rows", async () => {
  await september();
  const exact = exactInPage(), one = panel({ exact });
  one.settle(); exact.drain();
  const view = one.settle();
  assert.deepEqual([rowsOf(view), total(), view.proof], [["13 cheapest *", "12 +€3.00", "11 +€24.24"], 211.69, "proven"]);
  assert.equal(exact.queue.length, 0);
  assert.equal(exact.jobs.length, 1, "calculated once");
});

await test("a swap: the choice is calculated with, and the earlier calculation is ended", async () => {
  stocked();
  const exact = exactInPage(), one = panel({ exact });
  const chosen = ready(one.settle()).find(({ offer }) => offer.articleId === "7010");
  await one.done(one.choices.swap(chosen.id));
  one.settle(); exact.drain(); one.settle(); exact.drain();
  const last = exact.jobs.filter(({ locks }) => locks.length);
  assert.deepEqual([last.length, last[0].locks[0].other.offer.articleId], [1, "7010"]);
  assert.ok(state.optimizationResult.selectedOffers.some((offer) => offer.articleId === "7010"), "the chosen offer stays");
  assert.equal(one.settle().proof, "proven");
});

await test("a confirmed plan is never replaced", () => {
  missed();
  const exact = exactInPage(), one = panel({ exact }), before = total();
  one.fixed = true;
  exact.drain(); one.settle();
  assert.equal(total(), before);
  assert.notEqual(one.choices.view().proof, "proven", "and not called the cheapest");
});

await test("a new run ends the old calculation; its late answer counts for nothing", () => {
  missed();
  const exact = exactInPage(), one = panel({ exact }), [old] = exact.queue;
  decemberCart();
  one.rerun();
  const now = total();
  old();
  one.choices.sync();
  assert.equal(total(), now);
  assert.equal(one.choices.view().proof, "checking");
});

await test("no answer in time: the plan of the search stays, without a claim", () => {
  missed();
  const exact = exactInPage(), before = panel({ exact });
  exact.start = ({ onRow, onEnd }) => { exact.queue = [() => { onRow({ result: null, proven: false, atMost: null }); onEnd(); }]; };
  before.rerun();
  exact.drain();
  const view = before.settle();
  assert.deepEqual([view.proof, view.waiting, view.searching], [null, false, false]);
  assert.equal(exact.queue.length, 0, "and it is not tried again and again");
});

await test("the screen: checking, proven, nothing", async () => {
  fakeDocument();
  missed();
  const exact = exactInPage(), one = panel({ exact });
  const text = () => {
    const root = document.createElement("div");
    drawPlanStep(root, planStepModel({ parsed: state.parsed, result: state.optimizationResult, choices: one.choices.view() }), () => {});
    return root.text;
  };
  one.settle();
  assert.match(text(), /Checking whether a cheaper plan exists…/);
  exact.drain(); one.settle();
  assert.match(text(), /Checked: no cheaper plan with these offers/);
  const fewer = one.choices.view().rows[1].parcels;
  await one.choices.choose(fewer); exact.drain(); one.settle();
  assert.match(text(), new RegExp(`Checked: no cheaper plan with ${fewer} shipments`));
  exact.working = false; one.rerun(); one.settle();
  assert.doesNotMatch(text(), /cheaper plan/);
});

await test("the runner: one worker per calculation, ended with it, and off after a failure", () => {
  const workers = [];
  class Worker {
    constructor(url) { this.url = String(url); this.listeners = {}; workers.push(this); }
    addEventListener(name, listener) { this.listeners[name] = listener; }
    postMessage(message) { this.sent = message; }
    terminate() { this.ended = true; }
    say(data) { this.listeners.message({ data }); }
  }
  const seen = [], runner = createExactRunner({ Worker }), start = (name) => runner.start({ input: 1, job: name, onRow: (row) => seen.push([name, row]), onEnd: () => seen.push([name, "end"]) });
  start("a"); start("b");
  assert.match(workers[1].url, /exact-worker\.mjs\?v=/);
  assert.deepEqual([workers[0].ended, workers[1].ended, workers[1].sent], [true, undefined, { input: 1, job: "b" }]);
  workers[0].say({ type: "row", proven: true });
  workers[1].say({ type: "row", proven: true });
  workers[1].say({ type: "end" });
  assert.deepEqual([seen, workers[1].ended], [[["b", { proven: true }], ["b", "end"]], true]);
  assert.equal(createExactRunner({ Worker: undefined }).available(), false);
  const warn = console.warn;
  console.warn = () => {};
  start("c"); workers[2].say({ type: "failed", error: "no WebAssembly" });
  console.warn = warn;
  assert.deepEqual([seen.at(-1), workers[2].ended, runner.available()], [["c", "end"], true, false]);
});

finish("cheaper plan, rows, choices, confirmed plan, new run, time limit, screen, worker");
