// Several Wizard results and seller stock, read at different times: the newer reading counts, for
// prices, copies, shipping and savings. Small invented orders with totals worked out by hand (the
// cases of the independent review of PR 115, 24 Dec 2026, and their neighbours).
import assert from "node:assert/strict";
import { LIST, round, start, state, suite } from "./helpers/december.mjs";
import { applyWantsCapture, runPlanOptimization } from "../src/candidates-flow.mjs?v=20261225z3";
import { host } from "../src/host.mjs?v=20261225z3";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261225z3";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261225z3";
import { baseResult } from "../src/wizard-results.mjs?v=20261225z3";

host.surface = "panel";
console.info = () => {};
const { test, finish } = suite("wizard-results-evidence");
const now = Date.now();
const at = (minutes) => new Date(now - minutes * 60000).toISOString();
const PRODUCT = { Alpha: 11, Beta: 12, Gamma: 13 };
// articles: [id, card, price, quantity = 1, changes = {}]
const seller = (sellerName, shipping, ...articles) => {
  const rows = articles.map(([idArticle, cardName, unitPrice, quantity = 1, changes = {}]) => ({
    idArticle: String(idArticle), idProduct: PRODUCT[cardName], cardName, expansion: "Set", idExpansion: 1, condition: "NM", conditionName: "Near Mint",
    language: "English", quantity, unitPrice, foil: false, extras: [], warnings: [], ...changes
  }));
  const articleValue = round(rows.reduce((sum, row) => sum + row.unitPrice * row.quantity, 0));
  return { sellerName, country: "Germany", articleValue, shipping, total: round(articleValue + shipping), warnings: [], articles: rows };
};
const result = (minutes, ...sellers) => ({
  schemaVersion: 1, kind: "wizard", capturedAt: at(minutes), sourceUrl: `https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard/Results/${minutes}`, data: { warnings: [], sellers }
});
const stock = (sellerName, minutes, articles, changes = {}) => ({
  sellerName, sellerCountry: "Germany", wantsListId: LIST, capturedAt: at(minutes), complete: true, filtered: false, cartEmpty: true,
  offers: articles.map(([idArticle, cardName, price, available = 1]) => ({
    idArticle: String(idArticle), productId: String(PRODUCT[cardName]), sellerName, cardName, expansion: "Set", condition: "Near Mint", language: "English",
    foil: false, extras: [], signed: false, altered: false, price, available, wantsListId: LIST
  })), ...changes
});
const list = (wants) => ({
  schemaVersion: 1, kind: "wants-list", capturedAt: at(1), data: {
    id: LIST, name: "Test", lists: [], warnings: [],
    wants: Object.entries(wants).map(([cardName, quantity], index) => ({
      row: index + 1, idWant: String(index + 1), cardName, quantity, productPath: "any", idProduct: null, languages: ["English"], minCondition: "EX",
      foil: "any", signed: "any", altered: "any", warnings: []
    }))
  }
});
// Reads the results in the order given, like the panel: the last one is the newest.
function plan(results, { stocks = [], wants = null, stored = { Alpha: 1, Beta: 1, Gamma: 1 } } = {}) {
  const lists = wants ? [{ id: LIST, name: "Test", capture: list(wants) }] : [];
  const base = baseResult(results.at(-1), results, lists, now);
  start(parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload(base)), state.shippingData).parsed);
  Object.assign(state, { wizardResults: [...results].reverse(), candidateSellers: stocks, wantsLists: { [LIST]: { capture: list(stored) } } });
  if (wants) applyWantsCapture(lists[0].capture, {});
  const plan = runPlanOptimization();
  return { ...plan, total: round(plan.selectedTotal), saving: plan.savings === null ? null : round(plan.savings), from: plan.usedSellers.map((entry) => entry.seller.sellerName).sort().join("+") };
}

await test("1: a newer complete stock page without the article ends the older result", () => {
  const found = plan([result(20, seller("SoldOut", 1.5, [1, "Alpha", 1])), result(10, seller("Available", 1.5, [2, "Alpha", 10]))], { stocks: [stock("SoldOut", 5, [])] });
  assert.equal(found.from, "Available");
  assert.equal(found.total, 11.5);
  assert.ok(!(found.saving > 0), `saving ${found.saving}`);
});

