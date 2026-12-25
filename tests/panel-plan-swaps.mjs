// Swap, Undo and a reload on the Plan screen (src/panel-plan-choices.mjs, swapCard and planFrom).
import assert from "node:assert/strict";
import { currentPlanChoices, currentRunPlan, runPlanOptimization, setPlanHold } from "../src/candidates-flow.mjs?v=20261225m5";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261225m5";
import { listingKey } from "../src/plan-choices.mjs?v=20261225m5";
import { capture, round, start, state, stockRow, suite } from "./helpers/december.mjs";
import { articlesOf, copies, panel, ready, september, stocked, total } from "./helpers/plan-choices.mjs";

const { test, finish } = suite("panel-plan-swaps");
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 0.005, `${what}: ${actual}, expected ${expected}`);

await test("choose 12, swap a card, reload, confirm: the plan on screen, with its articles, copies and total", async () => {
  await september();
  const one = panel();
  one.settle();
  await one.choices.choose(12);
  const view = one.settle(), offer = ready(view).filter(({ figure }) => figure.parcels <= 12 && figure.extra > 0.3).sort((a, b) => a.figure.extra - b.figure.extra)[0];
  assert.ok(offer);
  const before = total();
  const after = await one.done(one.choices.swap(offer.id));
  assert.ok(total() <= round(before + offer.figure.extra), `${total()} is not above ${before} + ${offer.figure.extra}`);
  assert.ok(state.optimizationResult.usedSellers.length <= 12);
  assert.equal(after.own.count, 1);
  const wanted = Object.values(state.desiredQuantityByCard).reduce((sum, count) => sum + count, 0);
  assert.equal(copies(state.optimizationResult), wanted);
  const shown = { total: total(), articles: articlesOf(state.optimizationResult) }, saved = one.choices.saved();
  assert.deepEqual([saved.parcels, saved.swaps.length, saved.swaps[0].card], [12, 1, offer.demand]);

  await september();
  const again = panel({ saved, ready: false });
  assert.equal(again.choices.view().waiting, true, "nothing can be confirmed until the stock is back");
  assert.deepEqual(again.choices.saved(), saved, "and the choices stay saved");
  again.ready = true;
  again.choices.sync();
  assert.deepEqual({ total: total(), articles: articlesOf(state.optimizationResult) }, shown, "at once, without a search");
  assert.equal(again.choices.view().waiting, false);
  again.settle();
  assert.deepEqual({ total: total(), articles: articlesOf(state.optimizationResult) }, shown, "and after it");
  assert.deepEqual(again.toasts, []);
  const plan = await buildConfirmedPlan(state.parsed, state.optimizationResult);
  near(plan.totals.selectedTotal, shown.total, "confirmed total");
  assert.deepEqual(plan.rows.filter((row) => row.selectedQuantity).map((row) => `${state.parsed.sellers[row.sellerIndex].sellerName}|${row.articleId || row.itemIndex}|${row.selectedQuantity}`).sort(), shown.articles);
});

await test("the calculation behind a swap keeps every choice and copy, and a plan is found again by its listings", async () => {
  stocked();
  runPlanOptimization();
  const choices = currentPlanChoices(), plan = currentRunPlan(), [first, second] = choices.cards().filter((card) => card.others.length);
  const locks = [{ card: second, other: second.others[0] }], from = choices.swapCard(second, second.others[0]).result;
  const alone = choices.switchCard(first, first.others[0], { from }), effect = choices.swapCard(first, first.others[0], { from, locks });
  assert.equal(effect.state, "ready");
  assert.ok(effect.total <= alone.total + 0.005, "moving the other cards too is never dearer than leaving them");
  for (const { card, other } of [...locks, { card: first, other: first.others[0] }]) {
    const used = effect.result.allocations.filter((entry) => entry.demandIndex === card.demandIndex);
    assert.deepEqual([...new Set(used.map(listingKey))], [listingKey(other.offer)], `${card.demand} stays at the chosen offer`);
  }
  for (const { result } of choices.parcelPlans({ locks, known: [plan] }).plans) {
    assert.ok(result.allocations.filter((entry) => entry.demandIndex === second.demandIndex).every((entry) => listingKey(entry) === listingKey(second.others[0].offer)), "a known plan without the choice is not an answer");
  }
  assert.equal(copies(effect.result), copies(plan));
  near(effect.extra, effect.total - from.selectedTotal, "the figure compares with the plan it was asked for");
  const keys = new Set(effect.result.allocations.map(listingKey));
  assert.deepEqual(articlesOf(choices.planFrom(keys)), articlesOf(effect.result));
  assert.equal(choices.planFrom(new Set([...keys].slice(1))), null, "one listing is gone: no plan with missing copies");
});

