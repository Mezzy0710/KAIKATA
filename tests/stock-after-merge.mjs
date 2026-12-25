// Seller stock in a confirmed plan, after the cart changed: extra copies of a cart article share
// its row, Cardmarket may give them a new article ID, and a saving compares at today's prices.
import assert from "node:assert/strict";
import { optimizeWithCandidates } from "../src/candidate-impact.mjs?v=20261225y4";
import { onlyExpectedAdditions } from "../src/cart-change.mjs?v=20261225y4";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261225z1";
import { homeTileStatus } from "../src/panel-home.mjs?v=20261225y4";
import { planStepModel } from "../src/panel-step-plan.mjs?v=20261225y4";
import { stepSummary, summarizeConfirmedPlan } from "../src/panel-steps.mjs?v=20261225y4";
import { planProgress } from "../src/plan-progress.mjs?v=20261225y4";
import { SOURCES, cartResult, capture, extension, findItem, fullStock, groupsNow, itemsOf, merge, optimizeCart, plain, round, state, stockRow, suite } from "./helpers/december.mjs";

const { test, finish } = suite("stock-after-merge");
const { buildCheckProgress } = extension.CartforgeMatching;
const CARD = "Crystalline Entity", SELLER = "Seller09";

// ── one cart row for kept and added copies ──────────────────────────────────────────────────
const kept = (changes = {}) => ({ sellerIndex: 0, articleId: "1", cardName: CARD, condition: "Near Mint", language: "English", quantity: 1, selectedQuantity: 1, unitPrice: 5, decision: "selected", ...changes });
const added = (changes = {}) => ({ sellerIndex: 0, sellerDisplayName: SELLER, articleId: "1", cardName: CARD, condition: "Near Mint", language: "English", quantity: 0, selectedQuantity: 2, addQuantity: 2, unitPrice: 5, decision: "add", ...changes });
const planOf = (...rows) => ({ optimizationSessionId: "s", sellers: [{ sellerIndex: 0, sellerDisplayName: SELLER, decision: "keep" }], rows });
const row = (quantity, changes = {}) => ({ articleId: "1", cardName: CARD, condition: "NM", language: "English", quantity, price: 5, ...changes });
const progressOf = (plan, ...items) => planProgress(plan, plain(buildCheckProgress(plan, { sellers: [{ name: SELLER, items }] })));
const counts = ({ state: status, rows, totals }) => [status, ...rows.map((one) => `${one.state} ${one.cart}`), totals.toAdd, totals.toRemove];

await test("one cart row with the kept and the added copies counts for both", () => {
  const plan = planOf(kept(), added());
  assert.deepEqual(counts(progressOf(plan, row(1))), ["open", "kept 1", "to-add 0", 2, 0]);
  assert.deepEqual(counts(progressOf(plan, row(2))), ["open", "kept 1", "to-add 1", 1, 0]);
  assert.deepEqual(counts(progressOf(plan, row(3))), ["done", "kept 1", "kept 2", 0, 0]);
  assert.deepEqual(counts(progressOf(plan, row(5))), ["open", "reduce 3", "kept 2", 0, 2], "copies too many are removals");
});

await test("the added part counts when the article IDs differ", () => {
  const plan = planOf(kept(), added({ articleId: "9" }));
  for (const articleId of ["1", "9", "77"]) assert.deepEqual(counts(progressOf(plan, row(3, { articleId }))), ["done", "kept 1", "kept 2", 0, 0], `cart row ${articleId}`);
  assert.deepEqual(counts(progressOf(plan, row(1), row(2, { articleId: "9" }))), ["done", "kept 1", "kept 2", 0, 0], "two rows stay two rows");
  assert.deepEqual(counts(progressOf(plan, row(2), row(2, { articleId: "9" }))), ["open", "reduce 2", "kept 2", 0, 1], "the add row is taken");
});