await test("3: cards of two parcels in one: at least the dearest charge seen, marked as estimate", () => {
  const found = plan([
    result(30, seller("Dear", 1.5, [1, "Alpha", 30], [2, "Beta", 30], [5, "Gamma", 1])),
    result(20, seller("Other", 8, [3, "Alpha", 10]), seller("Dear", 1.5, [2, "Beta", 60], [5, "Gamma", 1])),
    result(10, seller("Other", 8, [4, "Beta", 10]), seller("Dear", 1.5, [1, "Alpha", 60], [5, "Gamma", 1]))
  ]);
  const cost = found.sellerCosts.find((entry) => entry.articleValue === 20);
  assert.equal(cost?.shippingValue, 8);
  assert.equal(cost.shippingEstimated, true);
});

await test("4: the newer charge for the same parcel counts", () => {
  const found = plan([
    result(40, seller("Base", 1.5, [1, "Alpha", 20])),
    result(30, seller("Other", 1.5, [2, "Alpha", 12.5]), seller("Extra", 1, [9, "Gamma", 5])),
    result(20, seller("Other", 8, [2, "Alpha", 12.5]), seller("Extra", 1.1, [9, "Gamma", 5], [8, "Beta", 1])),
    result(10, seller("Base", 1.5, [1, "Alpha", 20], ))
  ]);
  assert.equal(found.total, 20.5);
  assert.equal(found.saving, 1);
});

await test("5: a cheaper listing does not push out the one of a cheaper parcel", () => {
  const dear = result(30, seller("Base", 1, [1, "Alpha", 9], [2, "Beta", 9], [3, "Gamma", 9]));
  const parcel = result(20, seller("Shop", 1, [4, "Alpha", 3], [5, "Beta", 3]), seller("Small", 1, [3, "Gamma", 1], [7, "Gamma", 30]));
  const cheaper = result(10, seller("Shop", 10, [6, "Alpha", 1], [5, "Beta", 3]));
  const before = plan([parcel, dear]).total;
  const after = plan([parcel, cheaper, dear]);
  // Alpha and Beta at Shop 6 + 1, Gamma 1 + 0.84: the fee of the 31 € parcel is not paid for a card at 1 €.
  assert.equal(before, 8.84);
  assert.equal(after.total, before);
});

// A judgment call: the review wanted the second list left out. But ShopB's Alpha is the same printing in
// the same language and condition, or fits the applied list's row, so it can really be ordered instead.
await test("6: a result of another list offers its cards, never its wishes", () => {
  const other = (changes) => result(20, seller("ShopB", 1.5, [2, "Alpha", 1, 1, changes]), seller("ShopC", 1.5, [3, "Beta", 1]));
  const own = result(10, seller("ShopA", 1.5, [1, "Alpha", 10]));
  for (const wants of [null, { Alpha: 1 }]) {
    const found = plan([other(), own], { wants });
    assert.deepEqual([found.from, found.total, found.saving], ["ShopB", 2.5, 9]);
    assert.deepEqual(found.selectedOffers.map((offer) => [offer.cardName, offer.requiredQuantity]), [["Alpha", 1]]);
    for (const changes of [{ condition: "PO", conditionName: "Poor" }, { language: "Italian" }, { language: "" }]) {
      assert.equal(plan([other(changes), own], { wants }).from, "ShopA", JSON.stringify(changes));
    }
  }
  assert.equal(plan([other({ idProduct: 99 }), own]).from, "ShopA", "another printing without a list");
});

