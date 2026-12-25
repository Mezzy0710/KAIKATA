// Seller stock against a Shopping Wizard result, on the anonymized December pages: which offers
// match which demand, what a changed Wizard shipment costs, and when stock changes the plan.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { __testing } from "../src/app.mjs";
import { ui } from "../src/app-context.mjs?v=20261225z2";
import { applyWantsCapture, loadCandidatesFromExtension, mergeStock, runPlanOptimization } from "../src/candidates-flow.mjs?v=20261225z2";
import { describeCandidateImpact, headlineText } from "../src/candidate-impact.mjs?v=20261225z2";
import { createExtensionHost, host } from "../src/host.mjs?v=20261225z2";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261225z2";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261225z2";
import { estimateSellerCost } from "../src/seller-cost.mjs?v=20261225z2";
import { buildShippingIndex } from "../src/parser.mjs?v=20261225z2";
import { buildBuyingPlanText, buildCurrentConfirmedPlan } from "../src/plan-confirm.mjs?v=20261225z2";
import { optimizationSummaryTemplate, resultSummaryTemplate } from "../src/view-results.mjs?v=20261225z2";
import { candidateStatusTemplate } from "../src/view-review.mjs?v=20261225z2";
import { sellerPlanTemplate } from "../src/view-seller-plan.mjs?v=20261225z2";
import { stepSummary } from "../src/panel-steps.mjs?v=20261225z2";

const { state, buildOfferGroups, optimizeCart } = __testing;
const read = path => readFile(new URL(path, import.meta.url), "utf8");
const plain = value => JSON.parse(JSON.stringify(value));
const LIST = "90000001";
const round = value => Math.round(value * 100) / 100;
const sandbox = { URL };
for (const name of ["wants-parser", "wantslist-parser", "wizard-parser", "wants-flow"]) vm.runInNewContext(await read(`../extension/cartforge-${name}.js`), sandbox);
const wizardData = plain(sandbox.CartforgeWizardParser.parseWizardResults(await read("fixtures/pages-2026-12/wizard-results.html")));
const listData = plain(sandbox.CartforgeWantsListParser.parseWantsList(await read("fixtures/pages-2026-12/wants-list.html"), `https://www.cardmarket.com/en/Magic/Wants/${LIST}`));
const cartText = await read("fixtures/real-cart-2026-12.txt");
state.shippingData = JSON.parse(await read("../shipping_data.json"));
const shippingRows = buildShippingIndex(state.shippingData);
ui.render = () => {};

const failures = [];
async function test(name, run) {
  try { await run(); } catch (error) { failures.push(name); console.error(`✗ ${name}\n  ${error.message}`); }
}

function start(parsed) {
  state.parsed = parsed;
  state.activeDemandGroups = null;
  state.demandAmbiguities = [];
  state.variantPreferences = {};
  state.candidateSellers = [];
  state.optimizationResult = null;
  state.desiredQuantityByCard = Object.fromEntries(buildOfferGroups(parsed.sellers).map(group => [group.cardName, group.requiredQuantity]));
  return parsed;
}
const wizardResult = (data = wizardData) => start(parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload({ data })), state.shippingData).parsed);
const cartResult = () => start(parseExtractedCartPayload(cartText, state.shippingData).parsed);
const groupsNow = () => state.activeDemandGroups || buildOfferGroups(state.parsed.sellers);
const merge = captures => mergeStock(state.parsed.sellers, groupsNow(), captures);
const withStock = captures => { state.candidateSellers = captures; const result = runPlanOptimization(); return { result, impact: state.candidateImpact }; };
const addsOf = result => result.selectedOffers.filter(offer => offer.source === "candidate");
const candidatesOf = context => context.offerGroups.flatMap(group => group.offers.filter(offer => offer.source === "candidate").map(offer => [group, offer]));

