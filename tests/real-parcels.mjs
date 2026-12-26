// What the cart shows against what the plan counted: sellers who only ship tracked (the sign on their offers) and
// parcels that cost more than planned (src/plan-parcels.mjs), on the December cart and Wizard result.
import assert from "node:assert/strict";
import { applyStepModel, drawApplyStep } from "../src/panel-step-apply.mjs?v=20261230a1";
import { lastInputs, planChoicesInput, planHold, runPlanOptimization, setPlanHold } from "../src/candidates-flow.mjs?v=20261230a1";
import { planProblem } from "../src/cart-optimizer.mjs?v=20261230a1";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261230a1";
import { exactRows } from "../src/exact-plan.mjs?v=20261230a1";
import { buildHold, carryProgress, planBase } from "../src/plan-hold.mjs?v=20261230a1";
import { dearerParcels, realParcels, withRealParcels } from "../src/plan-parcels.mjs?v=20261230a1";
import { cartRecord, planProgress } from "../src/plan-progress.mjs?v=20261230a1";
import { buildSellerShippingRecords } from "../src/shipping-calibration.mjs?v=20261230a1";
import { SOURCES, capture, extension, itemsOf, plain, read, round, state, stockRow, suite, withStock } from "./helpers/december.mjs";
import { highs } from "./helpers/exact.mjs";
import { fakeDocument } from "./helpers/fake-dom.mjs";

const { test, finish } = suite("real-parcels");
console.info = () => {};
const { parcelCosts } = extension.CartforgeMatching, AT = "2026-12-24T12:00:00.000Z";

// ── the sign ───────────────────────────────────────────────────────────────────────────────
const PAGE = await read("fixtures/wants-page-sample.html"), URL_OF = "https://www.cardmarket.com/en/Magic/Users/SomeSeller/Offers/Singles?idWantslist=90000001";
const offersWith = (sign) => plain(extension.CartforgeWantsParser.parseWantsPage(PAGE.replace('<div class="price-container">', `<div class="price-container">${sign}`), URL_OF, AT).offers);

