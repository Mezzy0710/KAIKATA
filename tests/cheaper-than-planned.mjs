// A seller lowers a price after the plan was made: the plan's own article counts as the planned card at the lower
// price, and removing never takes a copy the plan buys. CHEAPER_RUNS=20000 for a longer run.
import assert from "node:assert/strict";
import { cartRecord, planProgress } from "../src/plan-progress.mjs?v=20261230a1";
import { extension, plain, suite } from "./helpers/december.mjs";

const { test, finish } = suite("cheaper-than-planned");
const { buildCheckProgress, matchRowsToPlan, markLabel, normalizeCardName, planRemovals } = extension.CartforgeMatching;
const CARD = { cardName: "Cavern of Souls", productId: "7", condition: "Excellent", language: "English", foil: false };
const planRow = (articleId, unitPrice, decision, copies = 1, changes = {}) => ({
  ...CARD, articleId, unitPrice, decision, sellerIndex: 0, sellerDisplayName: "S", normalizedCardName: normalizeCardName(changes.cardName || CARD.cardName),
  quantity: decision === "add" ? 0 : copies, selectedQuantity: decision === "rejected" ? 0 : copies, ...(decision === "add" ? { addQuantity: copies } : {}), ...changes
});
const planOf = (...rows) => ({ optimizationSessionId: "s", source: "", sellers: [{ sellerIndex: 0, sellerDisplayName: "S", decision: "keep" }], rows });
const item = (articleId, price, quantity = 1, changes = {}) => ({ ...CARD, articleId, price: `${price.toFixed(2).replace(".", ",")} €`, quantity, ...changes });
const marks = (plan, items, sellerDecision = "keep") => matchRowsToPlan(items, plan.rows, { sellerDecision }).map(markLabel);
const progressOf = (plan, items) => planProgress(plan, cartRecord(plan, null, plain(buildCheckProgress(plan, { sellers: [{ name: "S", items }] }))));

await test("a planned article bought cheaper is the planned card", () => {
  for (const decision of ["add", "selected"]) {
    const plan = planOf(planRow("111", 46.99, decision));
    assert.deepEqual(marks(plan, [item("111", 40)]), ["KEEP"]);
    const progress = progressOf(plan, [item("111", 40)]);
    assert.deepEqual([progress.state, progress.rows[0].state, progress.unknown.length], ["done", "kept", 0]);
  }
  const today = planOf(planRow("111", 40, "selected", 1, { currentUnitPrice: 46.99 }));
  assert.deepEqual(marks(today, [item("111", 43)]), ["KEEP"], "the plan counts today's price, not the older one of the cart");
});

await test("only the plan's own offer: not dearer, not another ID, not another detail, not a dropped article", () => {
  const plan = planOf(planRow("111", 46.99, "add"));
  for (const [title, row] of [["dearer", item("111", 47.5)], ["another article ID", item("999", 40)], ["no article ID", item("", 40)], ["condition", item("111", 40, 1, { condition: "Good" })],
    ["language", item("111", 40, 1, { language: "German" })], ["foil", item("111", 40, 1, { foil: true })], ["printing", item("111", 40, 1, { productId: "8" })], ["card", item("111", 40, 1, { cardName: "Opt" })]]) {
    assert.deepEqual(marks(plan, [row]), ["?"], title);
    assert.deepEqual([progressOf(plan, [row]).rows[0].state, planRemovals(plan, [{ name: "S", items: [row] }]).removals.length], ["to-add", 0], title);
  }
  const dropped = planOf(planRow("111", 46.99, "rejected"), planRow("222", 50, "add"));
  assert.deepEqual(marks(dropped, [item("111", 40), item("222", 50)]), ["?", "KEEP"], "at another price an article the plan drops is left alone, as before");
  assert.deepEqual(marks(planOf(planRow("111", 46.99, "add")), [item("111", 40)], "drop"), ["REMOVE"], "a dropped seller goes whole");
});

await test("the cheaper copy does not stand for another offer, and its article ID goes before a look-alike price", () => {
  const two = planOf(planRow("111", 46.99, "add"), planRow("222", 46.99, "add"));
  assert.deepEqual(progressOf(two, [item("111", 40, 2)]).rows.map((row) => row.cart), [2, 0], "a second copy of 111 is not 222");
  assert.deepEqual(progressOf(two, [item("111", 40)]).rows.map((row) => row.state), ["kept", "to-add"]);
  // The new price is exactly that of a copy the plan drops.
  const alike = planOf(planRow("333", 40, "rejected"), planRow("111", 46.99, "add"));
  assert.deepEqual(marks(alike, [item("333", 40), item("111", 40)]), ["REMOVE", "KEEP"]);
  assert.deepEqual(marks(alike, [item("111", 40), item("333", 40)]), ["KEEP", "REMOVE"]);
  assert.deepEqual(plain(planRemovals(alike, [{ name: "S", items: [item("111", 40), item("333", 40)] }]).removals).map((one) => one.articleId), ["333"]);
  // ... or that of another copy it buys: that one is still to add, and 111 is not added again.
  const other = planOf(planRow("333", 40, "add"), planRow("111", 46.99, "add"));
  assert.deepEqual(progressOf(other, [item("111", 40)]).rows.map((row) => row.state), ["to-add", "kept"]);
});

