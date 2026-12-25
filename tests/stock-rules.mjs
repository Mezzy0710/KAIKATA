// Which stock offers may be used: only stock of the applied wants list, the Wizard's own choices
// where no list is applied, and cart cards outside the list stay in the plan.
import assert from "node:assert/strict";
import { applyWantsCapture, stockCaptures } from "../src/candidates-flow.mjs?v=20261225y2";
import { host } from "../src/host.mjs?v=20261225y2";
import { listsStepModel } from "../src/panel-step-lists.mjs?v=20261225y2";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261225y2";
import { LIST, SOURCES, addsOf, capture, copiesOf, findItem, listData, merge, state, stockRow, suite, wizardData, wizardResult, withStock, plain, start } from "./helpers/december.mjs";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261225y2";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261225y2";

const { test, finish } = suite("stock-rules");
const entity = "Crystalline Entity", OTHER = "777";
host.getCandidates = async () => ({ ok: false });
const without = name => ({ data: { ...listData, wants: listData.wants.filter(want => want.cardName !== name) } });

for (const [source, prepare] of SOURCES) {
  // ── error 4 ──────────────────────────────────────────────────────────────────────────────
  await test(`${source}: stock of the old list stays out the moment another list is applied`, () => {
    prepare();
    const own = findItem("Phyrexian Tower"), old = [capture("Seller08", [stockRow(own, { idArticle: "7001", price: 1, wantsListId: OTHER })], { wantsListId: OTHER })];
    assert.equal(addsOf(withStock(old).result).length, 1, "before a list is applied, the loaded stock counts");
    // The reload that follows has not answered yet.
    applyWantsCapture({ data: listData });
    const { result, impact } = withStock(old);
    assert.deepEqual(addsOf(result), []);
    assert.equal(impact.state, "none");
    assert.equal(impact.excluded.otherWantsList, 1);
    assert.deepEqual(stockCaptures(), [], "nor in the Stock step's savings");
    const current = [...old, capture("Seller01", [stockRow(own, { idArticle: "7002", price: 1 })])];
    assert.deepEqual(addsOf(withStock(current).result).map(offer => offer.articleId), ["7002"]);
  });

  await test(`${source}: applying a list asks for the stock of that list`, async () => {
    prepare();
    state.parsed.wantsListIds = [OTHER];
    const asked = [];
    host.getCandidates = async ({ wantsListIds }) => { asked.push(wantsListIds); return { ok: true, excluded: {}, sellers: [capture("Seller01", [stockRow(findItem(entity), { idArticle: "7003" })]), capture("Seller02", [], { wantsListId: OTHER })] }; };
    applyWantsCapture({ data: listData });
    await new Promise(resolve => setTimeout(resolve, 5));
    host.getCandidates = async () => ({ ok: false });
    assert.deepEqual(asked, [[LIST]]);
    assert.deepEqual(state.candidateSellers.map(item => item.sellerName), ["Seller01"]);
  });

  // ── error 9 ──────────────────────────────────────────────────────────────────────────────
  await test(`${source}: a cart card that is not on the list stays in the plan and saves nothing`, async () => {
    prepare();
    applyWantsCapture({ data: listData });
    const all = withStock([]).result;
    prepare();
    applyWantsCapture(without(entity));
    const { result } = withStock([]);
    assert.equal(copiesOf(result.selectedOffers.filter(offer => offer.cardName === entity)), 1);
    assert.equal(result.selectedTotal, all.selectedTotal);
    assert.equal(result.savings, all.savings);
    const plan = await buildConfirmedPlan(state.parsed, result, { cartFingerprint: "sha256:test" });
    assert.equal(plan.rows.find(row => row.cardName === entity).decision, "selected");
  });

  await test(`${source}: Lists shows it in its own group, and 0 removes it`, () => {
    prepare();
    const capture_ = { ...without(entity), capturedAt: new Date().toISOString() };
    applyWantsCapture(capture_);
    const applied = { capture: capture_, entries: [] };
    const model = listsStepModel({ parsed: state.parsed, demandGroups: state.activeDemandGroups, desired: state.desiredQuantityByCard, captures: { lists: [], applied, overrides: {} } });
    assert.deepEqual(model.kept.map(row => [row.name.startsWith(entity), row.qty, row.editQty, row.inCart]), [[true, 1, true, 1]]);
    assert.ok(!model.rows.some(row => row.name === entity));
    state.desiredQuantityByCard[model.kept[0].qtyKey] = 0;
    assert.ok(!withStock([]).result.selectedOffers.some(offer => offer.cardName === entity));
  });

  await test(`${source}: the kept card has the quantity of the cart`, () => {
    prepare();
    applyWantsCapture(without("Swamp (V.2)"));
    const own = findItem("Swamp (V.2)").item;
    // V.1 and V.3 on the list say nothing about V.2.
    assert.equal(copiesOf(withStock([]).result.selectedOffers.filter(offer => offer.articleId === own.articleId)), 7);
    prepare();
    applyWantsCapture({ data: { ...listData, wants: listData.wants.filter(want => !want.cardName.startsWith("Swamp")) } });
    assert.equal(copiesOf(withStock([]).result.selectedOffers.filter(offer => offer.articleId === own.articleId)), 7);
  });

  await test(`${source}: a card on the list that fails its rules keeps today's behavior`, () => {
    prepare();
    applyWantsCapture({ data: { ...listData, wants: listData.wants.map(want => want.cardName === entity ? { ...want, languages: ["German"] } : want) } });
    const { result } = withStock([]);
    assert.ok(!result.selectedOffers.some(offer => offer.cardName === entity));
    assert.equal(result.insufficientGroups.length, 1);
  });
}