await test("undo of one choice and of all of them returns to the earlier total to the cent", async () => {
  await september();
  const one = panel();
  const first = one.settle(), base = total();
  const pickAt = (view, skip) => ready(view).filter(({ figure, demand }) => figure.extra > 0.2 && demand !== skip).sort((a, b) => a.figure.extra - b.figure.extra)[0];
  const a = pickAt(first);
  await one.choices.swap(a.id);
  const middle = one.settle(), afterA = total();
  assert.equal(middle.own.above, `€${round(afterA - base).toFixed(2)} above the cheapest`);
  const b = pickAt(middle, a.demand);
  await one.choices.swap(b.id);
  assert.equal(one.settle().own.count, 2);
  await one.done(one.choices.undo(b.demand));
  assert.equal(total(), afterA);
  await one.done(one.choices.swap(pickAt(one.settle(), a.demand).id));
  await one.done(one.undo()); // the toast
  assert.equal(total(), afterA);
  await one.choices.undoAll();
  assert.deepEqual([one.settle().own, total(), one.choices.saved()], [null, base, null]);
});

await test("undo while a level is chosen returns to that level, also when the swap needed another shipment", async () => {
  await september();
  const one = panel();
  one.settle();
  await one.choices.choose(11);
  const view = one.settle(), before = total();
  assert.ok(ready(view).every(({ figure }) => Number.isInteger(figure.parcels)));
  const more = ready(view).find(({ figure }) => figure.parcels > 11) || ready(view)[0];
  await one.done(one.choices.swap(more.id));
  await one.done(one.choices.undo(more.demand));
  assert.deepEqual([total(), state.optimizationResult.usedSellers.length], [before, 11]);
});

// ── audit of 25 Dec 2026: a number of shipments that cannot be reached any more ────────────
const madeSeller = (sellerName, items, sellerCountry = "Germany") => ({
  sellerName, sellerCountry, countrySource: "manual", shippingMethod: "", trackingStatus: "untracked", shippingValue: 0, trusteeValue: null,
  articleValue: items.reduce((sum, [, price]) => sum + price, 0), total: null,
  items: items.map(([cardName, price], index) => ({ id: `${sellerName}-${index}`, cardName, setName: "", condition: "NM", language: "English", quantity: 1, price }))
});
function madeCart(sellers) {
  setPlanHold(null);
  start({ sellers });
  state.candidateSellers = [];
}
const settled = (one) => { let view; for (let i = 0; i < 5; i += 1) view = one.settle(); return view; };

await test("a chosen number of shipments that newly read stock cannot reach is given up with a message, also after a reload", async () => {
  const cart = () => {
    const sellers = [madeSeller("S0", [["Card A", 5]]), madeSeller("S1", [["Card B", 4]])];
    sellers.forEach((seller, at) => Object.assign(seller.items[0], { articleId: String(1000 + at), productId: String(565 + at), foil: false }));
    return sellers;
  };
  // "Fresh" holds both cards, so one shipment is possible; then its Card B is sold.
  const stock = (sellers, both) => [capture("Fresh", sellers.slice(0, both ? 2 : 1).map((seller, at) => stockRow({ seller, item: seller.items[0] }, { sellerName: "Fresh", idArticle: String(9000 + at), price: 6 - at, available: 1 })))];
  for (const reload of [false, true]) {
    let sellers = cart();
    madeCart(sellers);
    state.candidateSellers = stock(sellers, true);
    let one = panel();
    one.settle();
    await one.done(one.choices.choose(1));
    assert.deepEqual([total(), state.optimizationResult.usedSellers.length, one.settle().waiting], [12.25, 1, false]);
    const saved = JSON.parse(JSON.stringify(one.choices.saved()));
    if (reload) { sellers = cart(); madeCart(sellers); state.candidateSellers = stock(sellers, false); one = panel({ saved }); }
    else { state.candidateSellers = stock(sellers, false); one.rerun(); }
    const view = settled(one);
    assert.deepEqual([view.waiting, one.choices.pending()], [false, false], reload ? "after a reload" : "stock read again");
    assert.deepEqual([total(), state.optimizationResult.usedSellers.length], [11.5, 2]);
    assert.equal(one.choices.saved(), null, "the number of shipments is given up");
    assert.match(one.toasts.at(-1), /1 shipment is no longer possible/);
  }
});

