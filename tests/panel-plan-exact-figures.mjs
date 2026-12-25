// The figures beside the offers of the Plan screen, once the exact calculation has answered: each is what the
// press does (src/panel-plan-choices.mjs, exactFigures in src/exact-plan.mjs).
import assert from "node:assert/strict";
import { planStepModel } from "../src/panel-step-plan.mjs?v=20261225z6";
import { round, state, suite } from "./helpers/december.mjs";
import { exactInPage, missed } from "./helpers/exact.mjs";
import { fakeDocument } from "./helpers/fake-dom.mjs";
import { panel, ready, stocked, total } from "./helpers/plan-choices.mjs";

const { test, finish } = suite("panel-plan-exact-figures");
await test("a calculated figure is what the press does, at once and after every calculation", async () => {
  for (const [prepare, fewer] of [[missed, false], [missed, true], [stocked, false]]) {
    prepare();
    const exact = exactInPage(), one = panel({ exact });
    one.settle(); exact.drain(); one.settle();
    if (fewer) { await one.choices.choose(one.choices.view().rows[1].parcels); one.settle(); exact.drain(); one.settle(); }
    const first = ready(one.settle()), before = total();
    assert.ok(first.length && first.every(({ figure }) => !figure.exact));
    exact.drainFigures();
    const known = new Map(first.map(({ id, figure }) => [id, figure.extra])), then = ready(one.settle());
    assert.ok(then.every(({ id, figure }) => figure.exact && figure.extra <= known.get(id) + 0.005), "never above the first figure");
    if (prepare === missed) assert.ok(then.some(({ id, figure }) => figure.extra < known.get(id) - 0.5), "the first figures were too high");
    for (const { id, figure } of then.filter((_, index) => index % Math.ceil(then.length / 2) === 0)) {
      await one.choices.swap(id);
      assert.equal(total(), round(before + figure.extra), "at once");
      one.settle(); exact.drain(); one.settle(); exact.drain(); one.settle();
      assert.equal(total(), round(before + figure.extra), "and nothing cheaper is found later");
      assert.equal(state.optimizationResult.usedSellers.length, figure.parcels);
      one.undo(); await new Promise((done) => setTimeout(done)); one.settle(); exact.drain(); one.settle(); exact.drainFigures(); one.settle();
      assert.equal(total(), before);
    }
  }
});

await test("a figure that is not calculated to the end says so", () => {
  missed();
  fakeDocument();
  const exact = exactInPage(), one = panel({ exact });
  one.settle(); exact.drain();
  const texts = () => planStepModel({ parsed: state.parsed, result: state.optimizationResult, choices: one.settle() }).sellers.buy.flatMap(({ swaps }) => swaps).map(({ change }) => change).filter(Boolean);
  assert.ok(texts().length && texts().every((text) => /^up to \+€|^(−€[\d.]+ or more|€0.00 or less)$/.test(text)), texts().join());
  exact.drainFigures();
  assert.ok(texts().every((text) => /^[+−]?€[\d.]+$/.test(text)), texts().join());
});

await test("figures of the sellers the user opens come first, and a new plan ends the calculation", async () => {
  stocked();
  const exact = exactInPage(), one = panel({ exact }), jobs = [], { start } = exact;
  exact.start = (call) => { if (call.job.figures) jobs.push(call.job); return start(call); };
  one.settle(); exact.drain(); one.settle();
  one.choices.setOpened(["FreshSeller"]);
  const { urgent, figures } = jobs.at(-1);
  assert.ok(urgent > 0 && figures.slice(0, urgent).every(({ other }) => other.offer.sellerName === "FreshSeller"));
  assert.ok(figures.slice(urgent).every(({ other }) => other.offer.sellerName !== "FreshSeller"));
  const [old] = exact.figures;
  await one.done(one.choices.swap(ready(one.choices.view())[0].id));
  one.settle();
  const now = total();
  old(); one.settle();
  assert.equal(total(), now);
});

finish("the figure is what the press does, first figures are marked, opened sellers first");
