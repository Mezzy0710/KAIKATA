// Which stock offers exist: one article is one listing, only offers that were really read count,
// a page read replaces what it covers, and a small cheap lot never hides a bigger one.
import assert from "node:assert/strict";
import { onlyExpectedAdditions } from "../src/cart-change.mjs?v=20261225y2";
import { mergeCandidateOffers } from "../src/candidates.mjs?v=20261225y2";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261225y2";
import { computeSellerSavings } from "../src/seller-savings.mjs?v=20261225y2";
import { describeCandidateImpact } from "../src/candidate-impact.mjs?v=20261225y2";
import { planStepModel } from "../src/panel-step-plan.mjs?v=20261225y2";
import { planProgress } from "../src/plan-progress.mjs?v=20261225y2";
import { withEstimatedTrustee } from "../src/seller-cost.mjs?v=20261225y2";
import { summarizeConfirmedPlan } from "../src/panel-steps.mjs?v=20261225y2";
import { applyWantsCapture, mergeStock, stockOutcomes } from "../src/candidates-flow.mjs?v=20261225y2";
import {
  LIST, SOURCES, addsOf, capture, cartResult, copiesOf, extension, findItem, fullStock, groupsNow, itemsOf, listData, merge, optimizeCart,
  plain, round, state, stockRow, suite, wizardResult, withStock
} from "./helpers/december.mjs";

const { test, finish } = suite("stock-listings");
const { buildCheckProgress, matchRowsToPlan, markLabel } = extension.CartforgeMatching;
const entity = "Crystalline Entity";
const bought = (result, articleId) => copiesOf(result.selectedOffers.filter(offer => offer.articleId === String(articleId)));
const want = (name, quantity) => { state.desiredQuantityByCard[groupsNow().find(group => group.offers.some(offer => offer.cardName === name)).cardName] = quantity; };
const planOf = result => buildConfirmedPlan(state.parsed, result, { cartFingerprint: "sha256:test", confirmedAt: "2026-12-23T12:00:00.000Z" });
// What the cart page shows for a seller of the plan.
const marks = (plan, sellerIndex, rows) => matchRowsToPlan(rows, plan.rows.filter(row => row.sellerIndex === sellerIndex), {});
const domRow = (item, changes = {}) => ({ cardName: item.cardName, condition: item.condition, collectorNumber: item.collectorNumber, quantity: item.quantity, price: item.price, ...changes });

