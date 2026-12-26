// Cards of the applied wants list that the cart (or Wizard result) lacks: one press makes them part of the plan,
// filled from the loaded offers. The saving still counts only the cards that were there before.
import assert from "node:assert/strict";
import { state, cartResult, wizardResult, wizardData, listData, capture, withStock, plain, round, suite, LIST } from "./helpers/december.mjs";
import { applyWantsCapture, currentPlanChoices, finishPlan, setPlanHold } from "../src/candidates-flow.mjs?v=20261230a1";
import { adaptSelectedWants, NOT_IN_RESULT, OTHER_PRINTING } from "../src/offer-demand-adapter.mjs?v=20261230a1";
import { dropFromPlan, missingCards } from "../src/missing-cards.mjs?v=20261230a1";
import { listsStepModel } from "../src/panel-step-lists.mjs?v=20261230a1";
import { planStepModel } from "../src/panel-step-plan.mjs?v=20261230a1";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261230a1";

const { test, finish } = suite("missing-cards");
const GONE = ["Trouble in Pairs", "Phyrexian Tower"];
const want = name => listData.wants.find(one => one.cardName === name);
const keyOf = name => String(want(name).idWant);
const offer = (cardName, price, changes = {}) => ({ idArticle: `77${cardName.length}${Math.round(price * 100)}`, productId: String(want(cardName)?.idProduct || 1), sellerName: "", cardName, expansion: "",
  condition: "Near Mint", language: "English", foil: false, extras: [], price, available: 1, wantsListId: LIST, ...changes });
// The cart without two cards of its list (each came from a seller of its own).
function cart(gone = GONE) {
  cartResult();
  state.wizardResults = [];
  state.parsed.sellers = state.parsed.sellers.filter(seller => !seller.items.some(item => gone.includes(item.cardName)));
}
const apply = (addMissing, overrides = {}, data = listData) => applyWantsCapture({ data: plain(data) }, overrides, { addMissing });
const added = () => state.activeDemandGroups.filter(group => group.missingFromResult);
const shop = (name, offers, changes) => capture(name, offers.map(one => ({ ...one, sellerName: name })), changes);
const both = () => [shop("Shop", [offer(GONE[0], 18), offer(GONE[1], 17)])];
const model = (result, extra = {}) => planStepModel({ parsed: state.parsed, result, check: null, countries: new Map(), ...extra });

await test("a cart leaves its missing cards out until the user adds them", () => {
  cart(); apply(false);
  assert.equal(added().length, 0);
  const before = withStock(both()).result;
  assert.equal(before.addedCost, undefined);
  apply(true);
  assert.deepEqual(added().map(group => group.displayCardName).sort(), [...GONE].sort());
  const { result } = withStock(both());
  assert.equal(result.partialPlan, false);
  assert.ok(GONE.every(name => result.selectedOffers.some(one => one.cardName === name)));
  // The saving is that of the cart's own cards, the rest is what the two cards cost with their shipping.
  assert.equal(round(result.savings), round(before.savings));
  assert.equal(round(result.selectedTotal), round(before.selectedTotal + result.addedCost));
  assert.ok(result.addedCost > 35 && result.addedCost < 40, String(result.addedCost));
  apply(false);
  const back = withStock(both()).result;
  assert.deepEqual([back.selectedTotal, back.savings, back.allocations], [before.selectedTotal, before.savings, before.allocations], "taken out again: the plan from before");
});

await test("a seller that pays off only with the new cards never makes the cart's saving look worse than before", () => {
  // The shop sells a cart card a little dearer, but its parcel is paid by the new cards anyway.
  cart(); apply(false);
  const stock = () => [shop("Shop", [offer(GONE[0], 10), offer("Crystalline Entity", 6.5)])];
  const before = withStock(stock()).result;
  apply(true, { [keyOf(GONE[1])]: [NOT_IN_RESULT] });
  const { result } = withStock(stock());
  assert.ok(result.selectedOffers.some(one => one.cardName === "Crystalline Entity" && one.sellerName === "Shop"));
  assert.equal(round(result.savings), round(before.savings));
  assert.equal(round(result.comparisonTotal - result.savings + result.addedCost), round(result.selectedTotal));
});

await test("too few copies: the rest is named, and one press plans without it", () => {
  const list = plain(listData);
  list.wants.find(one => one.cardName === GONE[0]).quantity = 3;
  cart(); apply(true, {}, list);
  const stock = [shop("Shop", [offer(GONE[0], 18, { available: 2 })])];
  let { result } = withStock(stock);
  assert.deepEqual([result.partialPlan, result.savings, result.addedCost], [true, null, null]);
  const shown = model(result, { extra: { open: [], added: added(), adding: true } });
  assert.deepEqual(shown.needs.map(need => need.title).sort(), ["Only 2 of 3 copies of Trouble in Pairs found", "Phyrexian Tower was not found"]);
  assert.deepEqual(shown.needs.map(need => need.actions[0].label).sort(), ["Buy only these", "Leave it out"]);
  assert.equal(shown.primary.disabled, true);
  const { overrides, quantities } = dropFromPlan(result.insufficientGroups, {}, state.desiredQuantityByCard);
  assert.deepEqual(overrides, { [keyOf(GONE[1])]: [NOT_IN_RESULT] });
  apply(true, overrides, list);
  Object.assign(state.desiredQuantityByCard, quantities);
  ({ result } = withStock(stock));
  assert.equal(result.partialPlan, false);
  assert.equal(result.selectedOffers.find(one => one.cardName === GONE[0]).requiredQuantity, 2);
});