let nextArticle = 5000;
// An offer as the wants-page parser reports it, for an article of the Wizard result.
const articles = wizardData.sellers.flatMap(seller => seller.articles);
const stockOf = (name, changes = {}) => {
  const article = articles.find(item => item.cardName === name);
  return { idArticle: String(nextArticle++), productId: String(article.idProduct), cardName: name, expansion: article.expansion, condition: article.condition,
    language: article.language, foil: article.foil, extras: article.foil ? ["Foil"] : [], price: article.unitPrice, available: article.quantity, wantsListId: LIST, ...changes };
};
const capture = (sellerName, offers, changes = {}) => ({ sellerName, sellerCountry: "Germany", wantsListId: LIST, capturedAt: new Date().toISOString(), offers, ...changes });

// ── cause 1: names ──────────────────────────────────────────────────────────────────────────
await test("offers for all 12 wanted cards match a Wizard result, like they match a cart", () => {
  const all = [capture("FreshSeller", articles.map(article => stockOf(article.cardName)))];
  assert.equal(all[0].offers.length, 12);
  cartResult();
  assert.equal(merge(all).stats.beforeFilter, 12, "cart");
  wizardResult();
  const { stats } = merge(all);
  assert.deepEqual([stats.beforeFilter, stats.notInCart], [12, 0], "Wizard");
  applyWantsCapture({ data: listData });
  assert.equal(merge(all).stats.beforeFilter, 12, "Wizard with its wants list");
});

await test("the real wants-list page of a seller matches a Wizard result", async () => {
  const page = plain(sandbox.CartforgeWantsParser.parseWantsPage(await read("fixtures/pages-2026-12/seller-wants-view.html"), `https://www.cardmarket.com/en/Magic/Users/FreshSeller/Offers/Singles?idWantslist=${LIST}`));
  wizardResult();
  assert.equal(merge([capture("FreshSeller", page.offers)]).stats.beforeFilter, 1);
});

// ── which demand an offer belongs to ────────────────────────────────────────────────────────
const swamps = ["Swamp (V.1)", "Swamp (V.2)", "Swamp (V.3)"];
for (const [what, prepare] of [
  ["Wizard result", wizardResult],
  ["Wizard result with its wants list", () => { wizardResult(); applyWantsCapture({ data: listData }); }],
  ["cart", cartResult]
]) await test(`${what}: three Swamp versions each get only their own printing`, () => {
  prepare();
  const context = merge([capture("FreshSeller", swamps.map(name => stockOf(name, { price: 0.1 })))]);
  const placed = candidatesOf(context);
  assert.equal(placed.length, 3);
  for (const [group, offer] of placed) {
    const own = new Set(group.offers.filter(item => item.source === "cart").map(item => item.productId));
    assert.deepEqual([...own], [offer.productId], `${offer.cardName} in ${group.cardName}`);
  }
  assert.equal(new Set(placed.map(([group]) => group.cardName)).size, 3);
});

await test("without a wants list a Wizard demand takes only the same product and foil state", () => {
  wizardResult();
  const name = "Cavern of Souls";
  const context = merge([capture("FreshSeller", [
    stockOf(name), stockOf(name, { productId: "254452", price: 1 }), stockOf(name, { foil: true, price: 1 }),
    stockOf(name, { productId: "", price: 1 }), stockOf(name, { foil: null, price: 1 })
  ])]);
  assert.deepEqual(candidatesOf(context).map(([, offer]) => offer.unitPrice), [34.99]);
  assert.equal(context.stats.otherPrinting, 4, "counted, not hidden");
  // An applied "any printing" want is the user's own, wider rule.
  applyWantsCapture({ data: listData });
  assert.equal(merge([capture("FreshSeller", [stockOf(name, { productId: "254452", price: 1 })])]).stats.beforeFilter, 1);
});