for (const [source, prepare] of SOURCES) {
  // ── error 1 ──────────────────────────────────────────────────────────────────────────────
  for (const price of [4, 5, 6]) await test(`${source}: one copy that costs €5 there and €${price} in the stock is bought once`, () => {
    prepare();
    const own = findItem(entity);
    want(entity, 2);
    const context = merge([capture(own.seller.sellerName, [stockRow(own, { price })])]);
    const result = optimizeCart(context.sellers, context.offerGroups);
    assert.equal(bought(result, own.item.articleId), 1);
    assert.equal(result.selectedOffers.find(offer => offer.articleId === own.item.articleId).unitPrice, price, "newer price");
    assert.equal(result.insufficientGroups[0].missingQuantity, 1);
  });

  await test(`${source}: if only prices changed, nothing is added or removed`, async () => {
    prepare();
    const { result, impact } = withStock(fullStock(item => ({ price: round(item.price * 0.98) })));
    assert.deepEqual(addsOf(result), []);
    assert.equal(impact.state, "nothing-better");
    const expected = round(itemsOf(state.parsed).reduce((sum, { item }) => sum + round(item.price * 0.98) * item.quantity, 0));
    assert.equal(round(result.cardTotal), expected, "the plan uses the prices of the stock");
    const plan = await planOf(result);
    assert.deepEqual([...new Set(plan.rows.map(row => row.decision))], ["selected"]);
  });

  await test(`${source}: a higher price in the stock is the plan's price, and the note says so`, () => {
    prepare();
    const own = findItem(entity), before = state.parsed.sellers.reduce((sum, seller) => sum + seller.total, 0);
    const { result } = withStock([capture(own.seller.sellerName, [stockRow(own, { price: 8 })])]);
    assert.equal(result.selectedOffers.find(offer => offer.articleId === own.item.articleId).unitPrice, 8);
    assert.ok(result.costNotes.some(note => /1 article.*price.*stock/i.test(note)), result.costNotes.join("\n"));
    // The cart costs today's prices too, so a dearer article is not a loss of the plan.
    const fee = result.comparisonTotal - before - 3;
    assert.ok(fee > -0.001 && fee < 1, `${result.comparisonTotal} is ${before} + €3, plus at most the estimated fee`);
  });

  for (const factor of [0.5, 0.98, 1.02, 1.5, 3]) await test(`${source}: if only prices changed (×${factor}), the plan saves nothing, everywhere`, () => {
    prepare();
    const { result, impact } = withStock(fullStock(item => ({ price: round(item.price * factor) })));
    assert.equal(impact.state, "nothing-better");
    const shown = source === "cart" ? result : optimizeCart(withEstimatedTrustee(state.parsed.sellers), merge(state.candidateSellers).cartOfferGroups);
    assert.equal(shown.priceChanges.length > 0, true);
    const sameCopies = shown.droppedSellers.length === 0 && copiesOf(shown.selectedOffers) === copiesOf(itemsOf(state.parsed).map(({ item }) => ({ requiredQuantity: item.quantity })));
    assert.equal(sameCopies, true, "the plan is the cart");
    assert.ok(Math.abs(shown.savings) < 0.005, `${shown.savings}`);
    assert.equal(planStepModel({ parsed: state.parsed, result: shown }).saving.text, "same as now");
  });

  await test(`${source}: an older capture does not overwrite a newer price`, () => {
    prepare();
    state.parsed.extractedAt = "2026-12-23T12:00:00.000Z";
    const own = findItem(entity);
    const context = merge([capture(own.seller.sellerName, [stockRow(own, { price: 4 })], { capturedAt: "2026-12-23T09:00:00.000Z" })]);
    assert.equal(optimizeCart(context.sellers, context.offerGroups).selectedOffers.find(offer => offer.articleId === own.item.articleId).unitPrice, 5);
  });

  await test(`${source}: more copies of an article are an addition of exactly the extra copies`, async () => {
    prepare();
    const own = findItem(entity);
    want(entity, 3);
    const captures = [capture(own.seller.sellerName, [stockRow(own, { available: 6, price: 4.9 })])];
    const { result, impact } = withStock(captures);
    assert.equal(result.partialPlan, false);
    assert.deepEqual(addsOf(result).map(offer => [offer.cardName, offer.requiredQuantity]), [[entity, 2]]);
    assert.equal(bought(result, own.item.articleId), 3);
    assert.deepEqual([impact.adds.articles, impact.removals], [2, 0]);

    const plan = await planOf(result);
    const rows = plan.rows.filter(row => row.articleId === own.item.articleId);
    assert.deepEqual(rows.map(row => [row.decision, row.quantity, row.selectedQuantity]), [["selected", 1, 1], ["add", 0, 2]]);
    assert.equal(summarizeConfirmedPlan({ plan }).addRows[0].quantity, 2);
    // Row marks on the cart page: before, during and after adding, at either price.
    const sellerIndex = state.parsed.sellers.indexOf(own.seller);
    for (const price of [5, 4.9]) {
      const mark = quantity => marks(plan, sellerIndex, [domRow(own.item, { quantity, price })])[0];
      assert.deepEqual([1, 2, 3, 5].map(quantity => markLabel(mark(quantity))), ["KEEP", "KEEP", "KEEP", "KEEP 3 OF 5"]);
      assert.deepEqual([1, 3].map(quantity => mark(quantity).addRow?.decision ?? null), [null, "add"]);
    }
    // The Check step counts the added copies of that one cart row too.
    const check = quantity => planProgress(plan, buildCheckProgress(plan, { health: { ok: true }, sellers: state.parsed.sellers.map(seller => ({
      name: seller.sellerName, items: seller.items.map(item => domRow(item, { articleId: item.articleId, ...(item === own.item ? { quantity } : {}) }))
    })) }));
    const summary = quantity => { const { state: status, totals } = check(quantity); return [status, totals.added, totals.toAdd, totals.toRemove]; };
    assert.deepEqual([1, 2, 3, 5].map(summary), [["open", 0, 2, 0], ["open", 1, 1, 0], ["done", 2, 0, 0], ["open", 2, 0, 2]]);
    const separate = marks(plan, sellerIndex, [domRow(own.item, { quantity: 1 }), domRow(own.item, { quantity: 2, price: 4.9 })]);
    assert.deepEqual(separate.map(mark => [mark.status, mark.planRow.decision]), [["keep", "selected"], ["keep", "add"]]);
  });

  await test(`${source}: an article that is missing from the stock stays in the plan`, () => {
    prepare();
    const own = findItem("Swamp (V.1)");
    const { result } = withStock([capture(own.seller.sellerName, [stockRow(findItem("Swamp (V.2)"))])]);
    assert.equal(bought(result, own.item.articleId), 7);
    assert.deepEqual(addsOf(result), []);
  });

  await test(`${source}: without an article ID on one side, all known details have to agree`, () => {
    prepare();
    const own = findItem(entity), id = own.item.articleId;
    own.item.articleId = "";
    const placed = changes => { const { stats } = merge([capture(own.seller.sellerName, [stockRow({ ...own, item: { ...own.item, articleId: id } }, changes)])]); return stats.alreadyInCart; };
    assert.equal(placed({}), 1);
    for (const other of [{ language: "German" }, { condition: "Good" }, { foil: true }, { price: 4 }, { productId: "1" }]) {
      if (source === "cart" || !other.productId) assert.equal(placed(other), 0, JSON.stringify(other));
    }
  });

  // ── error 3 ──────────────────────────────────────────────────────────────────────────────
  await test(`${source}: a German copy at the price of the English one is another article`, () => {
    prepare();
    const own = findItem(entity);
    own.item.quantity = 1;
    // The applied list allows both languages.
    applyWantsCapture({ data: { ...listData, wants: listData.wants.map(row => row.cardName === entity ? { ...row, quantity: 2, languageAny: true } : row) } });
    const { result } = withStock([capture(own.seller.sellerName, [stockRow(own), stockRow(own, { idArticle: "7001", language: "German" })])]);
    assert.equal(result.partialPlan, false);
    assert.deepEqual(addsOf(result).map(offer => [offer.articleId, offer.language, offer.requiredQuantity]), [["7001", "German", 1]]);
  });

  // ── error 2 ──────────────────────────────────────────────────────────────────────────────
  await test(`${source}: an offer with an unread price or quantity is never used, also from a saved capture`, () => {
    prepare();
    const own = findItem(entity);
    const broken = [{ price: null }, { price: Number.NaN }, { price: -1 }, { stockUnknown: true }, { available: 0 }, { available: 1.5 }, { available: null }, { idArticle: "" }, { cardName: " " }];
    const offers = broken.map((changes, index) => stockRow(own, { idArticle: String(7100 + index), price: 0.01, ...changes }));
    const { result, impact } = withStock([capture(own.seller.sellerName, offers)]);
    assert.deepEqual(addsOf(result), []);
    assert.equal(state.candidateStats.unreadable, broken.length);
    assert.match(describeCandidateImpact(impact).detail, /9 with an unread price or quantity/);
  });

  await test(`${source}: €0 is a price when it was read`, () => {
    prepare();
    const own = findItem(entity);
    assert.equal(merge([capture(own.seller.sellerName, [stockRow(own, { idArticle: "7200", price: 0 })])]).stats.beforeFilter, 1);
  });

  // ── error 7 ──────────────────────────────────────────────────────────────────────────────
  await test(`${source}: two cheap Swamps do not hide the lot of 30`, () => {
    prepare();
    const own = findItem("Swamp (V.1)");
    const lots = [stockRow(own, { idArticle: "7301", price: 0.05, available: 2 }), stockRow(own, { idArticle: "7302", price: 0.06, available: 30 })];
    const context = merge([capture("Seller08", lots)]);
    const kept = context.offerGroups.flatMap(group => group.offers.filter(offer => offer.source === "candidate"));
    assert.deepEqual(kept.map(offer => offer.articleId).sort(), ["7301", "7302"]);
    const { result, impact } = withStock([capture("Seller08", lots)]);
    assert.deepEqual(addsOf(result).map(offer => [offer.articleId, offer.requiredQuantity]), [["7301", 2], ["7302", 5]], "the cheap ones first, the rest from the lot");
    assert.equal(impact.state, "improved");
    assert.ok(impact.savings > 2.5, `saves ${impact.savings}`);
  });
}