await test("copies of another card, version, condition, language or price are not the added part", () => {
  const others = [{ cardName: "Ancient Tomb" }, { cardName: `${CARD} (V.2)` }, { productId: "8" }, { condition: "Good" }, { language: "German" }, { unitPrice: 6 }];
  for (const other of others) {
    const progress = progressOf(planOf(kept({ productId: "7" }), added({ articleId: "9", ...other })), row(3));
    assert.deepEqual(counts(progress), ["open", "reduce 3", "to-add 0", 2, 2], JSON.stringify(other));
  }
});

await test("a cart article with a new price takes the added copies at that price", () => {
  const plan = planOf(kept({ currentUnitPrice: 4.9 }), added({ articleId: "9", unitPrice: 4.9 }));
  assert.equal(progressOf(plan, row(3, { price: 4.9 })).state, "done");
});

await test("the plan names the printing of an added article", async () => {
  cartResult();
  const own = findItem(CARD);
  const context = merge([capture("Seller08", [stockRow(own, { idArticle: "7400", price: 0.5 })])]);
  const plan = await buildConfirmedPlan(state.parsed, optimizeCart(context.sellers, context.offerGroups));
  assert.equal(plan.rows.find((one) => one.decision === "add").productId, String(own.item.productId));
  assert.equal(summarizeConfirmedPlan({ plan }).addRows[0].productId, String(own.item.productId));
});

// ── reading the cart again outside Check ────────────────────────────────────────────────────
const item = (articleId, quantity, changes = {}) => ({ articleId, cardName: CARD, productId: "7", quantity, price: 5, condition: "Near Mint", language: "English", ...changes });
const cart = (...items) => ({ sellers: [{ sellerName: SELLER, items }] });
const add = (changes = {}) => ({ sellerName: SELLER, articleId: "9", cardName: CARD, productId: "7", quantity: 2, unitPrice: 5, condition: "Near Mint", language: "English", ...changes });
const other = item("2", 1, { cardName: "Ancient Tomb", productId: "3" });
const expected = (before, after, rows = [add()], quantities = { 9: 2 }) => onlyExpectedAdditions(before, after, rows, { quantities });

await test("a planned addition with a new article ID keeps the plan", () => {
  assert.equal(expected(cart(other), cart(other, item("77", 2))), true, "a row of its own");
  assert.equal(expected(cart(other, item("1", 1)), cart(other, item("1", 3))), true, "joined to the kept row");
  assert.equal(expected(cart(other, item("1", 1)), cart(other, item("77", 3))), true, "joined, and the row got a new ID");
  assert.equal(expected(cart(other), cart(other, item("77", 1), item("78", 1))), true, "two rows, two copies");
  assert.equal(expected(cart(other), cart(other, item("77", 2, { condition: "NM" }))), true, "a condition code is the same condition");
});

await test("anything else with a new article ID is a foreign change", () => {
  for (const changes of [{ cardName: "Sol Ring" }, { cardName: `${CARD} (V.2)` }, { productId: "8" }, { condition: "Good" }, { language: "German" }, { price: 6 }, { quantity: 3 }]) {
    assert.equal(expected(cart(other), cart(other, item("77", 2, changes))), false, JSON.stringify(changes));
  }
  assert.equal(expected(cart(other), { sellers: [...cart(other).sellers, { sellerName: "Seller02", items: [item("77", 2)] }] }), false, "another seller");
  assert.equal(expected(cart(other), cart(other, item("77", 2)), [add()], { 9: 1 }), false, "more than was seen arriving");
  assert.equal(expected(cart(other), cart(other, item("9", 2), item("77", 2))), false, "the same addition is used once");
  assert.equal(expected(cart(other, item("1", 1)), cart(other, item("77", 2))), true, "one kept, one of two added");
  assert.equal(expected(cart(other, item("1", 1)), cart(item("1", 1), item("77", 2))), false, "a cart row is gone");
});

const planned = (captures) => optimizeWithCandidates({
  cart: { sellers: state.parsed.sellers, offerGroups: groupsNow() }, merged: captures.length ? merge(captures) : null, optimize: optimizeCart, captures, estimateTrustee: true
}).result;