await test("an offer that fails a wants rule is never used, however cheap", () => {
  wizardResult();
  applyWantsCapture({ data: listData });
  const { result } = withStock([capture("Seller08", [
    stockOf("Crystalline Entity", { language: "German", price: 0.01 }), stockOf("Crystalline Entity", { condition: "Played", price: 0.01 }),
    stockOf("Hardened Scales", { productId: "1", price: 0.01 }), stockOf("Swamp (V.1)", { foil: false, price: 0.01, available: 7 })
  ])]);
  assert.deepEqual(addsOf(result), []);
  assert.equal(state.candidateStats.excludedByDemand, 4);
});

await test("one listing that fits two wants serves both, never more copies than it has", () => {
  wizardResult();
  const want = listData.wants.find(item => item.cardName === "Crystalline Entity");
  applyWantsCapture({ data: { ...listData, wants: [{ ...want, idWant: "a", row: 1 }, { ...want, idWant: "b", row: 2 }] } });
  const context = merge([capture("Seller08", [stockOf("Crystalline Entity", { price: 0.5, available: 1 })])]);
  assert.deepEqual([candidatesOf(context).length, context.stats.beforeFilter, context.stats.afterFilter], [2, 1, 1], "two demands, one offer");
  assert.equal(addsOf(optimizeCart(context.sellers, context.offerGroups)).reduce((sum, offer) => sum + offer.requiredQuantity, 0), 1);
});

await test("stock adds offers, never wanted copies", () => {
  wizardResult();
  const before = groupsNow().map(group => [group.cardName, group.requiredQuantity]);
  const context = merge([capture("FreshSeller", articles.map(article => stockOf(article.cardName, { available: 30 })))]);
  assert.deepEqual(context.offerGroups.map(group => [group.cardName, group.requiredQuantity]), before);
});

// ── causes 2 and 3: trustee fee and changed shipments ───────────────────────────────────────
await test("a cheaper offer at a seller of the Wizard result changes the plan, as an estimate", () => {
  wizardResult();
  const { result, impact } = withStock([capture("Seller08", [stockOf("Crystalline Entity")])]);
  assert.equal(impact.state, "improved");
  assert.deepEqual(addsOf(result).map(offer => [offer.cardName, offer.sellerName]), [["Crystalline Entity", "Seller08"]]);
  assert.ok(!result.usedSellers.some(({ seller }) => seller.sellerName === "Seller09"), "Seller09 is no longer needed");
  assert.equal(impact.estimate, true);
  assert.ok(impact.savings > 0 && impact.savings <= 2.6, `saves at most Seller09's shipping: ${impact.savings}`);
  assert.match(headlineText(describeCandidateImpact(impact).headline), /saves €\d+\.\d\d \(estimate\)/);
  assert.equal(result.totalIncomplete, false);
  assert.equal(result.estimated, true);
  assert.equal(result.statusLabel, "Needs review");
  assert.ok(result.costNotes.some(note => /Wizard.*estimate/i.test(note)));
  assert.equal(round(result.savings), impact.savings, "both sides of the saving carry the estimated fee");
  const text = buildBuyingPlanText(result);
  assert.match(text, /Shipping: EUR \d+\.\d\d \(estimate\)/);
  assert.match(text, /Trustee: EUR \d+\.\d\d \(estimate\)/);
  // Every view of the plan says so too.
  assert.match(resultSummaryTemplate(result), /Total cost \(estimate\)/);
  assert.match(optimizationSummaryTemplate(result), /Shipping<\/span>\s*<strong>[^<]*\(estimate\)/);
  Object.assign(state, { optimizationResult: result, optimizationStale: false, candidateImpact: impact, candidateStatus: "loaded" });
  const own = result.usedSellers.find(({ seller }) => seller.sellerName === "Seller08");
  const card = sellerPlanTemplate(own.seller, own.sellerIndex, 1, result.selectedOffers.filter(offer => offer.sellerIndex === own.sellerIndex), result.sellerCosts.find(cost => cost.sellerIndex === own.sellerIndex));
  assert.equal(card.match(/\d\.\d\d \(estimate\)/g)?.length, 4, "shipping and trustee fee, in the overview and the breakdown");
  assert.match(candidateStatusTemplate(), /saves [^<]*\(estimate\)/);
  assert.match(stepSummary("plan", state), /saves €\d+\.\d\d \(estimate\)/);
  Object.assign(state, { optimizationResult: null, candidateImpact: null, candidateStatus: "idle" });
});