// The real lists on both sides use different words for the same copy ("NM", "Near Mint").
await test("a new price does not change a Wizard shipment, unless the value needs a dearer method", async () => {
  const { estimateSellerCost } = await import("../src/seller-cost.mjs?v=20261225y2");
  const { buildShippingIndex } = await import("../src/parser.mjs?v=20261225y2");
  const rows = buildShippingIndex(state.shippingData);
  wizardResult();
  const cost = (name, price) => {
    const own = findItem(name), index = state.parsed.sellers.indexOf(own.seller);
    const context = merge([capture(own.seller.sellerName, [stockRow(own, { price })])]);
    const offer = context.offerGroups.flatMap(group => group.offers).find(item => item.articleId === own.item.articleId);
    return { observed: own.seller.shippingValue, ...estimateSellerCost(own.seller, index, [{ ...offer, requiredQuantity: own.item.quantity }], rows) };
  };
  const cheaper = cost("Hardened Scales", 14);
  assert.deepEqual([cheaper.shippingValue, cheaper.shippingEstimated], [cheaper.observed, false]);
  // From 25 € Cardmarket only allows tracked shipping.
  const dearer = cost("Hardened Scales", 60);
  assert.ok(dearer.shippingValue > dearer.observed, `${dearer.shippingValue}`);
  assert.equal(dearer.shippingEstimated, true);
});