await test("the list's rules hold for added cards", () => {
  cart(); apply(true);
  const wrong = [shop("Shop", [offer(GONE[0], 1, { language: "German" }), offer(GONE[0], 2, { condition: "Played" }), offer(GONE[0], 3, { productId: "1" }), offer(GONE[1], 17, { productId: "1" })])];
  const { result } = withStock(wrong);
  assert.deepEqual(result.insufficientGroups.map(group => group.displayCardName), [GONE[0]], "any printing is fine for one of them only");
});

await test("a card that is there in another printing only is replaced, and counts as a card of the cart", () => {
  cart([]);
  state.parsed.sellers.flatMap(seller => seller.items).find(item => item.cardName === GONE[0]).productId = "5";
  assert.deepEqual(apply(false).ambiguities.find(entry => entry.key === keyOf(GONE[0])).reasons, [OTHER_PRINTING]);
  apply(true);
  assert.deepEqual(added().map(group => [group.displayCardName, group.newCard]), [[GONE[0], false]]);
  const { result } = withStock([shop("Shop", [offer(GONE[0], 30)])]);
  assert.equal(result.addedCost, undefined);
  assert.equal(result.savings < 0, true, "the wanted printing is dearer than the one in the cart");
});

await test("a row whose rule could not be read is not added, a missing minimum condition is asked", () => {
  const list = plain(listData), row = name => list.wants.find(one => one.cardName === name);
  row(GONE[0]).productPath = null; row(GONE[1]).minCondition = null;
  cart();
  const { ambiguities } = apply(true, {}, list);
  assert.deepEqual(added().map(group => group.displayCardName), [GONE[1]]);
  const captures = { applied: { capture: { data: list, capturedAt: new Date().toISOString() }, entries: ambiguities }, overrides: {}, adding: true };
  const lists = listsStepModel({ parsed: state.parsed, demandGroups: state.activeDemandGroups, desired: state.desiredQuantityByCard, captures });
  const asked = lists.rows.find(one => one.name === GONE[1]);
  assert.deepEqual([asked.review, asked.question, asked.answer, asked.conditions.length], [true, "which condition is still fine?", "Leave it out", 7]);
  assert.match(lists.absent.find(one => one.name === GONE[0]).why, /could not be read/);
  apply(true, { [keyOf(GONE[1])]: ["choice:minCondition:EX"] }, list);
  assert.equal(added()[0].selectedWant.minCondition, "EX");
});