await test("the trustee fee of moved cards counts in the comparison", () => {
  // 17.49 + 16.95 passes 25 €, so the fee applies at Seller08.
  wizardResult();
  const { result } = withStock([capture("Seller08", [stockOf("Minamo, School at Water's Edge", { price: 1 }), stockOf("Phyrexian Tower", { price: 10 })])]);
  const cost = result.sellerCosts.find(item => result.usedSellers.find(entry => entry.sellerIndex === item.sellerIndex).seller.sellerName === "Seller08");
  assert.equal(cost.trusteeUnknown, false);
  assert.ok(cost.trusteeFeeValue > 0);
});

await test("stock that does not help leaves the Wizard plan exactly as without stock", () => {
  wizardResult();
  const without = withStock([]).result;
  const { result, impact } = withStock([capture("Seller08", [stockOf("Crystalline Entity", { price: 50 })])]);
  assert.equal(impact.state, "nothing-better");
  assert.deepEqual(plain(result), plain(without));
  assert.equal(result.unknownTrustee, false);
  assert.equal(result.estimated, false, "the Wizard's own parcels cost what it said");
});

const shipment = seller => seller.items.map((item, itemIndex) => ({ ...item, itemIndex, unitPrice: item.price, requiredQuantity: item.quantity, source: "cart" }));
const extra = { cardName: "Extra", itemIndex: "cand:1", articleId: "1", quantity: 1, requiredQuantity: 1, unitPrice: 0.1, source: "candidate" };
await test("a Wizard shipment with added cards never costs less than the Wizard saw", () => {
  const { sellers } = wizardResult();
  sellers.forEach((seller, index) => {
    const same = estimateSellerCost(seller, index, shipment(seller), shippingRows);
    assert.deepEqual([same.shippingValue, same.shippingEstimated], [seller.shippingValue, false], `${seller.sellerName} unchanged`);
    for (const quantity of [1, 4, 20]) {
      const cost = estimateSellerCost(seller, index, [...shipment(seller), { ...extra, requiredQuantity: quantity }], shippingRows);
      assert.ok(cost.totalCost >= seller.shippingValue, `${seller.sellerName} +${quantity}: ${cost.totalCost}, trustee fee included`);
      assert.deepEqual([cost.shippingEstimated, cost.shippingUnknown], [true, false]);
    }
  });
});

await test("added cards that need a bigger letter pay the table price", () => {
  const seller = wizardResult().sellers[7];
  const cost = estimateSellerCost(seller, 7, [...shipment(seller), { ...extra, requiredQuantity: 20 }], shippingRows);
  const table = estimateSellerCost({ ...seller, shippingCostObserved: false, shippingCostOverride: null }, 7, [...shipment(seller), { ...extra, requiredQuantity: 20 }], shippingRows);
  assert.ok(table.shippingValue > seller.shippingValue);
  assert.equal(cost.shippingValue, table.shippingValue);
});

await test("swapped cards: the higher of both prices; removed cards: the observed price", () => {
  const { sellers } = wizardResult();
  const seller = sellers[5]; // three Swamps for 8.85 €
  assert.equal(seller.shippingValue, 8.85);
  const rows = shipment(seller);
  const cost = offers => estimateSellerCost(seller, 5, offers, shippingRows);
  const swapped = cost([...rows.slice(1), extra]);
  assert.deepEqual([swapped.shippingValue, swapped.shippingEstimated], [8.85, true]);
  const removed = cost(rows.slice(1)), fewer = cost([{ ...rows[0], requiredQuantity: 3 }, ...rows.slice(1)]);
  assert.deepEqual([removed.shippingValue, removed.shippingEstimated], [8.85, true]);
  assert.deepEqual([fewer.shippingValue, fewer.shippingEstimated], [8.85, true]);
  // Removing needs no table: the observed price stands even where no row exists.
  assert.equal(estimateSellerCost(seller, 5, rows.slice(1), []).shippingValue, 8.85);
});

