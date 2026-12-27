// A card of the applied wants list that the Wizard result leaves out completely: the plan names it
// and cannot be confirmed, until a seller's page shows a copy or the user leaves the row out.
import assert from "node:assert/strict";
import { state, start, plain, wizardData, listData, capture, withStock, cartResult, LIST } from "./helpers/december.mjs";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261230a1";
import { wizardCaptureToCartPayload, NOT_IN_RESULT } from "../src/offer-demand-adapter.mjs?v=20261230a1";
import { applyWantsCapture } from "../src/candidates-flow.mjs?v=20261230a1";
import { listsStepModel } from "../src/panel-step-lists.mjs?v=20261230a1";
import { planStepModel } from "../src/panel-step-plan.mjs?v=20261230a1";

const CARD = "Ancient Tomb";
const row = listData.wants.find(want => want.cardName === CARD);
const key = String(row.idWant);
const tomb = wizardData.sellers.flatMap(seller => seller.articles).find(article => article.cardName === CARD);
function without() {
  const data = plain(wizardData);
  data.sellers = data.sellers.filter(seller => !seller.articles.some(article => article.cardName === CARD));
  start(parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload({ data })), state.shippingData).parsed);
  state.wizardResults = [];
}
const plan = result => planStepModel({ parsed: state.parsed, result, check: null, countries: [] });

// 1. Named and incomplete.
without();
let adapted = applyWantsCapture({ data: plain(listData) });
let { result } = withStock([]);
const short = result.insufficientGroups.find(group => group.displayCardName === CARD);
assert.ok(short?.missingFromResult, "the plan knows the card the Wizard left out");
assert.equal(short.missingQuantity, row.quantity);
assert.equal(result.partialPlan, true, "the plan is incomplete");
assert.equal(result.savings, null, "an incomplete plan shows no saving");
let model = plan(result);
assert.equal(model.primary.disabled, true, "and cannot be confirmed");
assert.match(model.primary.note, /First decide about the missing cards?/);
assert.ok(model.needs.some(need => need.title === `${CARD} was not found` && /^It is not in your Wizard result/.test(need.text)), JSON.stringify(model.needs));

// 2. The Cart step shows it as waiting, with a way out.
const view = entries => ({ applied: { capture: { data: plain(listData), capturedAt: new Date().toISOString() }, entries }, overrides: state.testOverrides || {} });
let lists = listsStepModel({ parsed: state.parsed, demandGroups: state.activeDemandGroups, desired: state.desiredQuantityByCard, captures: view(adapted.ambiguities) });
let shown = lists.absent.find(item => item.name === CARD);
assert.equal(shown?.waiting, true, "listed apart, as a card the plan waits for");
assert.equal(lists.rows.some(item => item.name === CARD), false);

// 3. A seller's page with a copy completes the plan.
const seller = state.parsed.sellers[0];
const offer = { idArticle: "990001", productId: String(tomb.idProduct), sellerName: seller.sellerName, cardName: CARD, expansion: "",
  condition: tomb.condition, language: tomb.language, foil: Boolean(tomb.foil), extras: [], price: tomb.unitPrice, available: row.quantity, wantsListId: LIST };
({ result } = withStock([capture(seller.sellerName, [offer], { sellerCountry: seller.sellerCountry })]));
assert.equal(result.partialPlan, false, JSON.stringify(result.insufficientGroups.map(group => [group.displayCardName, group.missingQuantity])));
assert.ok(result.selectedOffers.some(one => String(one.articleId) === "990001"), "the copy from the seller's page is planned");

// 4. "Leave it out": the row's reason among its overrides takes the card out again.
without();
adapted = applyWantsCapture({ data: plain(listData) }, { [key]: [NOT_IN_RESULT] });
assert.equal(state.activeDemandGroups.some(group => group.missingFromResult), false);
({ result } = withStock([]));
assert.equal(result.partialPlan, false, "the plan is complete without the card");
lists = listsStepModel({ parsed: state.parsed, demandGroups: state.activeDemandGroups, desired: state.desiredQuantityByCard, captures: { ...view(adapted.ambiguities), overrides: { [key]: [NOT_IN_RESULT] } } });
shown = lists.absent.find(item => item.name === CARD);
assert.equal(shown.waiting, false);
assert.equal(shown.why, "Left out of the plan.");

// 5. A real cart is a part of the list by nature: nothing changes there.
cartResult();
state.parsed.sellers = state.parsed.sellers.filter(one => !one.items.some(item => item.cardName === CARD));
applyWantsCapture({ data: plain(listData) });
assert.equal(state.activeDemandGroups.some(group => group.missingFromResult), false, "a cart does not have to hold the whole list");

console.log("✓ missing-wizard-cards: named, incomplete, completed by a seller's page, left out on request, carts unchanged");