await test("a second swap of the same card keeps the extra shipment it needs, and Undo goes back to the chosen number", async () => {
  madeCart([
    madeSeller("S0", [["Card A", 12.95], ["Card B", 0.52], ["Card C", 3.13]], "Austria"),
    madeSeller("S1", [["Card A", 10.18], ["Card C", 4.03]]),
    madeSeller("S2", [["Card A", 13.81], ["Card B", 0.68]], "Netherlands"),
    madeSeller("S3", [["Card A", 11.04], ["Card C", 2.91]])
  ]);
  const one = panel();
  one.settle();
  await one.done(one.choices.choose(1));
  assert.equal(state.optimizationResult.usedSellers.length, 1);
  await one.done(one.choices.swap("0|1:0"));
  one.settle();
  await one.done(one.choices.swap("0|2:0"));
  const view = settled(one), saved = one.choices.saved();
  assert.deepEqual([view.waiting, one.choices.pending()], [false, false]);
  assert.deepEqual([saved.parcels, saved.swaps.map((swap) => [swap.card, swap.seller, swap.parcels])], [1, [["Card A", "s2", 2]]], "one shipment stays the wish, the swap carries the second");
  assert.equal(state.optimizationResult.usedSellers.length, 2);
  await one.done(one.choices.undo("Card A"));
  settled(one);
  assert.deepEqual([state.optimizationResult.usedSellers.length, one.choices.saved().parcels, one.choices.pending()], [1, 1, false]);
});

await test("the Undo of a message never brings back a plan of offers read before the last reading", async () => {
  const sellers = [madeSeller("S0", [["Card A", 5]]), madeSeller("S1", [["Card B", 4]])];
  sellers.forEach((seller, at) => Object.assign(seller.items[0], { articleId: String(1000 + at), productId: String(565 + at), foil: false }));
  const row = (at, changes) => stockRow({ seller: sellers[at], item: sellers[at].items[0] }, changes);
  // "Fresh" sells Card A for 1,00 €, until the stock is read again.
  const stock = (cheap) => [
    capture("Fresh", [...(cheap ? [row(0, { sellerName: "Fresh", idArticle: "9000", price: 1, available: 1 })] : []), row(1, { sellerName: "Fresh", idArticle: "9001", price: 4.2, available: 1 })]),
    capture("Other", [row(0, { sellerName: "Other", idArticle: "9100", price: 5.5, available: 1 })])
  ];
  const planned = () => state.optimizationResult.selectedOffers.map((offer) => String(offer.articleId));
  madeCart(sellers);
  state.candidateSellers = stock(true);
  const one = panel();
  const swap = ready(one.settle()).find((offer) => offer.demand === "Card A" && offer.offer.sellerName !== "Fresh");
  assert.ok(planned().includes("9000"));
  await one.done(one.choices.swap(swap.id));
  one.settle();
  const undo = one.undo;
  assert.equal(typeof undo, "function");
  state.candidateSellers = stock(false);
  one.rerun();
  one.settle();
  undo();
  await new Promise((resolve) => setTimeout(resolve));
  settled(one);
  assert.ok(!planned().includes("9000"), `the sold offer is planned: ${planned()}`);
  assert.match(one.toasts.at(-1), /read again/);
});

finish("choose, swap, undo, reload, confirm");
