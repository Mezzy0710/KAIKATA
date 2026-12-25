// What a seller's stock page proves about a card it does not show. From the page's HTML through the
// extension's own capture to the plan (second review of PR 115, 24 Dec 2026).
import assert from "node:assert/strict";
import { LIST, extension, listData, plain, read, round, start, state, suite, wizardData } from "./helpers/december.mjs";
import { runPlanOptimization } from "../src/candidates-flow.mjs?v=20261225n1";
import { createExtensionHost, host } from "../src/host.mjs?v=20261225n1";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261225n1";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261225n1";
import { reusableCapture } from "../src/seller-stock-sync.mjs?v=20261225n1";

host.surface = "panel";
console.info = () => {};
const { test, finish } = suite("stock-proof");
const { CartforgeWantsParser: parser, CartforgeStockCapture: Capture, CartforgeStockSync: Sync } = extension;
const now = Date.now();
const address = (seller) => `https://www.cardmarket.com/en/Magic/Users/${seller}/Offers/Singles?idWantslist=${LIST}&sortBy=name_asc`;
const EMPTY = '<a id="cart"><span>Cart</span><span>(&nbsp;0,00 €&nbsp;)</span></a>';
const FULL = '<a id="cart"><span>Cart</span><span>(&nbsp;11,55 €&nbsp;)</span><span class="badge main-nav-badge">1</span></a>';
const form = (values = {}) => `<div data-component-name="CategoryOffersFilterComponent" data-props="${JSON.stringify({
  inputs: Object.entries({ name: "", maxPrice: "", idLanguages: "", isFoil: "", sortBy: "name_asc", ...values }).map(([name, value]) => ({ name, value }))
}).replace(/"/g, "&quot;")}"></div>`;
// rows: [article ID, card, price, copies]
const page = (rows, { cart = EMPTY, filter = form(), count = `<span>${rows.length}</span> <span>Hits</span>`, pages = "Page 1 of 1" } = {}) => `<html><body>${cart}<h1>Offers</h1>${filter}${count}<span>${pages}</span>${rows.map(([id, card, price, copies = 1]) => `
  <div class="article-row" id="stockRow${id}"><div class="col-sellerProductInfo"><a href="/en/Magic/Products/Singles/Set/Card">${card}</a><span title="Near Mint"></span><span title="English"></span></div>
  <div class="col-offer"><span class="color-primary">${String(price).replace(".", ",")} €</span><span class="item-count">${copies}</span></div></div>`).join("")}</body></html>`;

// Reads the page like the panel does, by hand or with "Check seller stock", and hands it to the app.
async function stockFrom(seller, html, { how = "page", url = address(seller), minutes = 0 } = {}) {
  const data = {};
  const storage = { get: async (keys) => Object.fromEntries([keys].flat().map((key) => [key, data[key]])), set: async (values) => Object.assign(data, plain(values)) };
  const pages = [html].flat();
  const common = { parser, storage, now: now - minutes * 60000, sleep: async () => {}, fetchPage: async (asked) => ({ status: 200, url: asked, text: async () => pages[Number(new URL(asked).searchParams.get("site")) - 1] }) };
  if (how === "sync") await Sync.run({ ...common, capture: Capture, targets: [{ sellerName: seller, wantsListId: LIST, url }] });
  else await Capture.capture({ ...common, mode: how, pageUrl: url, html: pages[0] });
  const app = createExtensionHost({ chrome: { storage: { local: storage } }, flow: extension.CartforgeWantsFlow, now: () => now });
  return plain((await app.getCandidates({ wantsListIds: [LIST] })).sellers[0]);
}
const article = (idArticle, cardName, unitPrice, quantity = 1) => ({ idArticle, idProduct: 11, cardName, expansion: "Set", idExpansion: 1, condition: "NM", conditionName: "Near Mint", language: "English", quantity, unitPrice, foil: false, extras: [], warnings: [] });
const result = (minutes, sellerName, ...articles) => {
  const articleValue = articles.reduce((sum, row) => sum + row.unitPrice * row.quantity, 0);
  return { schemaVersion: 1, kind: "wizard", capturedAt: new Date(now - minutes * 60000).toISOString(), sourceUrl: "", data: { warnings: [], sellers: [{ sellerName, country: "Germany", articleValue, shipping: 1.5, total: round(articleValue + 1.5), warnings: [], articles }] } };
};
const wants = (names) => ({ [LIST]: { capture: { data: { wants: names.map((cardName) => ({ cardName, quantity: 1, productPath: "any", idProduct: null, languages: ["English"], minCondition: "EX", foil: "any", signed: "any", altered: "any", warnings: [] })) } } } });
function plan(results, stocks, lists = wants(["Alpha", "Beta"])) {
  start(parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload(results[0])), state.shippingData).parsed);
  Object.assign(state, { wizardResults: results, candidateSellers: stocks, wantsLists: lists });
  const found = runPlanOptimization();
  return { total: round(found.selectedTotal), copies: found.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0) };
}
// Alpha costs 6.50 € from Shop and 11.50 € from Dear. Shop's page read later shows only Beta.
const both = [result(20, "Shop", article("1", "Alpha", 5)), result(19, "Dear", article("2", "Alpha", 10))];
const BETA = [["7", "Beta", 3]];