// ── error 8 ───────────────────────────────────────────────────────────────────────────────
const tried = changes => merge([capture("FreshSeller", [stockRow(findItem(entity), { idArticle: "7100", price: 0.5, ...changes })])]);
await test("without a list, a Wizard demand takes the Wizard's language and at least its worst condition", () => {
  wizardResult();
  assert.equal(tried({}).stats.beforeFilter, 1);
  assert.equal(tried({ condition: "Mint" }).stats.beforeFilter, 1);
  for (const changes of [{ condition: "Poor", language: "Italian" }, { condition: "Excellent" }, { language: "German" }, { language: "" }, { condition: "" }, { condition: "?" },
    { extras: ["Signed"] }, { extras: ["Altered"] }, { extras: undefined }, { signed: true }]) {
    const { stats } = tried(changes);
    assert.deepEqual([stats.beforeFilter, stats.otherCopy], [0, 1], JSON.stringify(changes));
  }
  const { result } = withStock([capture("Seller08", [stockRow(findItem(entity), { idArticle: "7101", price: 0.01, condition: "Poor", language: "Italian" })])]);
  assert.deepEqual(addsOf(result), []);
  assert.equal(result.selectedOffers.find(offer => offer.cardName === entity).articleId, findItem(entity).item.articleId);
});

await test("an applied list that allows any copy allows the Poor, Italian one", () => {
  wizardResult();
  applyWantsCapture({ data: { ...listData, wants: listData.wants.map(want => want.cardName === entity ? { ...want, languageAny: true, languages: [], minCondition: "PO" } : want) } });
  const { result } = withStock([capture("Seller08", [stockRow(findItem(entity), { idArticle: "7101", price: 0.01, condition: "Poor", language: "Italian" })])]);
  assert.deepEqual(addsOf(result).map(offer => offer.articleId), ["7101"]);
});

await test("the Wizard's own choices widen the rule: worst copy, languages, signed", () => {
  const data = plain(wizardData);
  const seller = data.sellers.find(entry => entry.articles[0].cardName === entity);
  data.sellers[0].articles.push({ ...seller.articles[0], idArticle: "42", condition: "GD", language: "German", extras: ["Signed"] });
  start(parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload({ data })), state.shippingData).parsed);
  assert.equal(tried({ condition: "Good", language: "German", extras: ["Signed"] }).stats.beforeFilter, 1);
  for (const changes of [{ condition: "Played" }, { language: "Italian" }, { extras: ["Altered"] }]) assert.equal(tried(changes).stats.beforeFilter, 0, JSON.stringify(changes));
  // Nothing the Wizard did not say: an unknown condition of one copy leaves no lowest condition.
  findItem(entity).item.condition = "";
  assert.equal(tried({}).stats.beforeFilter, 0);
});

finish("applied list only, the Wizard's own choices, cart cards outside the list");