await test("the saving of a seller is measured at today's prices", () => {
  cartResult();
  const own = findItem(entity);
  const captures = [capture(own.seller.sellerName, [stockRow(own, { price: 8 })]), capture("Seller08", [stockRow(own, { idArticle: "7400", price: 1 })])];
  const cart = { sellers: state.parsed.sellers, offerGroups: groupsNow() };
  const { rows } = computeSellerSavings({ cart, captures, mergeFor: subset => mergeStock(cart.sellers, cart.offerGroups, subset), optimize: optimizeCart });
  assert.equal(rows.find(row => row.sellerName === own.seller.sellerName).saving, 0, "a price rise is not a loss of the stock");
  assert.ok(rows.find(row => row.sellerName === "Seller08").saving > 0);
});

await test("re-reading the cart after adding extra copies at the new price keeps the plan", () => {
  const cart = (quantity, price) => ({ sellers: [{ sellerName: "Seller09", items: [{ articleId: "1", cardName: entity, quantity, price, condition: "NM" }] }] });
  const add = [{ sellerName: "Seller09", articleId: "1", quantity: 2, unitPrice: 4.9 }];
  assert.equal(onlyExpectedAdditions(cart(1, 5), cart(3, 4.9), add, { quantities: { 1: 2 } }), true);
  assert.equal(onlyExpectedAdditions(cart(1, 5), cart(3, 9), add, { quantities: { 1: 2 } }), false);
  assert.equal(onlyExpectedAdditions(cart(1, 5), cart(4, 4.9), add, { quantities: { 1: 2 } }), false);
});

