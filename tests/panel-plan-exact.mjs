// The exact calculation on the Plan screen: a cheaper plan takes the place of the search's one, the screen says
// when it is proven, choices and confirmed plans are respected, and without a worker everything stays as it was.
import assert from "node:assert/strict";
import { createExactRunner } from "../src/exact-runner.mjs?v=20261230a1";
import { drawPlanStep, planStepModel } from "../src/panel-step-plan.mjs?v=20261230a1";
import { state, suite } from "./helpers/december.mjs";
import { exactInPage, missed } from "./helpers/exact.mjs";
import { fakeDocument } from "./helpers/fake-dom.mjs";
import { decemberCart, panel, ready, rowsOf, september, stocked, total } from "./helpers/plan-choices.mjs";

const { test, finish } = suite("panel-plan-exact");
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
  exact.start = ({ job, onRow, onEnd }) => { if (!job.figures) exact.queue = [() => { onRow({ result: null, proven: false, atMost: null }); onEnd(); }]; };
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
  const root = document.createElement("div");
  const text = () => {
    drawPlanStep(root, planStepModel({ parsed: state.parsed, result: state.optimizationResult, choices: one.choices.view() }), () => {});
    return root.text;
  };
  one.settle();
  text(); // "estimate" opens the sums and what was checked
  await root.querySelectorAll("button").find((node) => node.dataset.key === "plan-sums").fire("click");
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