await test("copies above the plan's number are cut down to it, never below", () => {
  const plan = planOf(planRow("111", 46.99, "selected", 1, { quantity: 3 }));
  assert.deepEqual(marks(plan, [item("111", 40, 3)]), ["KEEP 1 OF 3"]);
  assert.deepEqual(plain(planRemovals(plan, [{ name: "S", items: [item("111", 40, 3)] }])), { complete: true, removals: [{ articleId: "111", row: 0, quantity: 2, cartQty: 3 }], articles: { 111: 3 } });
  const joined = planOf(planRow("111", 46.99, "selected", 1), planRow("111", 46.99, "add", 2));
  assert.deepEqual(marks(joined, [item("111", 40, 3)]), ["KEEP"]);
  assert.equal(progressOf(joined, [item("111", 40, 3)]).state, "done");
});

await test("random carts with lowered prices: after all removals every copy the plan buys is still there", () => {
  let seed = 20261226;
  const next = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const int = (from, to) => from + Math.floor(next() * (to - from + 1)), pick = (list) => list[int(0, list.length - 1)];
  const identity = (row) => [row.cardName, row.productId, row.condition, row.language, row.foil].join("|");
  const buys = (row) => (row.decision === "add" ? row.addQuantity : row.selectedQuantity);
  let id = 1000, complete = 0, removed = 0, cheaper = 0;
  for (let run = 0; run < Number(process.env.CHEAPER_RUNS || 6000); run += 1) {
    const details = () => ({ cardName: pick(["Opt", "Island"]), productId: pick(["1", "2"]), condition: pick(["Near Mint", "Excellent"]), language: pick(["English", "German"]), foil: next() < 0.2 });
    const rows = Array.from({ length: int(1, 3) }, () => {
      const quantity = int(1, 3), kept = next() < 0.6 ? int(1, quantity) : 0;
      return planRow(String(id++), pick([1, 2, 3]), kept ? "selected" : "rejected", quantity, { ...details(), selectedQuantity: kept });
    });
    for (let count = int(0, 3); count > 0; count -= 1) {
      const like = next() < 0.5 ? pick(rows) : details(); // often a look-alike of a row that is there
      rows.push(planRow(String(id++), pick([1, 2, 3]), "add", int(1, 2), { cardName: like.cardName, productId: like.productId, condition: like.condition, language: like.language, foil: like.foil }));
    }
    for (const row of rows) row.normalizedCardName = normalizeCardName(row.cardName);
    const plan = planOf(...rows);
    // Everything is in the cart, some articles at a lower price than planned, some copies under a new article ID.
    let cart = rows.flatMap((row) => {
      const lower = next() < 0.4, price = lower ? row.unitPrice - pick([0.5, 1]) || 0.5 : row.unitPrice, copies = row.decision === "add" ? row.addQuantity : row.quantity;
      if (lower && buys(row)) cheaper += 1;
      const own = next() < 0.75 ? copies : int(0, copies);
      return [[row.articleId, own], [String(id++), copies - own]].filter(([, quantity]) => quantity).map(([articleId, quantity]) => ({ ...item(articleId, price, quantity), cardName: row.cardName, productId: row.productId, condition: row.condition, language: row.language, foil: row.foil }));
    });
    const hide = next();
    const shown = () => cart.map((row) => ({ ...row, ...(hide < 0.3 ? { productId: "" } : {}), ...(hide < 0.15 ? { language: "", foil: undefined } : {}) }));
    const sellers = () => [{ name: "S", items: shown() }];
    const total = () => rows.reduce((sums, row) => sums.set(identity(row), (sums.get(identity(row)) || 0) + buys(row)), new Map());
    // A row with an article ID the plan buys never loses a planned copy, complete or not.
    matchRowsToPlan(shown(), rows, { sellerDecision: "keep" }).forEach((mark, index) => {
      const needed = rows.filter((row) => row.articleId === cart[index].articleId).reduce((sum, row) => sum + buys(row), 0);
      if (needed) assert.ok(mark.status !== "remove" && (mark.keepQty ?? mark.cartQty) >= Math.min(needed, mark.cartQty), `run ${run}: article ${cart[index].articleId} is planned, marked ${markLabel(mark)}`);
    });
    if (!planRemovals(plan, sellers()).complete) continue;
    complete += 1;
    for (let guard = 0; guard < 30; guard += 1) {
      const page = planRemovals(plan, sellers());
      assert.ok(page.complete, `run ${run}: still complete after each removal`);
      const [one] = page.removals;
      if (!one) break;
      const row = cart.find((entry) => entry.articleId === one.articleId);
      assert.ok(one.quantity >= 1 && one.quantity <= row.quantity);
      row.quantity -= one.quantity;
      removed += one.quantity;
      cart = cart.filter((entry) => entry.quantity);
    }
    if (hide < 0.3) continue; // printings the page does not show cannot be told apart
    for (const [key, wanted] of total()) {
      const left = cart.filter((row) => identity(row) === key).reduce((sum, row) => sum + row.quantity, 0);
      assert.ok(left >= wanted, `run ${run}: ${key}: ${left} left, ${wanted} planned`);
    }
  }
  assert.ok(complete > 500 && removed > 500 && cheaper > 500, `${complete} complete carts, ${removed} copies removed, ${cheaper} cheaper articles`);
});

finish("own article at a lower price, no other offer, removals keep every planned copy, random carts");