await test("copies that get a new article ID in the cart are still the planned addition", () => {
  const row = (articleId, quantity, changes = {}) => ({ articleId, cardName: "Swamp (V.1)", quantity, price: 0.5, condition: "NM", language: "English", foil: false, ...changes });
  const cart = (...items) => ({ sellers: [{ sellerName: "Seller09", items }] });
  const add = (changes = {}) => ({ sellerName: "Seller09", articleId: "1", cardName: "Swamp (V.1)", condition: "Near Mint", language: "English", foil: false, quantity: 2, unitPrice: 0.5, ...changes });
  const expected = (before, after, adds = [add()], quantities = { 1: 2 }) => onlyExpectedAdditions(before, after, adds, { quantities });
  const kept = row("7", 1, { cardName: "Forest" });
  assert.equal(expected(cart(kept), cart(kept, row("99", 2))), true, "a new row with another ID");
  assert.equal(expected(cart(row("7", 1)), cart(row("7", 3))), true, "added to the row that was there");
  assert.equal(expected(cart(kept), cart(kept, row("99", 3))), false, "more than was added");
  assert.equal(expected(cart(kept), cart(kept, row("98", 2), row("99", 2))), false, "the planned copies count once");
  assert.equal(expected(cart(kept), cart(kept, row("1", 2), row("99", 1))), false, "the row with the planned ID comes first");
  for (const change of [{ cardName: "Swamp (V.2)" }, { condition: "GD" }, { price: 0.6 }, { language: "German" }, { foil: true }]) {
    assert.equal(expected(cart(kept), cart(kept, row("99", 2, change))), false, JSON.stringify(change));
  }
  const elsewhere = { sellers: [cart(kept).sellers[0], { sellerName: "Seller02", items: [row("99", 2)] }] };
  assert.equal(expected(cart(kept), elsewhere), false, "another seller");
});

await test("one cart row stands for kept and added copies with different article IDs", () => {
  const planRow = (decision, articleId, selectedQuantity, changes = {}) => ({ sellerIndex: 0, sellerDisplayName: "Seller09", decision, articleId, cardName: "Swamp (V.1)", condition: "Near Mint", language: "English", foil: false, unitPrice: 0.5,
    quantity: decision === "add" ? 0 : selectedQuantity, selectedQuantity, ...(decision === "add" ? { addQuantity: selectedQuantity } : {}), ...changes });
  const cartRow = (articleId, quantity, changes = {}) => ({ articleId, cardName: "Swamp (V.1)", condition: "NM", price: 0.5, quantity, ...changes });
  const check = (rows, items) => {
    const plan = { optimizationSessionId: "s", sellers: [{ sellerIndex: 0, sellerDisplayName: "Seller09", decision: "keep" }], rows };
    const { state: status, totals } = planProgress(plan, buildCheckProgress(plan, { health: { ok: true }, sellers: [{ name: "Seller09", items }] }));
    return [status, totals.added, totals.toAdd, totals.toRemove, totals.unknown];
  };
  const rows = [planRow("selected", "7", 1), planRow("add", "1", 2)];
  assert.deepEqual(check(rows, [cartRow("7", 3)]), ["done", 2, 0, 0, 0]);
  assert.deepEqual(check(rows, [cartRow("7", 2)]), ["open", 1, 1, 0, 0]);
  assert.deepEqual(check(rows, [cartRow("7", 5)]), ["open", 2, 0, 2, 0]);
  assert.deepEqual(check(rows, [cartRow("1", 3)]), ["done", 2, 0, 0, 0], "the row took the added copies' ID");
  assert.deepEqual(check(rows, [cartRow("7", 2), cartRow("1", 2)]), ["open", 2, 0, 1, 0], "an add row with its own cart row is not counted twice");
  for (const change of [{ cardName: "Swamp (V.2)" }, { condition: "Good" }, { unitPrice: 0.6 }, { language: "German" }, { foil: true }]) {
    assert.deepEqual(check([rows[0], planRow("add", "1", 2, change)], [cartRow("7", 3)]), ["open", 0, 2, 2, 0], JSON.stringify(change));
  }
  // The add row of the same article wins over a look-alike, whatever the order.
  const twins = [planRow("selected", "7", 1), planRow("selected", "8", 1), planRow("add", "8", 1)];
  assert.deepEqual(check(twins, [cartRow("7", 2), cartRow("8", 2)]), ["open", 1, 0, 1, 0]);
});