await test("the signs about shipping are read as Cardmarket words them, and their absence changes nothing", () => {
  const plainOffers = offersWith("");
  assert.ok(plainOffers.length > 1 && plainOffers.every((offer) => !("trackedOnly" in offer) && !("unavailable" in offer)));
  const places = [(sign) => offersWith(sign), (sign) => plain(extension.CartforgeWantsParser.parseWantsPage(PAGE.replace(/(<div class="col-seller[^>]*>)/, `$1${sign}`), URL_OF, AT).offers)];
  for (const [text, field] of [["Only &lt;strong&gt;tracked shipping&lt;/strong&gt; to Germany.", "trackedOnly"], ["Untracked shipping is not eligible from this seller.", "trackedOnly"],
    ["You cannot buy the offered item, because the seller does not ship to your country. Choose another one.", "unavailable"]]) {
    for (const attribute of ["aria-label", "data-bs-original-title"]) for (const place of places) {
      const [first, ...others] = place(`<span class="fonticon-check-circle extra-small color-primary" ${attribute}="${text}"></span>`);
      assert.deepEqual(first, { ...plainOffers[0], [field]: true }, `${text} ${attribute}`);
      assert.deepEqual(others, plainOffers.slice(1));
    }
  }
  for (const text of ["Offers untracked shipping", "Only untracked shipping", "Tracked shipping"]) assert.deepEqual(offersWith(`<span title="${text}"></span>`), plainOffers, text);
});
await test("an offer of a seller who does not ship here reaches no plan", async () => {
  const { stockCaptures } = await import("../src/candidates-flow.mjs?v=20261230a1"), before = state.candidateSellers;
  const own = { sellerName: "Fresh01", offers: [{ idArticle: "1" }, { idArticle: "2", unavailable: true }] }, other = { sellerName: "Fresh02", offers: [{ idArticle: "3" }] };
  state.candidateSellers = [own, other];
  const [first, second] = stockCaptures();
  assert.deepEqual(first.offers.map((offer) => offer.idArticle), ["1"]);
  assert.equal(second, other);
  assert.equal(stockCaptures()[0], first, "the same object, or every look would count as new stock");
  state.candidateSellers = before;
});

const untracked = (record) => !(record.tracked === true || record.tracked === "tracked");
await test("one offer with the sign: no untracked price for that seller, in the plan and in the exact calculation", () => {
  for (const [source, load] of SOURCES) {
    const seen = {};
    for (const sign of [false, true]) {
      load();
      const [row, other] = itemsOf(state.parsed).filter(({ item }) => item.price < 20).sort((a, b) => b.item.price - a.item.price).slice(0, 2);
      const stock = capture("Fresh01", [row, other].map((one, index) => ({ ...stockRow(one, { idArticle: `99${index}`, price: 0.05, available: 4, sellerName: "Fresh01" }), ...(sign && index ? { trackedOnly: true } : {}) })), { sellerCountry: "Germany" });
      const { result } = withStock([stock]), cost = result.sellerCosts.find(({ sellerIndex }) => lastInputs().sellers[sellerIndex].sellerName === "Fresh01");
      const input = planChoicesInput(), index = input.sellers.findIndex((seller) => seller.sellerName === "Fresh01");
      assert.equal(planProblem(input.sellers, input.every).shippingCalibration.recordsBySellerIndex.get(index).some(untracked), !sign, source);
      const [{ result: exact }] = exactRows({ highs, input, job: { start: input.plan.allocations, rows: 1 } });
      const exactCost = exact.sellerCosts.find(({ sellerIndex }) => sellerIndex === index);
      for (const one of [cost, exactCost]) if (one) assert.equal(one.trackingStatus, sign ? "tracked" : "untracked", source);
      seen[sign] = round(exact.selectedTotal);
    }
    assert.ok(seen.true > seen.false, `${source}: ${JSON.stringify(seen)}`);
  }
});

await test("an untracked price that was seen at the seller stays, the table's untracked rows go", () => {
  SOURCES[0][1]();
  const sellers = state.parsed.sellers, index = sellers.findIndex((seller) => seller.observedShipping?.categories?.letter > 0);
  const rows = (trackedOnly) => buildSellerShippingRecords({ shippingRecords: planProblem(sellers, []).shippingRecords, sellers: sellers.map((seller, at) => (at === index ? { ...seller, trackedOnly } : seller)) }).recordsBySellerIndex.get(index).filter(untracked);
  assert.ok(rows(true).length > 0 && rows(true).every((row) => Math.abs(row.price - sellers[index].observedShipping.categories.letter) < 0.005 || Math.abs(row.price - sellers[index].observedShipping.selected.price) < 0.005));
  assert.ok(rows(false).length > rows(true).length);
});

// ── the cart's own figures ─────────────────────────────────────────────────────────────────
await test("shipping and fee of every parcel of the two real carts add up to its total", async () => {
  let fees = 0;
  for (const name of ["2026-09", "2026-12"]) for (const seller of JSON.parse((await read(`fixtures/real-cart-${name}.txt`)).replace(/^\s*CARTFORGE_CART=/, "")).sellers) {
    const costs = plain(parcelCosts(seller.rawText));
    assert.ok(costs && costs.shipping >= 0 && costs.method, `${name} ${seller.sellerName}: ${JSON.stringify(costs)}`);
    fees += costs.fee > 0;
  }
  assert.ok(fees >= 5);
  assert.deepEqual(plain(parcelCosts("Article Value\n35,00 €\nShipping\n22,65 €\nTrustee Service\n0,18 €\nTotal\n57,83 €\nSelect shipping method\nBpost Parcel (22,65 €) max. Weight: 10000g")), { articleValue: 35, shipping: 22.65, fee: 0.18, method: "Bpost Parcel" });
  assert.deepEqual(plain(parcelCosts("Contents1 Articles\nArticle Value35,00 €\nShipping22,65 €\nTrustee Service0,18 €\nTotal57,83 €\nSelect shipping method\nBpost Parcel (22,65 €) max. Weight: 10000g")), { articleValue: 35, shipping: 22.65, fee: 0.18, method: "Bpost Parcel" });
  for (const text of ["", "Article Value\n35,00 €\nShipping\nto be decided\nTotal\n57,83 €", "Article Value\n35,00 €\nShipping\n1,25 €\nTotal\n57,83 €"]) assert.equal(parcelCosts(text), null);
});

const stockOf = () => {
  const rows = itemsOf(state.parsed).sort((a, b) => b.item.price - a.item.price).slice(1, 6);
  const offers = (name, cut) => rows.map((row, index) => stockRow(row, { idArticle: `${cut}${index}77`, price: Math.max(0.02, round(row.item.price * (1 - cut / 100))), available: Math.max(1, row.item.quantity), sellerName: name }));
  return [capture("Fresh01", offers("Fresh01", 40)), capture("Fresh02", offers("Fresh02", 38))];
};
async function planNow() {
  setPlanHold(null);
  const { result } = withStock(stockOf()), plan = plain(await buildConfirmedPlan(state.parsed, result));
  return { result, plan, base: plain(planBase(plan.optimizationSessionId, result, lastInputs())) };
}
const costOf = (seller) => ({ shipping: seller.shippingAssumption.value, fee: seller.trusteeAssumption.value });
// The cart page with everything the plan buys; more: seller name → what its parcel costs more than planned.
function cartPage(plan, more = {}, change = () => {}) {
  const bought = plan.rows.flatMap((row, index) => (row.decision === "add" || row.decision === "selected" ? [{ row: index, quantity: row.addQuantity || row.selectedQuantity, sellerIndex: row.sellerIndex, value: (row.currentUnitPrice ?? row.unitPrice) * (row.addQuantity || row.selectedQuantity) }] : []));
  const record = { schemaVersion: 1, sessionId: plan.optimizationSessionId, status: "ok", message: "", loadedAt: AT, updatedAt: AT, rows: bought.map(({ row, quantity }) => ({ row, quantity, sellerName: plan.rows[row].sellerDisplayName })),
    parcels: plan.sellers.filter((seller) => bought.some((one) => one.sellerIndex === seller.sellerIndex)).map((seller) => ({ sellerName: seller.sellerDisplayName, articleValue: round(bought.filter((one) => one.sellerIndex === seller.sellerIndex).reduce((sum, one) => sum + one.value, 0)),
      shipping: round(costOf(seller).shipping + (more[seller.sellerDisplayName] || 0)), fee: costOf(seller).fee, method: "Tracked Letter" })) };
  change(record);
  return record;
}
const fresh = (plan) => plan.sellers.find((seller) => seller.sellerDisplayName.startsWith("Fresh")).sellerDisplayName;

await test("dearer, equal and cheaper parcels, and carts that say nothing about the plan", async () => {
  for (const [source, load] of SOURCES) {
    load();
    const { plan } = await planNow(), name = fresh(plan), count = (more, change) => dearerParcels(realParcels(plan, cartPage(plan, more, change))).map((one) => [one.sellerName, one.difference]);
    const all = realParcels(plan, cartPage(plan));
    assert.equal(all.length, cartPage(plan).parcels.length, `${source}: every parcel can be compared`);
    assert.ok(all.every((one) => one.difference === 0), source);
    assert.deepEqual([count({ [name]: 2 }), count({ [name]: 0.5 }), count({ [name]: 0.51 }), count({ [name]: -2 })], [[[name, 2]], [], [[name, 0.51]], []], source);
    // Not the planned parcel: a card is missing, one more lies in it, other prices, the summary could not be read.
    const at = (record) => record.rows.findIndex((row) => row.sellerName === name);
    assert.deepEqual(count({ [name]: 2 }, (record) => record.rows.splice(at(record), 1)), []);
    assert.deepEqual(count({ [name]: 2 }, (record) => record.rows.push({ row: null, quantity: 1, sellerName: name, cardName: "Black Lotus" })), []);
    assert.deepEqual(count({ [name]: 2 }, (record) => { record.parcels.find((one) => one.sellerName === name).articleValue += 1; }), []);
    assert.deepEqual(count({ [name]: 2 }, (record) => { delete record.parcels; }), []);
    assert.deepEqual(count({ [name]: 2 }, (record) => { record.sessionId = "another plan"; }), []);
  }
});

async function planAgain(hold) {
  setPlanHold(plain(hold));
  const result = runPlanOptimization(), plan = plain(await buildConfirmedPlan(state.parsed, result, { leftOver: planHold().added })), carried = plain(carryProgress(plan, planHold()));
  return { result, plan, carried, progress: planProgress(plan, cartRecord(plan, carried.added, carried.check)) };
}
await test("planning again counts the real price of exactly that parcel and keeps the cart", async () => {
  for (const [source, load] of SOURCES) {
    load();
    const { result, plan, base } = await planNow(), name = fresh(plan), record = cartPage(plan, { [name]: 2 }), progress = planProgress(plan, record);
    const parcels = realParcels(plan, record), next = await planAgain(buildHold({ plan, progress, base, parcels, at: AT }));
    assert.equal(round(next.result.selectedTotal), round(result.selectedTotal + 2), `${source}: the same plan at its real price`);
    assert.equal(next.progress.state, "done", `${source}: nothing is asked for again`);
    assert.deepEqual(dearerParcels(realParcels(next.plan, cartPage(next.plan))), []);
    const real = next.plan.sellers.find((seller) => seller.sellerDisplayName === name), before = plan.sellers.find((seller) => seller.sellerDisplayName === name);
    assert.equal(round(costOf(real).shipping + costOf(real).fee), round(costOf(before).shipping + costOf(before).fee + 2));
    // The price is still known when the next plan is made for another reason.
    assert.equal(buildHold({ plan: next.plan, progress: next.progress, base, previous: planHold(), at: AT }).parcels.length, parcels.length);
  }
});

await test("a parcel much dearer than planned: its cards may move, and what stays behind is named to remove", async () => {
  for (const [source, load] of SOURCES) {
    load();
    const { plan, base } = await planNow(), name = fresh(plan), record = cartPage(plan, { [name]: 60 }), progress = planProgress(plan, record), parcels = realParcels(plan, record);
    const stay = await planAgain(buildHold({ plan, progress, base, parcels, at: AT })), move = await planAgain(buildHold({ plan, progress, base, parcels, free: [name], at: AT }));
    assert.ok(move.result.selectedTotal < stay.result.selectedTotal - 10, `${source}: ${move.result.selectedTotal} / ${stay.result.selectedTotal}`);
    const left = move.plan.rows.filter((row) => row.leftOver);
    assert.ok(left.length > 0 && left.every((row) => row.sellerDisplayName === name && row.decision === "rejected"), source);
    for (const row of plan.rows.filter((one) => one.decision === "add" && one.sellerDisplayName !== name)) assert.ok(move.plan.rows.some((one) => one.decision === "add" && one.articleId === row.articleId), `${source}: other cards stay`);
    const index = move.plan.rows.indexOf(left[0]);
    assert.deepEqual([move.progress.rows[index].state, move.progress.rows[index].remove], ["remove", left[0].quantity]);
    // The cart page finds that row by itself, and it goes once it is removed.
    const items = left.map((row) => ({ articleId: row.articleId, productId: row.productId, cardName: row.cardName, setName: row.setName, condition: row.condition, language: row.language, foil: row.foil, price: row.unitPrice, quantity: row.quantity }));
    const page = plain(extension.CartforgeMatching.buildCheckProgress(move.plan, { sellers: plain([{ name, items }]) }));
    assert.deepEqual(page.rows.map((row) => move.plan.rows[row.row]?.leftOver), items.map(() => true), source);
    const model = applyStepModel({ plan: move.plan, progress: move.progress, checked: true, activePage: { type: "other" } });
    assert.ok(model.groups.find((group) => group.id === "rem").blocks.some((block) => block.name === name), source);
  }
  setPlanHold(null);
});

await test("a Wizard's own parcel and a typed price give way to the cart", () => {
  const articles = [{ articleId: "1", price: 30, quantity: 1 }], parcel = [{ sellerName: "a", articles, real: 5.3, capturedAt: AT }];
  const [observed, typed, other] = withRealParcels([
    { sellerName: "A", shippingCostObserved: true, items: [{ articleId: "1", quantity: 1, price: 30 }], wizardShipments: [{ articles, shipping: 3, capturedAt: AT }] },
    { sellerName: "A", items: [], shippingCostOverride: 3 }, { sellerName: "B", items: [] }], parcel);
  assert.deepEqual([observed.shippingCostOverride, observed.wizardShipments.map((one) => one.shipping)], [5.3, [5.3]]);
  assert.equal(typed.shippingCostOverride, 5.15, "without the fee of 0.15 €");
  assert.deepEqual(other, { sellerName: "B", items: [] });
});

await test("Apply names the parcel and offers one press, also when the cart is finished", async () => {
  SOURCES[0][1]();
  const { plan } = await planNow(), name = fresh(plan), record = cartPage(plan, { [name]: 1.2 }), progress = planProgress(plan, record), parcels = dearerParcels(realParcels(plan, record));
  const summary = { total: "€1.00", saving: { text: "", tone: "" }, badge: null, shipments: 2, shipmentsLabel: { text: "shipments", fewer: "" } };
  const { Node } = fakeDocument(), calls = [];
  const drawn = (model) => { const root = new Node("div"); drawApplyStep(root, model, (action) => calls.push(action)); return root; };
  const root = drawn(applyStepModel({ plan, progress, checked: true, summary, parcels }));
  assert.match(root.text, new RegExp(`Your cart is ready.*Shipping from ${name} is €1\\.20 dearer than planned.*Your cart: €[\\d.]+ \\(Tracked Letter\\).*Plan again with €[\\d.]+.*Keep it`, "s"));
  await root.querySelectorAll("button").find((node) => /^Plan again/.test(node.text)).fire("click");
  assert.deepEqual(calls, ["plan-real"]);
  assert.ok(!drawn(applyStepModel({ plan, progress, checked: true, summary, parcels, editable: false })).querySelectorAll("button").some((node) => /^Plan again/.test(node.text)));
  assert.ok(!/dearer/.test(drawn(applyStepModel({ plan, progress, checked: true, summary })).text));
  // "Keep it": no problem any more, but the difference is not forgotten.
  const kept = drawn(applyStepModel({ plan, progress, checked: true, summary, parcels: parcels.map((one) => ({ ...one, kept: true })) }));
  assert.ok(/Shipping, €1\.20 dearer than planned/.test(kept.text) && !kept.querySelectorAll("button").some((node) => /Plan again|Keep it/.test(node.text)));
});

setPlanHold(null);
finish("the sign, the carts' own figures, dearer / equal / cheaper parcels, planning again with cards kept or moved, Apply");