await test("a changed shipment without a valid table row stays unknown", () => {
  const seller = wizardResult().sellers[5];
  const cost = estimateSellerCost(seller, 5, [...shipment(seller), extra], []);
  assert.deepEqual([cost.shippingUnknown, cost.shippingValue, cost.shippingReferenceValue, cost.totalCost], [true, null, 8.85, Infinity]);
});

// ── cause 5: only stock of the applied wants list ───────────────────────────────────────────
const extensionHost = stored => createExtensionHost({ surface: "panel", flow: sandbox.CartforgeWantsFlow, chrome: { storage: { local: { get: async () => structuredClone(stored) }, onChanged: { addListener() {} } }, runtime: { getURL: path => path } } });
const saved = (selectedListId = "") => ({
  kaikataPageCapturesV1: { selectedListId },
  cartforgeCandidatesV1: { a: capture("Seller01", [stockOf("Hardened Scales")]), b: capture("Seller02", [stockOf("Hardened Scales")], { wantsListId: "777" }) }
});
async function loaded(selectedListId) {
  host.getCandidates = extensionHost(saved(selectedListId)).getCandidates;
  await loadCandidatesFromExtension();
  return [...state.candidateSellers.map(item => item.sellerName)];
}
await test("a Wizard result uses only the stock of its applied wants list", async () => {
  wizardResult();
  applyWantsCapture({ data: listData });
  assert.deepEqual(await loaded(""), ["Seller01"]);
  assert.deepEqual([state.candidateExcluded.otherWantsList, state.candidateFallback], [1, false]);
  assert.deepEqual(await loaded("777"), ["Seller01"], "another list selected afterwards does not add its stock");
});
await test("without an applied list a Wizard result uses the selected list, and nothing when there is none", async () => {
  wizardResult();
  assert.deepEqual(await loaded("777"), ["Seller02"]);
  assert.deepEqual(await loaded(""), []);
  assert.deepEqual([state.candidateExcluded.otherWantsList, state.candidateFallback], [2, false]);
});
await test("applying a list reloads the stock of a Wizard result", async () => {
  wizardResult();
  await loaded("777");
  applyWantsCapture({ data: listData });
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual([...state.candidateSellers.map(item => item.sellerName)], ["Seller01"]);
});
await test("a cart keeps its own wants-list rule", async () => {
  cartResult();
  state.parsed.wantsListIds = [];
  assert.deepEqual(await loaded(""), ["Seller01", "Seller02"]);
  assert.equal(state.candidateFallback, true);
});

await test("a confirmed plan knows for which rows the wants list takes any printing", async () => {
  const free = async (prepare) => {
    wizardResult(); state.candidateSellers = []; prepare();
    state.optimizationResult = runPlanOptimization();
    const { ok, plan, error } = await buildCurrentConfirmedPlan();
    assert.ok(ok, error);
    return [...new Set(plan.rows.filter((row) => row.anyPrinting).map((row) => row.cardName.replace(/ \(V\.\d+\)$/, "")))].sort();
  };
  const any = [...new Set(listData.wants.filter((want) => want.productPath === "any").map((want) => want.cardName))].sort();
  assert.ok(any.length && any.length < listData.wants.length);
  assert.deepEqual(await free(() => applyWantsCapture({ data: listData })), any);
  assert.deepEqual(await free(() => {}), [], "without a list nobody said so");
});

assert.deepEqual(failures, [], "failed tests");
console.log("✓ wizard-stock-match: demand rules, Swamp versions, estimated trustee and shipping, applied wants list");