await test("the Plan step names the reason of an unused offer, and a new price", () => {
  wizardResult();
  const own = findItem(entity);
  const stock = [stockRow(own, { price: 5.5 }), stockRow(own, { idArticle: "1", price: null }), stockRow(own, { idArticle: "2", language: "German" })];
  const { result } = withStock([capture(own.seller.sellerName, stock)]);
  const model = planStepModel({ parsed: state.parsed, result, outcomes: stockOutcomes() });
  const seller = model.sellers.buy.find(one => one.name === own.seller.sellerName);
  assert.deepEqual(seller.others.map(row => row.reason), ["Not the Wizard's language or condition", "Price or quantity not read"]);
  assert.ok(model.how.some(line => /1 article has a new price in the seller stock/.test(line)), model.how.join("\n"));
});

await test("the limit of three counts versions, and each keeps the listings that cover the wanted copies", () => {
  const offer = (id, condition, price, available) => ({ idArticle: String(id), cardName: "Card", condition, language: "English", price, available });
  const context = mergeCandidateOffers({
    offerGroups: [{ cardName: "Card", requiredQuantity: 4, offers: [] }], cardKey: name => name, variantKey: item => item.condition, desiredQuantityByCard: { Card: 4 },
    candidateSellers: [{ sellerName: "S", offers: [
      offer(1, "Mint", 1, 2), offer(2, "Mint", 2, 1), offer(3, "Mint", 3, 1), offer(4, "Mint", 4, 1), offer(5, "Mint", 5, 9), offer(6, "Mint", 6, 9),
      offer(7, "Good", 1.5, 4), offer(8, "Good", 1.6, 4), offer(9, "Played", 1.7, 4), offer(10, "Poor", 9, 4)
    ] }]
  });
  assert.deepEqual(context.offerGroups[0].offers.map(item => item.articleId).sort(), ["1", "2", "3", "5", "7", "9"]);
});

// ── error 2 at the source, and error 6 ──────────────────────────────────────────────────────
const { CartforgeStockCapture: Capture, CartforgeStockSync: Sync, CartforgeWantsParser: parser } = extension;
const page = (number, pages, rows, hits = null) => `<html><body><h1>Offers</h1>${hits === null ? "" : `<span>${hits} Hits</span>`}<span>Page ${number} of ${pages}</span>${rows.map(([id, price = "1,00 €", count = "1"]) => `
  <div class="article-row" id="stockRow${id}"><div class="col-sellerProductInfo"><a href="/en/Magic/Products/Singles/Test/Card">Card ${id}</a></div>
  <div class="col-offer"><span class="color-primary">${price}</span><span class="item-count">${count}</span></div></div>`).join("")}</body></html>`;
const pageUrl = `https://www.cardmarket.com/en/Magic/Users/Seller01/Offers/Singles?idWantslist=${LIST}&sortBy=name_asc`;
const NOW = Date.parse("2026-12-23T12:00:00Z");
function shop() {
  const data = {};
  const storage = { get: async key => ({ [key]: data[key] }), set: async value => Object.assign(data, plain(value)) };
  let minute = 0;
  const common = () => ({ parser, pageUrl, storage, now: NOW + (minute += 1) * 60_000, sleep: async () => {} });
  return {
    saved: () => data.cartforgeCandidatesV1?.seller01,
    ids: () => data.cartforgeCandidatesV1.seller01.offers.map(offer => offer.idArticle).sort(),
    page: html => Capture.capture({ ...common(), mode: "page", html }),
    full: pages => Capture.capture({ ...common(), mode: "full", html: pages[0], fetchPage: async url => ({ status: 200, url, text: async () => pages[Number(new URL(url).searchParams.get("site")) - 1] }) }),
    sync: pages => Sync.run({ ...common(), capture: Capture, targets: [{ sellerName: "Seller01", wantsListId: LIST, url: pageUrl }],
      fetchPage: async url => ({ status: 200, url, text: async () => pages[Number(new URL(url).searchParams.get("site")) - 1] }) })
  };
}

