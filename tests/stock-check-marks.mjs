// The marks on the cart page and the counts in Check while a plan with seller stock is carried out:
// copies the plan buys are never marked REMOVE, whatever article IDs and rows Cardmarket gives them.
import assert from "node:assert/strict";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261228b1";
import { applyWantsCapture } from "../src/candidates-flow.mjs?v=20261228b1";
import { planProgress } from "../src/plan-progress.mjs?v=20261228b1";
import { SOURCES, addsOf, capture, cartResult, extension, findItem, groupsNow, itemsOf, listData, plain, round, state, stockRow, suite, withStock, wizardResult } from "./helpers/december.mjs";

console.info = console.debug = () => {}; // run times of the optimizer
const { test, finish } = suite("stock-check-marks");
const { buildCheckProgress, matchRowsToPlan, markLabel } = extension.CartforgeMatching;
const ENTITY = "Crystalline Entity";
const want = (name, quantity) => { state.desiredQuantityByCard[groupsNow().find((group) => group.offers.some((offer) => offer.cardName === name))?.cardName] = quantity; };
const planOf = (result) => buildConfirmedPlan(state.parsed, result, { cartFingerprint: "sha256:test", confirmedAt: "2026-12-23T12:00:00.000Z" });
const orders = (list) => (list.length < 2 ? [list] : list.flatMap((one, index) => orders(list.filter((_, at) => at !== index)).map((rest) => [one, ...rest])));

// cart: { sellerName: [row, …] } → marks per seller, and what Check says.
function look(plan, cart) {
  const sellers = Object.entries(cart).map(([name, items]) => ({ name, items }));
  const marks = Object.fromEntries(sellers.map(({ name, items }) => {
    const seller = plan.sellers.find((one) => one.sellerDisplayName === name);
    return [name, plain(matchRowsToPlan(items, plan.rows.filter((row) => row.sellerIndex === seller?.sellerIndex), { sellerDecision: seller?.decision }))];
  }));
  return { marks, progress: planProgress(plan, plain(buildCheckProgress(plan, { health: { ok: true }, sellers }))) };
}
const pageRow = (item, changes = {}) => ({
  articleId: String(item.articleId), productId: String(item.productId || ""), cardName: item.cardName, collectorNumber: item.collectorNumber,
  condition: item.condition, language: item.language, foil: item.foil, quantity: item.quantity, price: item.price, ...changes
});
const cartPage = () => Object.fromEntries(state.parsed.sellers.map((seller) => [seller.sellerName, seller.items.map((item) => pageRow(item))]));

// ── the reported cases ──────────────────────────────────────────────────────────────────────
for (const [source, prepare] of SOURCES) await test(`${source}: a look-alike lot tops up the cart's copy, and the cart ends as planned`, async () => {
  prepare();
  const own = findItem(ENTITY), name = own.seller.sellerName;
  want(ENTITY, 3);
  const { result } = withStock([capture(name, [stockRow(own, { idArticle: "777", available: 6 })])]);
  const plan = await planOf(result);
  assert.deepEqual(plan.rows.filter((row) => row.cardName === ENTITY).map((row) => [row.articleId, row.decision, row.selectedQuantity]),
    [[own.item.articleId, "selected", 1], ["777", "add", 2]]);
  assert.equal(result.selectedOffers.filter((offer) => offer.cardName === ENTITY).reduce((sum, offer) => sum + offer.requiredQuantity * offer.unitPrice, 0), 15);

  const others = cartPage()[name].filter((row) => row.cardName !== ENTITY);
  for (const rows of [[["888", 2], [own.item.articleId, 1]], [["888", 1], ["889", 2]], [["888", 3]], [[own.item.articleId, 3]], [["777", 3]], [["888", 1], ["889", 1], ["890", 1]]]) {
    for (const ordered of orders(rows)) {
      const { marks, progress } = look(plan, { ...cartPage(), [name]: [...ordered.map(([articleId, quantity]) => pageRow(own.item, { articleId, quantity })), ...others] });
      assert.deepEqual([...new Set(marks[name].map(markLabel))], ["KEEP"], JSON.stringify(ordered));
      assert.equal(progress.state, "done", JSON.stringify(ordered));
    }
  }
  const { marks, progress } = look(plan, { ...cartPage(), [name]: [pageRow(own.item, { quantity: 4 }), ...others] });
  assert.equal(markLabel(marks[name][0]), "KEEP 3 OF 4");
  assert.deepEqual([progress.state, progress.totals.toRemove, progress.totals.missing + progress.totals.toAdd], ["open", 1, 0]);
});