await test("a whole page read with an empty cart proves that the card was sold", async () => {
  for (const how of ["page", "full", "sync"]) assert.equal(plan(both, [await stockFrom("Shop", page(BETA), { how })]).total, 11.5, how);
  assert.equal(plan(both, [await stockFrom("Shop", page([]))]).total, 11.5, "an empty page");
});

await test("cards in the user's own cart are not sold", async () => {
  for (const cart of [FULL, "", '<a id="cart">Cart</a>', EMPTY.replace("0,00", "11,55")]) {
    for (const how of ["page", "full", "sync"]) assert.equal(plan(both, [await stockFrom("Shop", page(BETA, { cart }), { how })]).total, 6.5, `${how} ${cart}`);
  }
  // The cart was filled while the pages were read.
  const pages = [page(BETA, { count: "<b>2 Hits</b>", pages: "Page 1 of 2" }), page([["8", "Beta", 4]], { count: "<b>2 Hits</b>", pages: "Page 2 of 2", cart: FULL })];
  assert.equal(plan(both, [await stockFrom("Shop", pages, { how: "full" })]).total, 6.5);
  assert.equal(plan(both, [await stockFrom("Shop", [pages[0], pages[1].replace(FULL, EMPTY)], { how: "full" })]).total, 11.5);
});

await test("copies in the user's own cart still count for the plan", async () => {
  const three = [result(20, "Shop", article("1", "Alpha", 5, 3))];
  assert.equal(plan(three, [await stockFrom("Shop", page([["1", "Alpha", 5, 1]], { cart: FULL }))]).copies, 3);
  assert.equal(plan(three, [await stockFrom("Shop", page([["1", "Alpha", 5, 1]]))]).copies, 1, "an empty cart: two were sold");
  assert.equal(plan(three, [await stockFrom("Shop", page([["1", "Alpha", 4, 1]], { cart: FULL }))]).total, 13.5, "the newer price counts");
});

await test("the December result, put into the cart before the stock was read, stays complete", async () => {
  const december = { schemaVersion: 1, kind: "wizard", capturedAt: new Date(now - 60000).toISOString(), sourceUrl: "", data: wizardData };
  const lists = { [LIST]: { capture: { data: listData } } };
  const alone = plan([december], [], lists);
  assert.equal(alone.copies, 30);
  const stocks = await Promise.all(wizardData.sellers.map((seller) => stockFrom(seller.sellerName, page([], { cart: FULL }))));
  assert.deepEqual(plan([december], stocks, lists), alone);
  assert.deepEqual(plan([december], stocks.slice(0, 1), lists), alone);
});

await test("a filtered page is not the seller's whole stock", async () => {
  for (const how of ["page", "full", "sync"]) {
    for (const [url, filter] of [["&maxPrice=4", form()], ["&name=Beta", form()], ["&isFoil=Y", ""], ["", form({ maxPrice: "4" })], ["", form({ idLanguages: ["3"] })]]) {
      const saved = await stockFrom("Shop", page(BETA, { filter }), { how, url: address("Shop") + url });
      assert.deepEqual([saved.complete, saved.filtered], [false, true], `${how} ${url}`);
      assert.match(saved.stoppedReason, /filter was set/);
      assert.equal(plan(both, [saved]).total, 6.5, `${how} ${url}`);
    }
  }
  const nothing = await stockFrom("Shop", page([], { filter: form({ maxPrice: "4" }) }));
  assert.equal(reusableCapture(nothing, LIST, now), false, "no hits under a filter: read again");
  const clean = await stockFrom("Shop", page(BETA), { url: `${address("Shop")}&maxPrice=&site=1` });
  assert.deepEqual([clean.complete, clean.filtered, clean.stoppedReason], [true, false, null]);
  // Without the form nobody knows about saved personal filters: usable stock, but no proof.
  const formless = await stockFrom("Shop", page(BETA, { filter: "" }));
  assert.deepEqual([formless.complete, formless.filtered], [true, null]);
  assert.equal(plan(both, [formless]).total, 6.5);
});

await test("a page whose number of offers cannot be read (here in German) is not complete", async () => {
  for (const how of ["page", "full", "sync"]) {
    const saved = await stockFrom("Shop", page(BETA, { count: "<b>90 Treffer</b>", pages: "Seite 1 von 5" }), { how });
    assert.deepEqual([saved.complete, saved.hits], [false, null], how);
    assert.match(saved.stoppedReason, /could not read how many offers/);
    assert.equal(plan(both, [saved]).total, 6.5, how);
  }
});

await test("stock of a wants list that was never read proves nothing", async () => {
  assert.equal(plan(both, [await stockFrom("Shop", page(BETA))], {}).total, 6.5);
});

await test("the real pages: filter form and cart header are found", async () => {
  const view = parser.parseWantsPage(await read("fixtures/pages-2026-12/seller-wants-view.html"), address("Seller01")).meta;
  assert.deepEqual([view.hits, view.filtered, view.cartEmpty], [1, false, null], "the fixture has no header");
  for (const [name, empty] of [["before", true], ["after", false]]) {
    assert.equal(parser.parseWantsPage(await read(`fixtures/seller-additions-2026-12/${name}.html`), address("Seller01")).meta.cartEmpty, empty, name);
  }
});

finish("only a whole, unfiltered page read with an empty cart proves that a card was sold");
