// A saving compares the same cards: copies the user no longer wants leave the plan and the price it is compared with.
import assert from "node:assert/strict";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261230a1";
import { state, cartResult, wizardResult, wizardData, listData, capture, stockRow, itemsOf, withStock, start, read, buildOfferGroups, plain, round, groupsNow, suite } from "./helpers/december.mjs";
import { applyWantsCapture } from "../src/candidates-flow.mjs?v=20261230a1";
import { planStepModel } from "../src/panel-step-plan.mjs?v=20261230a1";

const { test, finish } = suite("same-cards");
const model = result => planStepModel({ parsed: state.parsed, result, countries: new Map() });
const demandOf = item => groupsNow().find(group => group.offers.some(offer => String(offer.articleId) === String(item.articleId)));
const want = (item, copies) => { state.desiredQuantityByCard[demandOf(item).cardName] = copies; };
const single = () => state.parsed.sellers.find(seller => seller.items.length === 1);

await test("cards set to 0 are no saving, nor are the shipments only they needed", () => {
  for (const open of [wizardResult, cartResult]) {
    open(); state.wizardResults = [];
    const all = withStock([]).result, gone = single();
    assert.equal(all.unwantedCopies, undefined, "everything wanted: compared as before");
    for (const item of gone.items) want(item, 0);
    const { result } = withStock([]);
    assert.equal(round(result.comparisonTotal), round(all.comparisonTotal - gone.total));
    assert.equal(round(result.savings), round(all.savings), open.name);
    assert.equal(result.comparisonShipments, state.parsed.sellers.length - 1);
    assert.equal(result.unwantedCopies, gone.items.reduce((sum, item) => sum + item.quantity, 0));
    assert.equal(model(result).shipmentsLabel.fewer, "");
    assert.match(model(result).sums[1].map(row => row[0]).join("; "), /^Your (Wizard result|cart now); without the \d+ cop(y|ies) you left out; Same cards there$/);
  }
});

await test("a cheaper copy still saves, but only for the cards that are wanted", () => {
  wizardResult(); state.wizardResults = [];
  const gone = single(), entry = itemsOf(state.parsed).filter(({ seller, item }) => seller !== gone && item.quantity === 1).sort((a, b) => b.item.price - a.item.price)[0];
  const cheap = () => [capture(entry.seller.sellerName, [stockRow(entry, { idArticle: "990001", price: entry.item.price - 5 })])];
  const before = withStock(cheap()).result;
  assert.ok(before.savings >= 4.9, String(before.savings));
  for (const item of gone.items) want(item, 0);
  const { result } = withStock(cheap());
  assert.equal(round(result.savings), round(before.savings));
  assert.match(model(result).saving.text, / less than the Wizard$/);
});

await test("fewer copies of one card: the parcel is compared with its smaller content", () => {
  wizardResult(); state.wizardResults = [];
  const { seller, item } = itemsOf(state.parsed).find(({ seller, item }) => item.quantity > 3 && seller.items.length > 1);
  want(item, 1);
  const { result } = withStock([]);
  assert.equal(result.unwantedCopies, item.quantity - 1);
  assert.deepEqual([round(result.savings), result.comparisonShipments], [0, state.parsed.sellers.length]);
  assert.ok(result.usedSellers.some(used => used.seller.sellerName === seller.sellerName));
});

await test("several Wizard results: each is compared for the wanted cards only", () => {
  const other = plain(wizardData), seller = other.sellers.find(one => one.articles.length > 1);
  Object.assign(seller, { shipping: round(seller.shipping + 1), total: round(seller.total + 1) }); // a parcel of its own, dearer
  seller.articles[0].idArticle = "880001";
  const now = new Date().toISOString();
  wizardResult(); state.parsed.extractedAt = now;
  state.wizardResults = [{ capturedAt: now, data: other }];
  for (const item of single().items) want(item, 0);
  const { result } = withStock([]);
  assert.deepEqual([round(result.savings), round(result.comparisonTotal)], [0, round(result.selectedTotal)]);
  state.wizardResults = [];
});

await test("a printing the list replaces stays in the comparison, a card it gives up does not", () => {
  cartResult(); state.wizardResults = [];
  const list = plain(listData), all = state.parsed.sellers.reduce((sum, seller) => sum + seller.total, 0);
  const row = list.wants.find(one => state.parsed.sellers.some(seller => seller.items.length === 1 && seller.items[0].cardName === one.cardName));
  Object.assign(row, { productPath: "product", idProduct: "123456" });
  applyWantsCapture({ data: list }, {});
  const given = withStock([]).result;
  assert.ok(given.unwantedCopies >= 1 && given.comparisonTotal < all, "left out of the plan and of the comparison");
  assert.ok(given.savings < row.quantity * 1 + 5, String(given.savings));
  applyWantsCapture({ data: list }, {}, { addMissing: true });
  const demand = state.activeDemandGroups.find(group => group.replacesPrinting);
  assert.equal(demand.newCard, false);
  const shop = capture("Shop", [stockRow(itemsOf(state.parsed).find(({ item }) => item.cardName === row.cardName), { idArticle: "990002", productId: "123456", price: 1, sellerName: "Shop" })]);
  const { result } = withStock([shop]);
  assert.equal(result.partialPlan, false);
  assert.ok(result.comparisonTotal > given.comparisonTotal, "its old copy is what the new one is compared with");
});

await test("any mix of lowered quantities: never a saving where the plan buys the order's own offers", () => {
  let seed = 7; const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let run = 0; run < 25; run += 1) {
    wizardResult(); state.wizardResults = [];
    for (const group of groupsNow()) if (random() < 0.4) state.desiredQuantityByCard[group.cardName] = Math.floor(random() * group.requiredQuantity);
    if (!Object.values(state.desiredQuantityByCard).some(Boolean)) continue;
    const { result } = withStock([]);
    assert.ok(Math.abs(result.savings) < 0.02, `run ${run}: ${result.savings}`);
    assert.equal(result.comparisonShipments ?? state.parsed.sellers.length, result.usedSellers.length);
  }
});

await test("a real cart with cards at several sellers: one copy of each is compared with its cheapest copies", async () => {
  start(parseExtractedCartPayload(await read("fixtures/real-cart-2026-09.txt"), state.shippingData).parsed);
  state.wizardResults = [];
  for (const group of buildOfferGroups(state.parsed.sellers)) state.desiredQuantityByCard[group.cardName] = 1;
  const { result } = withStock([]);
  // Seller04 ships free over 100 €: the few cards left there do not.
  assert.deepEqual([result.unwantedCopies, round(result.comparisonTotal), round(result.savings), result.comparisonShipments], [24, 211.69, 0, 13]);
});

finish("the saving and the shipments compare the cards that are still wanted");