await test("a plan that replaces a look-alike copy (confirmed before, or bound by a wants rule) never marks the new copies REMOVE", () => {
  const row = (changes) => ({ sellerIndex: 0, cardName: ENTITY, condition: "Near Mint", language: "English", unitPrice: 5, quantity: 1, selectedQuantity: 0, decision: "rejected", ...changes });
  const plan = { optimizationSessionId: "s", sellers: [{ sellerIndex: 0, sellerDisplayName: "S", decision: "keep" }],
    rows: [row({ articleId: "1" }), row({ articleId: "777", decision: "add", quantity: 0, selectedQuantity: 3, addQuantity: 3 })] };
  const item = (articleId, quantity) => ({ articleId, cardName: ENTITY, condition: "NM", language: "English", quantity, price: "5,00 €" });
  const seen = (...items) => { const { marks, progress } = look(plan, { S: items }); return [marks.S.map(markLabel), progress.state, progress.totals.toRemove, progress.totals.toAdd]; };
  assert.deepEqual(seen(item("888", 3)), [["KEEP"], "done", 0, 0]);
  assert.deepEqual(seen(item("1", 1), item("888", 3)), [["REMOVE", "KEEP"], "open", 1, 0]);
  assert.deepEqual(seen(item("888", 3), item("1", 1)), [["KEEP", "REMOVE"], "open", 1, 0]);
  assert.deepEqual(seen(item("1", 1)), [["REMOVE"], "open", 1, 3], "nothing was added yet: as the plan says");
  for (const id of ["1", "777", "888"]) {
    assert.deepEqual(seen(item(id, 4)), [["KEEP 3 OF 4"], "open", 1, 0], id);
    assert.deepEqual(seen(item(id, 3)), [["KEEP"], "done", 0, 0], id);
  }
});

await test("added first, then the Wizard result: the bigger row on top is not cut", async () => {
  wizardResult();
  const own = findItem(ENTITY), name = own.seller.sellerName;
  want(ENTITY, 3);
  const { result } = withStock([capture(name, [stockRow(own, { available: 6 })])]);
  const plan = await planOf(result);
  const others = cartPage()[name].filter((row) => row.cardName !== ENTITY);
  for (const rows of orders([pageRow(own.item, { articleId: "901", quantity: 2 }), pageRow(own.item, { articleId: "902", quantity: 1 })])) {
    const { marks, progress } = look(plan, { ...cartPage(), [name]: [...rows, ...others] });
    assert.deepEqual(marks[name].slice(0, 2).map(markLabel), ["KEEP", "KEEP"]);
    assert.equal(progress.state, "done");
  }
});

// ── real removals ───────────────────────────────────────────────────────────────────────────
await test("another language, foil state, version or price is a real removal, with old or new article IDs", () => {
  const base = { sellerIndex: 0, cardName: ENTITY, condition: "Near Mint", language: "English", foil: false, productId: "7", unitPrice: 5, quantity: 1 };
  for (const change of [{ language: "German" }, { foil: true }, { productId: "8" }, { unitPrice: 6 }, { condition: "Good" }]) {
    const rows = [{ ...base, ...change, articleId: "1", selectedQuantity: 0, decision: "rejected" }, { ...base, articleId: "2", quantity: 0, selectedQuantity: 1, addQuantity: 1, decision: "add" }];
    const item = (row, articleId) => pageRow({ ...row, articleId }, { price: row.unitPrice, quantity: 1 });
    for (const [first, second] of [["1", "2"], ["91", "92"], ["1", "92"]]) {
      for (const items of orders([item(rows[0], first), item(rows[1], second)])) {
        const labels = matchRowsToPlan(items, rows, { sellerDecision: "keep" }).map((mark, index) => [items[index].articleId, markLabel(mark)]);
        assert.deepEqual(Object.fromEntries(labels), { [first]: "REMOVE", [second]: "KEEP" }, JSON.stringify(change));
      }
    }
    assert.equal(markLabel(matchRowsToPlan([item(rows[0], "91")], rows, { sellerDecision: "keep" })[0]), "REMOVE", `alone: ${JSON.stringify(change)}`);
  }
});