// ── why an offer is not used ────────────────────────────────────────────────────────────────
await test("Plan names offers that could not be read, and copies the Wizard did not choose", () => {
  SOURCES[1][1]();
  const own = findItem(CARD);
  const unread = stockRow(own, { idArticle: "7401", price: null }), german = stockRow(own, { idArticle: "7402", language: "German", price: 1 });
  const unwanted = stockRow(own, { idArticle: "7403", price: null, cardName: "Not In This Cart" });
  const { outcomes, stats } = merge([capture("Seller08", [unread, german, unwanted])]);
  assert.deepEqual(outcomes.map((one) => one.reason), ["unreadable", "otherCopy", "not-wanted"]);
  assert.deepEqual([stats.unreadable, stats.otherCopy], [2, 1]);
  const { sellers } = planStepModel({ parsed: state.parsed, result: planned([]), outcomes });
  const seller = [...sellers.buy, ...sellers.gone, ...sellers.rest].find((one) => one.name === "Seller08");
  assert.deepEqual(seller.others.map((one) => [one.price, one.reason]), [["€1.00", "Not the Wizard's language or condition"], ["Unknown", "Price or quantity not read"], ["Unknown", "Not in your Wizard result"]]);
});

// ── the saving at today's prices ────────────────────────────────────────────────────────────
for (const [name, load] of SOURCES) {
  await test(`${name}: when only prices changed, nothing is saved`, () => {
    load();
    const before = planned([]).savings;
    for (const factor of [0.5, 0.9, 1.1]) {
      load();
      const result = planned(fullStock((one) => ({ price: round(one.price * factor) })));
      assert.ok(result.priceChanges.length > 5);
      assert.ok(Math.abs(result.savings - before) < 0.005, `prices × ${factor}: ${result.savings}`);
      assert.ok(Math.abs(before) < 0.005);
    }
  });
}

await test("every copy in the cart counts at its new price, also the ones the plan drops", () => {
  cartResult();
  const swamp = findItem("Swamp (V.1)");
  assert.equal(swamp.item.quantity, 7);
  state.desiredQuantityByCard[groupsNow().find((group) => group.displayCardName === "Swamp (V.1)" || group.cardName.includes("(V.1)")).cardName] = 1;
  const result = planned([capture(swamp.seller.sellerName, [stockRow(swamp, { price: round(swamp.item.price + 0.1) })])]);
  // 7 × €0.10. The €0.05 fee Cardmarket showed belongs to the old prices only: the plan would not pay
  // it at the new ones (trustee rule), so the cart at today's prices does not either.
  assert.equal(round(result.comparisonTotal - result.currentTotal), 0.65);
  assert.equal(round(result.savings), round(result.comparisonTotal - result.selectedTotal));
});

await test("every place that shows the plan's saving shows the same one", async () => {
  cartResult();
  const own = findItem(CARD);
  const result = planned([capture(own.seller.sellerName, [stockRow(own, { price: 9 })]), capture("Seller08", [stockRow(own, { idArticle: "7400", price: 1 })])]);
  assert.ok(result.priceChanges.length === 1 && result.savings > 0);
  const euro = `€${result.savings.toFixed(2)}`, model = planStepModel({ parsed: state.parsed, result });
  assert.equal(model.saving.text, `${euro} saved`);
  assert.deepEqual(model.costs.at(-1), ["Your cart now", `€${result.comparisonTotal.toFixed(2)}`]);
  assert.ok(homeTileStatus({ planDone: true, parsed: state.parsed, optimizationResult: result }).optimizer.includes(euro));
  assert.ok(stepSummary("plan", { parsed: state.parsed, optimizationResult: result }).includes(euro), stepSummary("plan", { parsed: state.parsed, optimizationResult: result }));
  const { totals } = await buildConfirmedPlan(state.parsed, result);
  assert.equal(round(totals.originalTotal - totals.selectedTotal), round(totals.savings));
  assert.equal(round(totals.savings), round(result.savings));
});

finish("kept plus added copies, new article IDs, saving at today's prices");
