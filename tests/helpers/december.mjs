// The anonymized December pages as cart and Wizard result, with seller stock built from them.
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { __testing } from "../../src/app.mjs";
import { ui } from "../../src/app-context.mjs?v=20261225y4";
import { mergeStock, runPlanOptimization } from "../../src/candidates-flow.mjs?v=20261225y4";
import { parseExtractedCartPayload } from "../../src/importer.mjs?v=20261225y4";
import { wizardCaptureToCartPayload } from "../../src/offer-demand-adapter.mjs?v=20261225z1";

export const { state, buildOfferGroups, optimizeCart } = __testing;
export const LIST = "90000001";
export const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
export const plain = value => JSON.parse(JSON.stringify(value));
export const round = value => Math.round(value * 100) / 100;
export const extension = { URL };
for (const name of ["wants-parser", "wantslist-parser", "wizard-parser", "wants-flow", "stock-capture", "stock-sync", "matching"]) {
  vm.runInNewContext(await read(`../extension/cartforge-${name}.js`), extension);
}
export const wizardData = plain(extension.CartforgeWizardParser.parseWizardResults(await read("fixtures/pages-2026-12/wizard-results.html")));
export const listData = plain(extension.CartforgeWantsListParser.parseWantsList(await read("fixtures/pages-2026-12/wants-list.html"), `https://www.cardmarket.com/en/Magic/Wants/${LIST}`));
const cartText = await read("fixtures/real-cart-2026-12.txt");
state.shippingData = JSON.parse(await read("../shipping_data.json"));
ui.render = () => {};

export function start(parsed) {
  Object.assign(state, {
    parsed, activeDemandGroups: null, demandAmbiguities: [], variantPreferences: {}, candidateSellers: [],
    candidateExcluded: null, candidateFallback: false, optimizationResult: null
  });
  state.desiredQuantityByCard = Object.fromEntries(buildOfferGroups(parsed.sellers).map(group => [group.cardName, group.requiredQuantity]));
  return parsed;
}
export const wizardResult = (data = wizardData) => start(parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload({ data })), state.shippingData).parsed);
export const cartResult = () => start(parseExtractedCartPayload(cartText, state.shippingData).parsed);
export const SOURCES = [["cart", cartResult], ["Wizard result", wizardResult]];

export const groupsNow = () => state.activeDemandGroups || buildOfferGroups(state.parsed.sellers);
export const merge = captures => mergeStock(state.parsed.sellers, groupsNow(), captures);
export function withStock(captures) {
  state.candidateSellers = captures;
  const result = runPlanOptimization();
  return { result, impact: state.candidateImpact };
}

export const itemsOf = parsed => parsed.sellers.flatMap(seller => seller.items.map(item => ({ seller, item })));
export const findItem = name => itemsOf(state.parsed).find(({ item }) => item.cardName === name);

// The stock page's row for an article of the cart or Wizard result: same article, same details.
export function stockRow({ seller, item }, changes = {}) {
  return {
    idArticle: String(item.articleId), productId: String(item.productId), sellerName: seller.sellerName, cardName: item.cardName, expansion: "",
    condition: extension.CartforgeWantsParser.normalizeCondition(item.condition), language: item.language, foil: item.foil, extras: item.foil ? ["Foil"] : [],
    price: item.price, available: item.quantity, wantsListId: LIST, ...changes
  };
}
export const capture = (sellerName, offers, changes = {}) => ({ sellerName, sellerCountry: "Germany", wantsListId: LIST, capturedAt: new Date().toISOString(), offers, ...changes });
// Stock of every seller, holding exactly the articles of the cart or Wizard result.
export const fullStock = (change = () => ({})) => state.parsed.sellers.map(seller => capture(seller.sellerName,
  seller.items.map(item => stockRow({ seller, item }, change(item))), { sellerCountry: seller.sellerCountry }));

export const addsOf = result => result.selectedOffers.filter(offer => offer.source === "candidate");
export const copiesOf = offers => offers.reduce((sum, offer) => sum + offer.requiredQuantity, 0);

export function suite(name) {
  const failures = [];
  return {
    async test(title, run) {
      try { await run(); } catch (error) { failures.push(title); console.error(`✗ ${title}\n  ${String(error.message).split("\n").slice(0, 12).join("\n  ")}`); }
    },
    finish(summary) {
      if (failures.length) { console.error(`${failures.length} failed: ${name}`); process.exit(1); }
      console.log(`✓ ${name}: ${summary}`);
    }
  };
}
