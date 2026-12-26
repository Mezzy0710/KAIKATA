// A Wizard plan that keeps no seller of the Wizard result: its totals are still an estimate.
import assert from "node:assert/strict";
import { capture, itemsOf, state, stockRow, suite, withStock, wizardResult, cartResult } from "./helpers/december.mjs";
import { describeCandidateImpact, headlineText } from "../src/candidate-impact.mjs?v=20261227c1";

const { test, finish } = suite("stock-estimate-labels");
// One new seller has every card, far cheaper than anyone in the result.
const newSeller = () => capture("FreshSeller", itemsOf(state.parsed).map((entry, index) => stockRow(entry, { idArticle: String(9000 + index), price: 0.02 })));

await test("a Wizard plan with only new sellers is labelled as an estimate", () => {
  wizardResult();
  const { result, impact } = withStock([newSeller()]);
  assert.equal(impact.state, "improved");
  assert.deepEqual(result.usedSellers.map(({ seller }) => seller.sellerName), ["FreshSeller"], "no seller of the Wizard result is left");
  assert.equal(result.estimated, true);
  assert.equal(result.statusLabel, "Needs review");
  assert.ok(result.costNotes.some(note => /trustee fees are an estimate for every parcel/.test(note)));
  assert.match(headlineText(describeCandidateImpact(impact).headline), /\(estimate\)/);
  Object.assign(state, { optimizationResult: result, optimizationStale: false, candidateImpact: impact });
});

await test("a cart reports its fees, so its plan gets no estimate label", () => {
  cartResult();
  const { result } = withStock([newSeller()]);
  assert.deepEqual(result.usedSellers.map(({ seller }) => seller.sellerName), ["FreshSeller"]);
  assert.equal(result.estimated, false);
});

finish("Wizard plans without a Wizard seller, carts unchanged");
