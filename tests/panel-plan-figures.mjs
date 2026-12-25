// The figure beside a swap against what the total then does, for many swaps in a row.
import assert from "node:assert/strict";
import { changeText } from "../src/panel-plan-choices.mjs?v=20261225y2";
import { state, suite } from "./helpers/december.mjs";
import { copies, panel, ready, september, stocked, total } from "./helpers/plan-choices.mjs";

const { test, finish } = suite("panel-plan-figures");
function random(seed) { return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }

await test("the figure beside a swap is never lower than what the total then rises by", async () => {
  const next = random(20261225);
  let swaps = 0, saved = 0;
  for (const [prepare, level, times] of [[september, null, 1], [september, 12, 1], [stocked, null, 5], [stocked, 1, 5]]) {
    for (let time = 0; time < times; time += 1) {
      await prepare();
      const one = panel();
      let view = one.settle();
      if (level) { await one.choices.choose(level === 1 ? view.rows.at(-1)?.parcels : level); view = one.settle(); }
      for (let step = 0; step < 3; step += 1) {
        if (step) view = one.settle();
        const list = ready(view).filter(({ chosen }) => !chosen);
        if (!list.length) break;
        const offer = list[Math.floor(next() * list.length)], before = state.optimizationResult;
        view = await one.done(one.choices.swap(offer.id));
        const rise = state.optimizationResult.selectedTotal - before.selectedTotal;
        assert.ok(rise <= offer.figure.extra + 0.0051, `${offer.demand}: ${rise} after a figure of ${offer.figure.extra}`);
        if (one.choices.saved().parcels) assert.ok(state.optimizationResult.usedSellers.length <= Math.max(one.choices.saved().parcels, offer.figure.parcels), "the chosen number of shipments stays");
        assert.equal(copies(state.optimizationResult), copies(before), "wanted copies");
        assert.ok(state.optimizationResult.selectedOffers.every((entry) => entry.requiredQuantity <= entry.quantity), "stock");
        assert.ok(state.optimizationResult.allocations.some((entry) => entry.sellerIndex === offer.offer.sellerIndex), "the chosen seller is in the plan");
        assert.equal(one.toasts.at(-1), changeText(before, state.optimizationResult));
        swaps += 1;
        if (offer.figure.parcelChange < 0) saved += 1;
      }
    }
  }
  assert.ok(swaps >= 20 && saved > 0, `${swaps} swaps, ${saved} of them save a shipment`);
});

finish("never lower than the real rise");
