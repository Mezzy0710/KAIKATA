// The findings of the audit of 25 Dec 2026 that waited for a rule: printings of offers without a product ID,
// two shipping prices in one country, the limit of three versions, and sales on a row with a chosen condition.
import assert from "node:assert/strict";
import { applyWantsCapture, runPlanOptimization } from "../src/candidates-flow.mjs?v=20261227c2";
import { host } from "../src/host.mjs?v=20261227c2";
import { conditionChoice, wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261227c2";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261227c2";
import { parseObservedShipping } from "../src/shipping-calibration.mjs?v=20261227c2";
import { addsOf, buildOfferGroups, capture, cartResult, copiesOf, findItem, listData, LIST, merge, optimizeCart, round, start, state, stockRow, suite, withStock } from "./helpers/december.mjs";

const { test, finish } = suite("audit-open-findings");
host.getCandidates = async () => ({ ok: false });
host.surface = "panel";
console.info = () => {};

// ── an offer without a product ID ───────────────────────────────────────────────────────────
const SWAMPS = ["Swamp (V.1)", "Swamp (V.2)", "Swamp (V.3)"];
const swampOffer = (cardName, changes = {}) => capture("Seller08", [stockRow(findItem("Swamp (V.3)"), { idArticle: "7001", productId: "", cardName, price: 0.01, available: 30, ...changes })]);
const joined = (stock) => merge([stock]).offerGroups.filter((group) => group.offers.some((offer) => offer.articleId === "7001")).map((group) => group.cardName);

await test("a version named in the offer joins that version of the cart, not the last one", () => {
  cartResult();
  for (const name of SWAMPS) assert.deepEqual(joined(swampOffer(name)), [name]);
  assert.deepEqual(joined(swampOffer("Swamp (V.7)")), [], "a version the cart does not hold");
  assert.equal(merge([swampOffer("Swamp (V.7)")]).outcomes[0].reason, "printing");
  assert.deepEqual(joined(swampOffer("Swamp")), ["Swamp (V.3)"], "no version in the name: as before");
  assert.deepEqual(joined(swampOffer("Swamp (V.1)", { productId: findItem("Swamp (V.2)").item.productId })), ["Swamp (V.2)"], "a product ID decides");
});

await test("the plan never buys one version in place of another", () => {
  cartResult();
  const { result } = withStock([swampOffer("Swamp (V.1)")]);
  for (const name of SWAMPS) assert.equal(copiesOf(result.selectedOffers.filter((offer) => offer.cardName === name)), state.desiredQuantityByCard[name], name);
});

await test("a wants row that takes any version still does", () => {
  cartResult();
  const swamp = listData.wants.find((want) => want.cardName.startsWith("Swamp"));
  applyWantsCapture({ data: { ...listData, wants: [{ ...swamp, cardName: "Swamp", productPath: "any", idProduct: null, quantity: 5 }] } });
  assert.equal(joined(swampOffer("Swamp (V.7)")).length, 1);
});

await test("versions of a cart without product IDs are kept apart as well", () => {
  const seller = (sellerName, items) => ({ sellerName, sellerCountry: "Germany", countrySource: "manual", shippingValue: 0, trusteeValue: null, articleValue: 0, items: items.map(([cardName, price], index) => ({ id: `${index}`, cardName, condition: "NM", language: "English", quantity: 1, price })) });
  start({ sellers: [seller("A", [["Swamp (V.1)", 1], ["Swamp (V.2)", 1]])] });
  assert.deepEqual(merge([capture("Seller08", [{ idArticle: "7001", productId: "55", cardName: "Swamp (V.2)", condition: "Near Mint", language: "English", foil: false, price: 0.1, available: 4 }])])
    .offerGroups.map((group) => [group.cardName, group.offers.length]), [["Swamp (V.1)", 1], ["Swamp (V.2)", 2]]);
});

// ── shipping: what a seller was seen to charge is that seller's price ───────────────────────
const dropdown = (letter) => `Select shipping method\nRegular Letter (${letter} €) max. Weight: 50g\nNo tracking\nLetter (${letter} €)\n`;
await test("two sellers of one country with different prices: the plan costs no more than the cart", () => {
  const shop = (sellerName, letter, shippingValue, cards) => ({
    sellerName, sellerCountry: "Czech Republic", countrySource: "manual", shippingMethod: `Regular Letter (${letter} €) max. Weight: 50g`, trackingStatus: "untracked", shippingValue, trusteeValue: 0,
    articleValue: cards.length * 2, total: cards.length * 2 + shippingValue, observedShipping: { ...parseObservedShipping(dropdown(letter)), categories: {} },
    items: cards.map((cardName, index) => ({ id: `${sellerName}${index}`, cardName, condition: "NM", language: "English", quantity: 1, price: 2 }))
  });
  const { sellers } = start({ sellers: [shop("Low", "2,10", 2.1, ["Alpha", "Beta"]), shop("High", "2,71", 2.71, ["Gamma"])] });
  const plan = optimizeCart(sellers, buildOfferGroups(sellers));
  assert.deepEqual(plan.sellerCosts.map(({ shippingValue }) => shippingValue), [2.1, 2.71]);
  assert.equal(round(plan.selectedTotal), round(plan.currentTotal));
});

// ── the limit of three versions per card and seller ─────────────────────────────────────────
await test("the listing that covers the wanted copies counts, also as the fourth version", () => {
  cartResult();
  const own = findItem("Phyrexian Tower");
  state.desiredQuantityByCard["Phyrexian Tower"] = 4;
  const rows = [[1, 1], [1.1, 1], [1.2, 1], [1.3, 4], [1.4, 4]].map(([price, available], index) => stockRow(own, { idArticle: String(7001 + index), expansion: `Set ${index}`, price, available }));
  const tower = merge([capture("Seller08", rows)]).offerGroups.find((group) => group.cardName === "Phyrexian Tower");
  assert.deepEqual(tower.offers.filter((offer) => offer.source === "candidate").map((offer) => offer.articleId), ["7001", "7002", "7003", "7004"], "but not every version");
  // Four single copies of four versions hold the wanted copies only together.
  const singles = [1, 1.1, 1.2, 1.3, 1.4].map((price, index) => stockRow(own, { idArticle: String(7001 + index), expansion: `Set ${index}`, price, available: 1 }));
  assert.equal(copiesOf(addsOf(withStock([capture("Seller08", singles)]).result)), 4);
});

// ── a sale on a row whose minimum condition the user chose ──────────────────────────────────
const now = Date.now();
const article = (idArticle, cardName, unitPrice, condition = "NM") => ({ idArticle, idProduct: 11, cardName, expansion: "Set", idExpansion: 1, condition, conditionName: "", language: "English", quantity: 1, unitPrice, foil: false, extras: [], warnings: [] });
const wizard = (minutes, sellerName, one) => ({ schemaVersion: 1, kind: "wizard", capturedAt: new Date(now - minutes * 60000).toISOString(), sourceUrl: "", data: { warnings: [], sellers: [{ sellerName, country: "Germany", articleValue: one.unitPrice, shipping: 1.5, total: one.unitPrice + 1.5, warnings: [], articles: [one] }] } });
const row = { idWant: "5", row: 1, cardName: "Alpha", quantity: 1, productPath: "any", idProduct: null, languages: ["English"], minCondition: null, foil: "any", signed: "any", altered: "any", warnings: [] };
const page = (changes = {}) => capture("Shop", [], { capturedAt: new Date(now - 60000).toISOString(), complete: true, filtered: false, cartEmpty: true, ...changes });
function planWith(stock, choice, condition = "NM") {
  const results = [wizard(20, "Shop", article("1", "Alpha", 5, condition)), wizard(19, "Dear", article("2", "Alpha", 10))];
  start(parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload(results[0])), state.shippingData).parsed);
  Object.assign(state, { wizardResults: results, candidateSellers: [], wantsLists: {} });
  applyWantsCapture({ data: { id: LIST, wants: [row], warnings: [] } }, { 5: choice });
  state.candidateSellers = [stock];
  return runPlanOptimization();
}
await test("a proven sale counts on a row with a chosen condition", () => {
  const plan = planWith(page(), [conditionChoice("EX")]);
  assert.deepEqual([plan.selectedOffers[0].sellerName, plan.unshownCopies], ["Dear", []]);
});
await test("without proof the missing copy is named", () => {
  const plan = planWith(page({ cartEmpty: false }), [conditionChoice("EX")]);
  assert.deepEqual([plan.selectedOffers[0].sellerName, plan.unshownCopies.map(({ cardName, shown }) => [cardName, shown])], ["Shop", [["Alpha", 0]]]);
});
await test("a condition that was only accepted as unknown proves nothing, but the copy is named", () => {
  const plan = planWith(page(), ["minimum condition is unknown"]);
  assert.deepEqual([plan.selectedOffers[0].sellerName, plan.unshownCopies.length], ["Shop", 1]);
});

finish("printings without a product ID, shipping per seller, versions, chosen conditions");