// ── the neighbours of 1 and 4 ──
await test("copies: only results newer than the stock page can raise its count", () => {
  const dear = seller("Dear", 1.5, [9, "Alpha", 20, 3]);
  const chose = (minutes, copies) => result(minutes, seller("Shop", 1.5, [1, "Alpha", 1, copies]), seller("Rest", 1.5, [8, "Alpha", 20, 3 - copies]));
  const bought = (found) => found.selectedOffers.filter((offer) => offer.sellerName === "Shop").reduce((sum, offer) => sum + offer.requiredQuantity, 0);
  assert.equal(bought(plan([chose(30, 2), result(10, dear)], { stocks: [stock("Shop", 20, [[1, "Alpha", 1, 1]])] })), 1, "sold after the result");
  assert.equal(bought(plan([chose(20, 2), result(10, dear)], { stocks: [stock("Shop", 30, [[1, "Alpha", 1, 1]])] })), 2, "the result is newer");
  assert.equal(bought(plan([chose(20, 1), result(10, dear)], { stocks: [stock("Shop", 30, [[1, "Alpha", 1, 3]])] })), 3, "choosing one copy does not mean fewer are left");
  assert.equal(bought(plan([chose(30, 2), chose(10, 1), result(5, dear)], { stocks: [stock("Shop", 20, [])] })), 1, "back again after it was sold");
  // The imported result itself: a page read before it does not take its copies away.
  assert.equal(bought(plan([result(10, seller("Shop", 1.5, [1, "Alpha", 1, 3]))], { stocks: [stock("Shop", 20, [[1, "Alpha", 1, 1]])] })), 3);
});

await test("sold: only a complete newer page that could show the card proves it", () => {
  const only = [result(20, seller("Shop", 1.5, [1, "Alpha", 5]))];
  const gone = plan(only, { stocks: [stock("Shop", 5, [])] });
  assert.equal(gone.partialPlan, true);
  assert.equal(gone.saving, null);
  assert.equal(plan(only, { stocks: [stock("Shop", 5, [], { complete: false })] }).total, 6.5);
  assert.equal(plan(only, { stocks: [stock("Shop", 25, [])] }).total, 6.5, "read before the result");
  assert.equal(plan(only, { stocks: [stock("Shop", 5, [])], stored: { Beta: 1 } }).total, 6.5, "a list without this card");
  assert.equal(plan(only, { stocks: [stock("Shop", 5, [], { wantsListId: "5" })] }).total, 6.5, "a list that was never read");
  for (const unknown of [{ cartEmpty: false }, { cartEmpty: null }, { filtered: true }, { filtered: null }]) {
    assert.equal(plan(only, { stocks: [stock("Shop", 5, [], unknown)] }).total, 6.5, JSON.stringify(unknown));
  }
  assert.equal(plan(only, { stocks: [stock("Shop", 5, [])], wants: { Alpha: 1 } }).partialPlan, true);
});

await test("saving: compared with the cheapest result that can still be ordered", () => {
  const cheap = result(30, seller("Shop", 1.5, [1, "Alpha", 5])), other = result(20, seller("Next", 1.5, [2, "Alpha", 8]));
  const late = result(10, seller("Late", 1.5, [3, "Alpha", 9]));
  assert.equal(plan([cheap, other, late]).saving, 0);
  // Its price doubled since: the imported result is then not the best one any more.
  const dearer = plan([cheap, other, late], { stocks: [stock("Shop", 5, [[1, "Alpha", 12]])] });
  assert.deepEqual([dearer.from, dearer.total, dearer.saving], ["Next", 9.5, 0]);
  const sold = plan([cheap, other, late], { stocks: [stock("Shop", 5, [])] });
  assert.deepEqual([sold.from, sold.total, sold.saving], ["Next", 9.5, 0]);
});

await test("shipping: the newest charge also replaces the imported result's own", () => {
  const cheap = result(30, seller("Shop", 1.5, [1, "Alpha", 5]));
  const again = result(20, seller("Shop", 3, [1, "Alpha", 5]), seller("Else", 1, [2, "Beta", 1]));
  assert.equal(plan([cheap, again]).total, 10, "the newest result asks for both cards");
  const later = plan([cheap, again, result(10, seller("Dear", 1.5, [3, "Alpha", 9]))]);
  assert.deepEqual([later.total, later.saving], [8, 0]);
});

await test("a real cart keeps its copies: they are reserved, whatever an older or complete page says", () => {
  for (const [minutes, articles] of [[5, []], [30, [[1, "Alpha", 5, 1]]]]) {
    start(parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload(result(20, seller("Shop", 1.5, [1, "Alpha", 5, 2])))), state.shippingData).parsed);
    state.parsed.source = "extension";
    state.candidateSellers = [stock("Shop", minutes, articles)];
    const plan = runPlanOptimization();
    assert.equal(plan.partialPlan, false);
    assert.equal(plan.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0), 2);
  }
});

