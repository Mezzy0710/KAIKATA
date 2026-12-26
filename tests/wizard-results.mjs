// Several Wizard results for one order: one base, the others only add offers.
import assert from "node:assert/strict";
import { LIST, addsOf, capture, copiesOf, listData, plain, round, start, state, stockRow, suite, wizardData } from "./helpers/december.mjs";
import { applyWantsCapture, currentPlanChoices, runPlanOptimization, setPlanCartOnly } from "../src/candidates-flow.mjs?v=20261230a1";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261230a1";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261230a1";
import { emptyCaptures, mergeCapture, restoreCaptures, resultKey } from "../src/page-captures.mjs?v=20261230a1";
import { baseResult, otherResults, withResultOffers } from "../src/wizard-results.mjs?v=20261230a1";
import { cartStepModel } from "../src/panel-step-cart.mjs?v=20261230a1";

const { test, finish } = suite("wizard-results");
const now = Date.now();
const at = (minutes) => new Date(now - minutes * 60000).toISOString();
const PAGE = "https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard/Results/";
const result = (minutes, change = () => {}, page = `run-${minutes}`) => {
  const data = plain(wizardData);
  change(data.sellers);
  return { schemaVersion: 1, kind: "wizard", capturedAt: at(minutes), sourceUrl: PAGE + page, data };
};
const list = { capture: { schemaVersion: 1, kind: "wants-list", capturedAt: at(5), data: { ...listData, id: LIST } } };
const importResult = (base) => start(parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload(base)), state.shippingData).parsed);

// The second run: every card of the dearest-to-ship seller comes from one new seller instead, cheaper.
const moveSeller = (index, name, factor = 0.5, shipping = 1.25) => (sellers) => {
  const seller = sellers[index];
  seller.sellerName = name;
  seller.shipping = shipping;
  seller.articles.forEach((article, position) => { article.idArticle = `99${index}${position}`; article.unitPrice = round(article.unitPrice * factor); });
  seller.articleValue = round(seller.articles.reduce((sum, article) => sum + article.unitPrice * article.quantity, 0));
  seller.total = round(seller.articleValue + shipping);
};
function plan(base, results, { withList = true } = {}) {
  importResult(base);
  state.wizardResults = results;
  if (withList) applyWantsCapture(list.capture, {});
  return runPlanOptimization();
}

await test("results are kept beside each other; the same one is replaced; old saves still load", () => {
  let store = emptyCaptures();
  store = mergeCapture(store, result(30));
  store = mergeCapture(store, result(20, moveSeller(0, "NewSeller")));
  assert.equal(store.wizards.length, 2);
  assert.equal(store.wizard, store.wizards[0]);
  store = mergeCapture(store, result(10, () => {}, "same articles, other page"));
  assert.equal(store.wizards.length, 2);
  store = mergeCapture(store, result(5, moveSeller(1, "Third"), "run-20"));
  assert.deepEqual(store.wizards.map((entry) => entry.capturedAt), [at(5), at(10)]);
  const { wizards, ...old } = store;
  assert.deepEqual(restoreCaptures(plain(old)).wizards, [plain(old.wizard)]);
  assert.equal(restoreCaptures(plain(store)).wizards.length, 2);
});

await test("the base is the cheaper result for the same wishes, never one for another list or an old one", () => {
  const newest = result(1), cheaper = result(9, moveSeller(0, "NewSeller"));
  assert.equal(baseResult(newest, [newest, cheaper], [list], now), cheaper);
  assert.equal(baseResult(newest, [newest, cheaper], [], now), cheaper, "same cards without a stored list");
  assert.equal(baseResult(cheaper, [newest, cheaper], [list], now), cheaper);
  assert.equal(baseResult(newest, [{ ...cheaper, capturedAt: at(25 * 60) }], [list], now), newest);
  const other = result(9, (sellers) => { moveSeller(0, "NewSeller")(sellers); sellers[1].articles[0].cardName = "Another Card"; });
  assert.equal(baseResult(newest, [other], [list], now), newest);
  const fewer = result(9, (sellers) => { sellers.pop(); });
  assert.equal(baseResult(fewer, [newest], [list], now), newest, "the more complete one");
});

await test("a second result never adds wanted copies and lowers the plan when it can", () => {
  const base = result(10), second = result(5, moveSeller(0, "NewSeller"));
  const alone = plan(base, [base]);
  const wanted = { ...state.desiredQuantityByCard };
  const both = plan(base, [second, base]);
  assert.deepEqual(state.desiredQuantityByCard, wanted);
  assert.equal(copiesOf(both.selectedOffers), copiesOf(alone.selectedOffers));
  assert.ok(both.selectedTotal < alone.selectedTotal - 0.01, `${both.selectedTotal} < ${alone.selectedTotal}`);
  assert.ok(addsOf(both).length > 0);
  assert.ok(addsOf(both).every((offer) => offer.sellerName === "NewSeller" || both.usedSellers.some(({ seller }) => seller.sellerName === "NewSeller")));
  setPlanCartOnly(true);
  assert.equal(round(plan(base, [second, base]).selectedTotal), round(both.selectedTotal), "also without seller stock");
  setPlanCartOnly(false);
  runPlanOptimization();
  assert.ok(currentPlanChoices(), "the price-against-parcels calculation accepts such a plan");
  state.wizardResults = [base];
  assert.equal(currentPlanChoices(), null, "and refuses one made with other results");
});