await test("the exact price goes before the older or newer one", () => {
  const base = { cardName: ENTITY, condition: "Near Mint", quantity: 1 };
  const rows = [{ ...base, unitPrice: 5, currentUnitPrice: 6, selectedQuantity: 1, decision: "selected" }, { ...base, unitPrice: 6, selectedQuantity: 0, decision: "rejected" }];
  for (const items of orders([{ ...base, price: 6 }, { ...base, price: 5 }])) {
    assert.deepEqual(matchRowsToPlan(items, rows, {}).map((mark, index) => [items[index].price, markLabel(mark)]).sort(), [[5, "KEEP"], [6, "REMOVE"]]);
  }
});

await test("a different language at the same price is replaced, not topped up", async () => {
  cartResult();
  const own = findItem(ENTITY);
  want(ENTITY, 3);
  for (const change of [{ language: "German" }, { condition: "Mint" }, { price: 4.99 }]) {
    const { result } = withStock([capture(own.seller.sellerName, [stockRow(own, { idArticle: "777", available: 6, ...change })])]);
    assert.deepEqual(addsOf(result).map((offer) => offer.requiredQuantity), [3], JSON.stringify(change));
  }
});

await test("a cart copy the user excluded is not kept as a top-up", async () => {
  cartResult();
  const own = findItem(ENTITY);
  want(ENTITY, 3);
  const { makeVariantKey } = await import("../src/offer-groups.mjs?v=20261228b1");
  const group = groupsNow().find((one) => one.offers.some((offer) => offer.cardName === ENTITY));
  const cartOffer = group.offers.find((offer) => offer.articleId === own.item.articleId);
  const captures = [capture(own.seller.sellerName, [stockRow(own, { idArticle: "777", available: 6, expansion: "Some Set" })])];
  state.variantPreferences = { [group.cardName]: { [makeVariantKey(cartOffer)]: "exclude" } };
  const { result } = withStock(captures);
  if (addsOf(result).length) assert.deepEqual(addsOf(result).map((offer) => offer.requiredQuantity), [3]);
  assert.equal(result.selectedOffers.some((offer) => offer.articleId === own.item.articleId), false);
});

// ── any plan from any stock ─────────────────────────────────────────────────────────────────
function random(seed) { return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }
const alike = (left, right) => ["cardName", "productId", "language", "foil", "condition"].every((field) => String(left[field]) === String(right[field]));
const codes = extension.CartforgeWantsParser.normalizeCondition;

