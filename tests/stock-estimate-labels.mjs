// A Wizard plan that keeps no seller of the Wizard result: its totals are still an estimate.
import assert from "node:assert/strict";
import { capture, itemsOf, state, stockRow, suite, withStock, wizardResult, cartResult } from "./helpers/december.mjs";
import { describeCandidateImpact, headlineText } from "../src/candidate-impact.mjs?v=20261225z2";
import { buildBuyingPlanText } from "../src/plan-confirm.mjs?v=20261225z2";
import { stepSummary } from "../src/panel-steps.mjs?v=20261225z2";
import { optimizationSummaryTemplate, resultSummaryTemplate } from "../src/view-results.mjs?v=20261225z2";
import { sellerPlanTemplate } from "../src/view-seller-plan.mjs?v=20261225z2";

const { test, finish } = suite("stock-estimate-labels");
// One new seller has every card, far cheaper than anyone in the result.
const newSeller = () => capture("FreshSeller", itemsOf(state.parsed).map((entry, index) => stockRow(entry, { idArticle: String(9000 + index), price: 0.02 })));

await test("a Wizard plan with only new sellers is labelled as an estimate everywhere", () => {
  wizardResult();
  const { result, impact } = withStock([newSeller()]);
  assert.equal(impact.state, "improved");
  assert.deepEqual(result.usedSellers.map(({ seller }) => seller.sellerName), ["FreshSeller"], "no seller of the Wizard result is left");
  assert.equal(result.estimated, true);
  assert.equal(result.statusLabel, "Needs review");
  assert.ok(result.costNotes.some(note => /trustee fees are an estimate for every parcel/.test(note)));
  assert.match(headlineText(describeCandidateImpact(impact).headline), /\(estimate\)/);
  assert.match(resultSummaryTemplate(result), /Total cost \(estimate\)/);
  assert.match(optimizationSummaryTemplate(result), /Fees \/ trustee<\/span>\s*<strong>Estimated /);
  assert.match(buildBuyingPlanText(result), /Trustee: EUR \d+\.\d\d \(estimate\)/);
  Object.assign(state, { optimizationResult: result, optimizationStale: false, candidateImpact: impact });
  const { seller, sellerIndex } = result.usedSellers[0];
  assert.match(sellerPlanTemplate(seller, sellerIndex, 1, result.selectedOffers, result.sellerCosts[0]), /\d\.\d\d \(estimate\)/);
  assert.match(stepSummary("plan", state), /saves €\d+\.\d\d \(estimate\)/);
});

await test("a cart reports its fees, so its plan gets no estimate label", () => {
  cartResult();
  const { result } = withStock([newSeller()]);
  assert.deepEqual(result.usedSellers.map(({ seller }) => seller.sellerName), ["FreshSeller"]);
  assert.equal(result.estimated, false);
  assert.doesNotMatch(buildBuyingPlanText(result), /estimate/);
});

finish("Wizard plans without a Wizard seller, carts unchanged");