// Not proven, so the plan keeps the copies, but it names them.
await test("copies the newest page does not show are kept and named", () => {
  const inCart = { cartEmpty: false }, named = (found) => found.unshownCopies.map((one) => [one.cardName, one.sellerName, one.quantity, one.shown]);
  const both = [result(20, seller("Shop", 1.5, [1, "Alpha", 1])), result(10, seller("Dear", 1.5, [2, "Alpha", 10]))];
  const missing = plan(both, { stocks: [stock("Shop", 5, [], inCart)] });
  assert.deepEqual([missing.total, named(missing)], [2.5, [["Alpha", "Shop", 1, 0]]]);
  // One result, fewer copies on the page.
  const four = plan([result(20, seller("Shop", 1.5, [1, "Alpha", 5, 4]))], { stocks: [stock("Shop", 5, [[1, "Alpha", 5, 1]], inCart), stock("Dear", 5, [[2, "Alpha", 6, 4]], inCart)] });
  assert.deepEqual([four.total, named(four)], [21.5, [["Alpha", "Shop", 4, 1]]]);
  // Every kind of page that proves nothing.
  for (const changes of [{ cartEmpty: null }, { filtered: true, complete: false }, { filtered: null }, { complete: false }, { wantsListId: "5" }]) {
    assert.deepEqual(named(plan(both, { stocks: [stock("Shop", 5, [], changes)] })), [["Alpha", "Shop", 1, 0]], JSON.stringify(changes));
  }
  // Nothing to name: shown, proven sold, read before the result, or a list that does not hold the card.
  assert.deepEqual(named(plan(both, { stocks: [stock("Shop", 5, [[1, "Alpha", 1]], inCart)] })), []);
  assert.deepEqual(named(plan(both, { stocks: [stock("Shop", 5, [])] })), []);
  assert.deepEqual(named(plan(both, { stocks: [stock("Shop", 25, [], inCart)] })), []);
  assert.deepEqual(named(plan(both, { stocks: [stock("Shop", 5, [], inCart)], stored: { Beta: 1 } })), []);
  assert.deepEqual(named(plan(both)), []);
});

// The live test of 23 Dec: the newest Wizard result holds the article with fewer copies than the plan buys.
await test("a newer Wizard result with fewer copies than planned is named", () => {
  const dear = seller("Dear", 1.5, [9, "Alpha", 20, 3]);
  const chose = (minutes, copies) => result(minutes, seller("Shop", 1.5, [1, "Alpha", 1, copies]), seller("Rest", 1.5, [8, "Alpha", 20, 3 - copies]));
  const three = result(40, seller("Shop", 1.5, [1, "Alpha", 1, 3])), base = result(10, dear);
  const named = (found) => found.unshownCopies.map((one) => [one.cardName, one.sellerName, one.quantity, one.shown, one.where]);
  assert.deepEqual(named(plan([three, chose(20, 1), base])), [["Alpha", "Shop", 3, 1, "wizard"]], "two results, the newer one took one copy");
  assert.deepEqual(named(plan([chose(20, 1), base], { stocks: [stock("Shop", 30, [[1, "Alpha", 1, 3]])] })), [["Alpha", "Shop", 3, 1, "wizard"]], "an older page showed three");
  // The newest reading decides, whatever kind it is.
  assert.deepEqual(named(plan([three, chose(20, 1), base], { stocks: [stock("Shop", 5, [[1, "Alpha", 1, 3]])] })), [], "a newer page shows them all");
  assert.deepEqual(named(plan([chose(30, 1), result(20, seller("Shop", 1.5, [1, "Alpha", 1, 3])), base])), [], "the newer result took them all");
  // A newer result without the article says nothing: a Wizard page shows what it chose, not what is left.
  assert.deepEqual(named(plan([three, base])), []);
  assert.deepEqual(named(plan([result(20, seller("Shop", 1.5, [1, "Alpha", 1]))], { stocks: [stock("Shop", 5, [], { cartEmpty: false })] })), [["Alpha", "Shop", 1, 0, "page"]]);
});

finish("newer readings win");