await test("the Cart and Plan screens offer the cards and say what is loaded", () => {
  cart();
  const { ambiguities } = apply(false);
  const view = (more = {}) => ({ applied: { capture: { data: plain(listData), capturedAt: new Date().toISOString() }, entries: ambiguities }, overrides: {}, adding: false, ...more });
  const cards = captures => missingCards({ view: captures, demandGroups: state.activeDemandGroups, captures: both().slice(0, 1).map(one => ({ ...one, offers: one.offers.slice(0, 1) })) });
  let found = cards(view());
  assert.deepEqual(found.open.map(one => [one.name, one.copies]), [[GONE[1], 0], [GONE[0], 1]]);
  const listsNow = captures => listsStepModel({ parsed: state.parsed, demandGroups: state.activeDemandGroups, desired: state.desiredQuantityByCard, captures });
  assert.deepEqual(listsNow(view()).extra, { text: "The plan leaves them out unless KAIKATA looks for them too.", action: "add-missing", label: "Look for them" });
  const { result } = withStock(both());
  assert.deepEqual(model(result, { extra: found }).extra, { text: "2 cards on your list are not in your cart. The loaded offers have 1 of them.", action: "add-missing", label: "Add them" });
  assert.equal(model(result, { extra: found, confirmed: true }).extra, null, "a confirmed plan stays as it is");
  assert.equal(model(result, { extra: { ...found, open: found.open.map(one => ({ ...one, copies: 0 })) } }).extra, null, "nothing loaded, nothing to add here");
  apply(true);
  found = cards(view({ adding: true }));
  assert.deepEqual([found.open.length, found.added.length], [0, 2]);
  const plan = model(withStock(both()).result, { extra: found });
  assert.match(plan.extra.text, /^2 cards from your list added: €3\d\.\d\d with shipping\. The saving counts only your cart's own cards\.$/);
  assert.deepEqual([plan.extra.action, plan.extra.label], ["undo-missing", "Undo"]);
  assert.ok(plan.sums.flat().some(([label]) => label === "Of that, cards added from your list"));
  assert.deepEqual(listsNow(view({ adding: true })).extra, { text: "KAIKATA looks for them too. Your total goes up, because they are 2 more cards.", action: "undo-missing", label: "Undo" });
});

await test("a plan the user chose instead: the saving pays for a dearer cart card, the added cards keep their cost", () => {
  cart(); apply(true);
  const stock = [shop("Shop", [offer(GONE[0], 18), offer(GONE[1], 17)]), shop("Dear", [offer("Hardened Scales", 20)])];
  const { result } = withStock(stock), choices = currentPlanChoices();
  const card = choices.cards(result).find(one => one.current[0].offer.cardName === "Hardened Scales"), other = card.others.find(one => one.offer.sellerName === "Dear");
  const at = state.activeDemandGroups.findIndex(group => group.displayCardName === "Hardened Scales");
  const plan = choices.planOf(result.allocations.map(one => one.demandIndex === at ? { ...one, sellerIndex: other.offer.sellerIndex, itemIndex: other.offer.itemIndex } : one));
  const chosen = finishPlan(plan), dearer = round(chosen.selectedTotal - result.selectedTotal);
  assert.ok(dearer > 5);
  assert.deepEqual([chosen.addedCost, round(result.savings - chosen.savings)], [result.addedCost, dearer]);
});

await test("planning again with an added card already in the cart: the figures stay the same", () => {
  cart(); apply(true);
  const { result } = withStock(both()), bought = result.selectedOffers.find(one => one.cardName === GONE[0]);
  const demand = added().find(group => group.displayCardName === GONE[0]).cardName;
  setPlanHold({ at: new Date().toISOString(), kept: [{ demand, quantity: 1, sellerIndex: bought.sellerIndex, sellerName: "Shop", itemIndex: null, articleId: bought.articleId, offer: bought, seller: null }], limits: [], inCart: [], added: [] });
  try {
    const again = withStock(both()).result;
    assert.deepEqual([again.selectedTotal, again.savings, again.addedCost], [result.selectedTotal, result.savings, result.addedCost]);
  } finally { setPlanHold(null); }
});

await test("any market: total, saving and added cost add up, and the saving is one the cart's cards can reach", () => {
  let seed = 7, complete = 0;
  const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const names = [...new Set(listData.wants.map(one => one.cardName))].filter(name => !name.startsWith("Swamp"));
  for (let run = 0; run < 40; run += 1) {
    cart(names.filter(() => random() < 0.3).slice(0, 4).concat(GONE[0]));
    const stock = ["A", "B", "C"].map(name => shop(name, names.filter(() => random() < 0.6).map(card => offer(card, round(5 + random() * 30), { idArticle: String(1000 + Math.floor(random() * 1e8)) }))));
    apply(false);
    const before = withStock(stock).result;
    apply(true);
    const { result } = withStock(stock);
    if (result.partialPlan) { assert.deepEqual([result.savings, result.addedCost], [null, null]); continue; }
    complete += 1;
    assert.equal(round(result.comparisonTotal - result.savings + result.addedCost), round(result.selectedTotal));
    assert.ok(result.addedCost > 0, `run ${run}: ${result.addedCost}`);
    assert.ok(result.savings >= before.savings - 0.011, `run ${run}: ${before.savings} → ${result.savings}`);
    assert.ok(result.savings <= before.savings + 0.011, `run ${run}: ${before.savings} → ${result.savings}`);
  }
  assert.ok(complete > 15, String(complete));
});

await test("a Wizard result: the saving leaves out what its missing card costs, and a card that was left out can come back", () => {
  const data = plain(wizardData);
  data.sellers = data.sellers.filter(seller => !seller.articles.some(article => article.cardName === "Ancient Tomb"));
  const stock = () => [shop("Shop", [offer("Ancient Tomb", 90)])], out = { [keyOf("Ancient Tomb")]: [NOT_IN_RESULT] };
  wizardResult(data); state.wizardResults = [];
  const { ambiguities } = apply(false, out);
  const before = withStock(stock()).result;
  const view = { applied: { capture: { data: plain(listData) }, entries: ambiguities }, overrides: out, adding: false };
  assert.deepEqual(missingCards({ view, demandGroups: state.activeDemandGroups, captures: stock() }).open.map(one => [one.name, one.copies]), [["Ancient Tomb", 1]]);
  apply(false);
  const { result } = withStock(stock());
  assert.equal(result.partialPlan, false);
  assert.equal(round(result.savings), round(before.savings));
  assert.ok(result.addedCost > 90);
});

await test("the confirmed plan holds the cost of the added cards beside the saving", async () => {
  cart(); apply(true);
  const { result } = withStock(both()), { totals, rows } = await buildConfirmedPlan(state.parsed, result);
  assert.equal(round(totals.originalTotal - totals.savings + totals.addedCost), round(totals.selectedTotal));
  assert.deepEqual(rows.filter(row => row.decision === "add").map(row => row.cardName).sort(), [...GONE].sort());
});

await test("without the press the adapter does what it did", () => {
  cart();
  const base = { capture: { data: plain(listData) }, offerGroups: state.activeDemandGroups || [] };
  assert.deepEqual(adaptSelectedWants(base), adaptSelectedWants({ ...base, addMissing: false }));
});

finish("added on a press, filled by the list's rules, cost apart from the saving, taken out again");