await test("the shipping another result shows for exactly these articles is used, not an estimate", () => {
  const base = result(10), second = result(5, moveSeller(0, "NewSeller", 0.5, 1.37));
  const both = plan(base, [second, base]);
  const index = both.usedSellers.find(({ seller }) => seller.sellerName === "NewSeller").sellerIndex;
  const cost = both.sellerCosts.find((entry) => entry.sellerIndex === index);
  const bought = both.selectedOffers.filter((offer) => offer.sellerIndex === index).length;
  assert.equal(bought, wizardData.sellers[0].articles.length);
  assert.equal(cost.shippingValue, 1.37);
  assert.equal(cost.shippingEstimated, false);
});

await test("a dearer second result changes nothing; the same result twice neither", () => {
  const base = result(10);
  const alone = round(plan(base, [base]).selectedTotal);
  assert.equal(round(plan(base, [result(5, moveSeller(0, "Dear", 3, 9)), base]).selectedTotal), alone);
  assert.equal(otherResults([result(3)], importResult(base).sellers, now).length, 0);
  assert.equal(resultKey(state.parsed.sellers), resultKey(base.data.sellers), "imported result and capture have one key");
});

await test("wants rules hold for the offers of another result", () => {
  const base = result(10);
  const alone = round(plan(base, [base]).selectedTotal);
  const poor = result(5, (sellers) => { moveSeller(0, "PoorSeller", 0.1)(sellers); sellers[0].articles.forEach((article) => { article.condition = "PO"; article.conditionName = "Poor"; }); });
  for (const withList of [true, false]) {
    const both = plan(base, [poor, base], { withList });
    assert.ok(!both.usedSellers.some(({ seller }) => seller.sellerName === "PoorSeller"), `list ${withList}`);
    if (withList) assert.equal(round(both.selectedTotal), alone);
  }
});

await test("an article in a result and in seller stock counts once", () => {
  const second = result(5, moveSeller(0, "NewSeller"));
  importResult(second);
  const seller = state.parsed.sellers.find((entry) => entry.sellerName === "NewSeller");
  const rows = seller.items.map((item) => stockRow({ seller, item }, { price: 7, available: item.quantity + 2 }));
  const newer = withResultOffers([capture("newseller", rows, { capturedAt: at(1) })], [second], LIST).find((entry) => /newseller/i.test(entry.sellerName));
  assert.deepEqual(newer.offers.map((offer) => [offer.price, offer.available]), rows.map((row) => [7, row.available]));
  const older = withResultOffers([capture("NewSeller", rows, { capturedAt: at(60) })], [second], LIST).find((entry) => entry.sellerName === "NewSeller");
  assert.deepEqual(older.offers.map((offer) => [offer.price, offer.available]), seller.items.map((item, index) => [item.price, rows[index].available]));
  const gone = withResultOffers([capture("NewSeller", [], { capturedAt: at(1), complete: true, filtered: false, cartEmpty: true })], [second], LIST).find((entry) => entry.sellerName === "NewSeller");
  assert.equal(gone.offers.length, 0, "sold since");
  const unread = withResultOffers([capture("NewSeller", rows.map((row) => ({ ...row, price: null })), { capturedAt: at(1) })], [second], LIST).find((entry) => entry.sellerName === "NewSeller");
  assert.ok(unread.offers.every((offer) => offer.price > 0));
});

await test("a cart takes no Wizard offers", () => {
  const base = result(10);
  importResult(base);
  state.parsed.source = "extension";
  state.wizardResults = [result(5, moveSeller(0, "NewSeller"))];
  assert.equal(addsOf(runPlanOptimization()).length, 0);
});

await test("the Cart step says how many results are read and offers the next one", () => {
  const base = result(10), second = result(5, moveSeller(0, "NewSeller"));
  const parsed = importResult(base);
  const model = (results, page) => cartStepModel({ parsed, wizardResults: results, activePage: { type: "wizard", url: PAGE + page }, readAt: now, now });
  assert.equal(model([base], "run-10").reread.label, "Read again");
  assert.equal(model([base], "run-5").reread.label, "Read this result too");
  assert.match(model([second, base], "run-5").results.text, /^2 Wizard results/);
});

finish("stored side by side, best one is the base, no doubled copies, observed shipping, rules, seller stock");