await test("random plans: a cart that follows the plan is done, and following the marks gets there", async () => {
  const next = random(777), pick = (list) => list[Math.floor(next() * list.length)], int = (from, to) => from + Math.floor(next() * (to - from + 1));
  const shuffle = (list) => { const left = [...list], out = []; while (left.length) out.push(left.splice(Math.floor(next() * left.length), 1)[0]); return out; };
  let plans = 0, withAdds = 0, failed = [];
  for (let run = 0; run < Number(process.env.CHECK_RUNS || 300); run += 1) {
    const [source, prepare] = pick(SOURCES);
    prepare();
    if (next() < 0.4) applyWantsCapture({ data: listData });
    for (const { item } of itemsOf(state.parsed)) if (next() < 0.1) want(item.cardName, item.quantity + int(1, 2));
    let id = 8000;
    const captures = shuffle(state.parsed.sellers).slice(0, int(1, 6)).map((seller) => capture(seller.sellerName, seller.items.flatMap((item) => {
      const price = next() < 0.5 ? item.price : round(item.price * pick([0.8, 0.98, 1.05]));
      const own = next() < 0.6 ? [stockRow({ seller, item }, { price, available: int(1, 6) })] : [];
      const twins = Array.from({ length: int(0, 2) }, () => stockRow({ seller, item }, {
        idArticle: String(id++), price: next() < 0.6 ? price : pick([item.price, round(item.price * 0.9)]), available: int(1, 8), language: next() < 0.85 ? item.language : "German"
      }));
      return [...own, ...twins];
    }), { sellerCountry: seller.sellerCountry }));
    const { result } = withStock(captures);
    if (result.partialPlan) continue;
    const plan = await planOf(result);
    plans += 1;
    if (addsOf(result).length) withAdds += 1;
    assert.equal(round(result.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity * offer.unitPrice, 0)), round(result.cardTotal), `run ${run}: topping up keeps the total`);
    for (const row of plan.rows.filter((one) => one.decision === "rejected")) {
      const today = row.currentUnitPrice ?? row.unitPrice;
      assert.ok(!plan.rows.some((add) => add.decision === "add" && add.sellerIndex === row.sellerIndex && add.productId === row.productId && add.language === row.language
        && codes(add.condition) === codes(row.condition) && add.foil === itemsOf(state.parsed).find(({ item }) => item.articleId === row.articleId).item.foil && Math.abs(add.unitPrice - today) < 0.005), `run ${run}: removes and adds the same ${row.cardName}`);
    }

    // What the cart page holds: one lot of copies per plan row; `keep` = the plan buys them.
    const lots = [];
    const lot = (row, quantity, keep, changes = {}) => {
      if (!quantity) return;
      const item = row.decision === "add" ? null : state.parsed.sellers[row.sellerIndex].items[row.itemIndex];
      const today = row.currentUnitPrice ?? row.unitPrice;
      lots.push({ seller: plan.sellers.find((one) => one.sellerIndex === row.sellerIndex).sellerDisplayName, keep, quantity,
        row: { ...pageRow(item || row), condition: codes(row.condition), price: next() < 0.5 ? today : row.unitPrice, today, ...changes } });
    };
    for (const row of plan.rows) {
      const newId = () => (next() < 0.5 ? { articleId: String(id++) } : {});
      if (row.decision === "add") {
        const first = int(0, row.addQuantity);
        lot(row, first, true, newId());
        lot(row, row.addQuantity - first, true, { articleId: String(id++) });
      } else {
        const changes = source === "Wizard result" ? newId() : {};
        lot(row, row.selectedQuantity, true, changes);
        lot(row, row.quantity - row.selectedQuantity, false, changes);
      }
    }
    const pageOf = (some) => {
      const cart = {};
      const always = next() < 0.5;
      for (const { seller, row, quantity } of shuffle(some)) {
        const rows = (cart[seller] ||= []);
        const same = rows.find((one) => one.articleId === row.articleId) || (always && rows.find((one) => alike(one, row) && one.today === row.today));
        if (same) same.quantity += quantity; else rows.push({ ...row, quantity });
      }
      return cart;
    };
    const problem = (title, cart, { marks, progress }) => failed.push(`run ${run} ${source}: ${title} ${JSON.stringify(Object.entries(marks).flatMap(([name, list]) => list.map((mark, index) => [name, cart[name][index].articleId, cart[name][index].cardName, cart[name][index].language, cart[name][index].price, cart[name][index].quantity, markLabel(mark)])).filter((one) => one.at(-1) !== "KEEP"))} ${JSON.stringify(progress.totals)}`);

    // 1. The user did exactly what the plan says.
    const final = pageOf(lots.filter((one) => one.keep));
    const ended = look(plan, final);
    if (ended.progress.state !== "done" || Object.values(ended.marks).flat().some((mark) => mark.status !== "keep")) problem("followed the plan", final, ended);
    // 2. The user added everything and now follows the marks.
    const cart = pageOf(lots);
    const before = look(plan, cart);
    const surplus = lots.filter((one) => !one.keep).reduce((sum, one) => sum + one.quantity, 0);
    if (before.progress.totals.toRemove !== surplus || before.progress.totals.toAdd + before.progress.totals.missing + before.progress.totals.unknown) problem(`${surplus} copies too many`, cart, before);
    const cleaned = Object.fromEntries(Object.entries(cart).map(([name, rows]) => [name, rows.flatMap((row, index) => {
      const mark = before.marks[name][index];
      return mark.status === "remove" ? [] : [{ ...row, quantity: mark.status === "reduce" ? mark.keepQty : row.quantity }];
    })]));
    const after = look(plan, cleaned);
    if (after.progress.state !== "done") problem("followed the marks", cleaned, after);
  }
  if (process.env.CHECK_RUNS) console.log(`${plans} plans, ${withAdds} with additions, ${new Set(failed.map((one) => one.split(" ")[1])).size} plans fail`);
  assert.ok(withAdds > 30, `${withAdds} plans with additions`);
  assert.deepEqual(failed.slice(0, 5), []);
});

finish("top-up instead of replace, new article IDs, joined and split rows, real removals, random plans");
