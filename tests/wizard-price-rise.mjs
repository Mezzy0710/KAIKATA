// A Wizard order whose cards got dearer or cheaper since: the same order costs the same on both sides of the
// comparison, because the trustee fee and the shipping method follow the price on both.
import assert from "node:assert/strict";
import { applyWantsCapture } from "../src/candidates-flow.mjs?v=20261227d1";
import { buildShippingIndex } from "../src/parser.mjs?v=20261227d1";
import { planStepModel } from "../src/panel-step-plan.mjs?v=20261227d1";
import { estimateCurrentTotal } from "../src/seller-cost.mjs?v=20261227d1";
import { bestSingleResult } from "../src/wizard-results.mjs?v=20261227d1";
import { fullStock, listData, plain, round, state, suite, withStock, wizardData, wizardResult } from "./helpers/december.mjs";

console.info = () => {};
const { test, finish } = suite("wizard-price-rise");
const order = (results = []) => { wizardResult(); state.wizardResults = results; applyWantsCapture({ data: plain(listData) }, {}, { addMissing: false }); };
const saving = (result) => planStepModel({ parsed: state.parsed, result, check: { phase: "done", sellers: [] }, countries: new Map() }).saving.text;

await test("a card above €25 got dearer: the identical order is the same as now", () => {
  order();
  const before = withStock(fullStock()).result;
  const { result } = withStock(fullStock((item) => (item.cardName === "Ancient Tomb" ? { price: 122.76 } : {})));
  assert.equal(round(result.selectedTotal - before.selectedTotal), 17.86, "€17.77 for the card and €0.09 more trustee fee");
  assert.equal(round(result.comparisonTotal), round(result.selectedTotal));
  assert.ok(Math.abs(result.savings) < 0.005);
  assert.equal(saving(result), "same as now");
});

await test("any price changes: the identical order never shows a difference", () => {
  let seed = 20261226;
  const next = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  for (let run = 0; run < 60; run += 1) {
    order();
    const factors = new Map(state.parsed.sellers.flatMap((seller) => seller.items.map((item) => [item.articleId, next() < 0.4 ? 0.6 + next() * 1.2 : 1])));
    const { result } = withStock(fullStock((item) => ({ price: round(item.price * factors.get(item.articleId)) })));
    assert.ok(Math.abs(result.savings) < 0.005, `run ${run}: ${result.comparisonTotal} against ${result.selectedTotal}`);
  }
});

await test("a newer reading of the same result already holds the fee at the new price", () => {
  const data = plain(wizardData);
  for (const seller of data.sellers) for (const article of seller.articles) if (article.cardName === "Ancient Tomb") {
    const rise = round(122.76 - article.unitPrice);
    article.unitPrice = 122.76;
    Object.assign(seller, { articleValue: round(seller.articleValue + rise), shipping: round(seller.shipping + 0.09), total: round(seller.total + rise + 0.09) });
  }
  order();
  const read = (minutes, from) => ({ capturedAt: new Date(Date.now() - minutes * 60000).toISOString(), data: from });
  const { total } = bestSingleResult(read(2, plain(wizardData)), [read(1, data)], [], undefined, buildShippingIndex(state.shippingData));
  assert.equal(round(total - estimateCurrentTotal(state.parsed.sellers)), 17.86, "not counted twice");
});

finish("fee and shipping method follow the price on both sides");