for (const how of ["page", "full", "sync"]) await test(`${how}: offers with an unread price or quantity are not saved, and the capture says so`, async () => {
  const seller = shop(), html = page(1, 1, [["11"], ["12", "?"], ["13", "1,00 €", ""], ["14", "0,00 €"]], 4);
  await seller[how](how === "page" ? html : [html]);
  assert.deepEqual(seller.ids(), ["11", "14"]);
  assert.deepEqual([seller.saved().complete, seller.saved().rejectedOffers], [false, 2]);
  assert.match(seller.saved().stoppedReason, /2 offers.*price.*could not be read/);
});

await test("a full read of a one-page seller leaves only the offers of that page", async () => {
  const seller = shop();
  await seller.page(page(1, 1, [["11"], ["12"]], 2));
  await seller.page(page(1, 1, [["12"]], 1));
  assert.deepEqual(seller.ids(), ["12"]);
  assert.equal(seller.saved().complete, true);
});

await test("merged old offers never make a capture complete", async () => {
  const seller = shop();
  await seller.page(page(1, 1, [["11"], ["12"]], 3));
  await seller.page(page(1, 1, [["13"]], 3));
  assert.deepEqual([seller.ids(), seller.saved().complete], [["13"], false]);
  // One of several pages is not the whole stock, also when the page does not say how much there is.
  await seller.page(page(1, 3, [["11"]]));
  assert.equal(seller.saved().complete, false);
});

await test("single pages add up until all pages were read, and a page read again replaces itself", async () => {
  const seller = shop();
  await seller.page(page(1, 3, [["11"], ["12"]], 5));
  await seller.page(page(2, 3, [["21"], ["22"]], 5));
  assert.deepEqual(seller.ids(), ["11", "12", "21", "22"]);
  await seller.page(page(2, 3, [["22"]], 4));
  assert.deepEqual(seller.ids(), ["11", "12", "22"], "21 is gone from page 2");
  await seller.page(page(3, 3, [["31"]], 4));
  assert.deepEqual([seller.ids(), seller.saved().complete], [["11", "12", "22", "31"], false]);
  assert.match(seller.saved().stoppedReason, /one at a time/);
  await seller.page(page(1, 3, [["12"]], 4));
  assert.deepEqual(seller.ids(), ["12"], "all pages had been read: a new round starts");
});

await test("a page read again also replaces that page of an unfinished walk", async () => {
  const seller = shop();
  await seller.full([page(1, 3, [["11"], ["12"]], 6), page(2, 3, [["21"], ["22"]], 6), "<h1>Checking your browser</h1>"]);
  assert.deepEqual([seller.ids(), seller.saved().complete], [["11", "12", "21", "22"], false]);
  await seller.page(page(2, 3, [["22"]], 5));
  assert.deepEqual(seller.ids(), ["11", "12", "22"]);
});

await test("the check in the app and in the extension accept the same offers", async () => {
  const { isReadableOffer } = await import("../src/offer-check.mjs?v=20261225y2");
  const base = { idArticle: "1", cardName: "Card", price: 1, available: 1 };
  const values = { idArticle: ["1", 1, "", null, "0", "x1", undefined], cardName: ["Card", "", " ", null], price: [0, 1, -1, null, "1", Number.NaN, Infinity, undefined], available: [1, 30, 0, -1, 1.5, null, "2", undefined], stockUnknown: [true, false, undefined] };
  for (const [field, options] of Object.entries(values)) for (const value of options) {
    const offer = { ...base, [field]: value };
    assert.equal(isReadableOffer(offer), Capture.isReadableOffer(offer), `${field}=${String(value)}`);
  }
  assert.equal(isReadableOffer(base), true);
  for (const offer of [null, undefined, "1"]) assert.equal(isReadableOffer(offer), false);
});

finish("one article is one listing, read offers only, page reads, lots");
