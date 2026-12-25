import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { wizardCaptureToCartPayload, adaptSelectedWants } from "../src/offer-demand-adapter.mjs?v=20261225z2";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261225z2";
import { buildOfferGroups, unresolvedOfferRows } from "../src/offer-groups.mjs?v=20261225z2";
import { coerceItemField } from "../src/format.mjs?v=20261225z2";
import { state } from "../src/app-context.mjs?v=20261225z2";
import { buildCurrentConfirmedPlan } from "../src/plan-confirm.mjs?v=20261225z2";
import { __testing } from "../src/app.mjs?v=20261225z2";
import { desiredCardTemplate, variantBodyTemplate } from "../src/view-review.mjs?v=20261225z2";

await import("../extension/cartforge-wants-parser.js");
await import("../extension/cartforge-wizard-parser.js");
const { parseWizardResults } = globalThis.CartforgeWizardParser;
const html = await readFile(new URL("./fixtures/pages-2026-12/wizard-results.html", import.meta.url), "utf8");
const wizardCapture = { kind: "wizard", sourceUrl: "fixture://wizard-results", data: parseWizardResults(html) };
const payload = wizardCaptureToCartPayload(wizardCapture);
const imported = parseExtractedCartPayload(JSON.stringify(payload));
assert.equal(imported.ok, true);
assert.equal(imported.parsed.source, "wizard-capture");
assert.equal(imported.parsed.sellerCount, 10);
assert.equal(imported.parsed.sellers.reduce((sum, seller) => sum + seller.items.reduce((n, item) => n + item.quantity, 0), 0), 30);
assert.equal(Math.round(imported.parsed.sellers.reduce((sum, seller) => sum + seller.articleValue + seller.shippingValue, 0) * 100), 33628);
assert.ok(imported.parsed.sellers.every(seller => seller.trusteeValue === null && !seller.trusteeUnknown));

// Wizard rows are selected copies. Equal exact products and finishes add across sellers,
// while different product IDs and foil states remain independent demands.
const groups = buildOfferGroups(imported.parsed.sellers);
assert.equal(groups.reduce((sum, group) => sum + group.requiredQuantity, 0), 30);
assert.ok(groups.some(group => group.offers.some(offer => offer.productId) && group.wizardSelection));
const swamp = groups.filter(group => group.offers.some(offer => offer.cardName.startsWith("Swamp")));
assert.equal(swamp.length, 3, "three selected Swamp product IDs must remain separate");
assert.deepEqual(swamp.map(group => group.requiredQuantity).sort((a, b) => a - b), [7, 7, 7]);
state.shippingData = [];
state.variantPreferences = {};
state.desiredQuantityByCard = Object.fromEntries(groups.map(group => [group.cardName, group.requiredQuantity]));
const correctedWizardResult = __testing.optimizeCart(imported.parsed.sellers, groups);
assert.equal(correctedWizardResult.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0), 30);
assert.equal(Math.round(correctedWizardResult.selectedTotal * 100), 33628);
assert.equal(correctedWizardResult.unknownTrustee, false);
assert.equal(correctedWizardResult.totalIncomplete, false, 'the Wizard total has everything in it');

const identityCapture = { kind: "wizard", data: { warnings: [], sellers: [
  { sellerName: "Seller A", country: "Germany", articleValue: 3, shipping: 0, total: 3, warnings: [], articles: [
    { idArticle: "a1", idProduct: "same-print", cardName: "Identity Card", quantity: 1, unitPrice: 1, foil: false, warnings: [] },
    { idArticle: "a2", idProduct: "same-print", cardName: "Identity Card", quantity: 1, unitPrice: 1, foil: true, warnings: [] }
  ] },
  { sellerName: "Seller B", country: "Germany", articleValue: 1, shipping: 0, total: 1, warnings: [], articles: [
    { idArticle: "b1", idProduct: "same-print", cardName: "Identity Card", quantity: 1, unitPrice: 1, foil: false, warnings: [] }
  ] }
] } };
const identityParsed = parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload(identityCapture))).parsed;
const identityGroups = buildOfferGroups(identityParsed.sellers);
assert.equal(identityGroups.length, 2);
assert.deepEqual(identityGroups.map(group => [group.offers[0].foil, group.requiredQuantity]).sort((a, b) => Number(a[0]) - Number(b[0])), [[false, 2], [true, 1]]);

function wizardWithArticle(article, sellerWarnings = [], articleWarnings = []) {
  return {
    kind: "wizard",
    data: {
      warnings: [],
      sellers: [{
        sellerName: "Seller Missing", country: "Germany", articleValue: 4, shipping: 2, total: 6,
        warnings: sellerWarnings,
        articles: [{ idArticle: "article-77", idProduct: "product-77", cardName: "Test Card", expansion: "Set", condition: "Near Mint", language: "English", foil: false, extras: [], ...article, warnings: articleWarnings }]
      }]
    }
  };
}

const missingQuantityPayload = wizardCaptureToCartPayload(wizardWithArticle({ quantity: null, unitPrice: 4 }, ["Seller warning"], ["Missing or unparsed quantity."]));
assert.ok(missingQuantityPayload.warnings.some(warning => warning.includes("Seller Missing") && warning.includes("Seller warning")));
assert.ok(missingQuantityPayload.warnings.some(warning => warning.includes("Seller Missing") && warning.includes("article-77") && warning.includes("quantity")));
const missingQuantity = parseExtractedCartPayload(JSON.stringify(missingQuantityPayload)).parsed;
assert.equal(missingQuantity.sellers[0].items[0].quantity, null);
assert.equal(missingQuantity.sellers[0].items[0].price, 4);
assert.equal(buildOfferGroups(missingQuantity.sellers)[0].offers[0].quantity, 0);
assert.deepEqual(unresolvedOfferRows(missingQuantity.sellers).map(row => row.field), ["quantity"]);
const missingQuantityGroup = buildOfferGroups(missingQuantity.sellers)[0];
state.desiredQuantityByCard = { [missingQuantityGroup.cardName]: missingQuantityGroup.requiredQuantity };
assert.match(desiredCardTemplate(missingQuantityGroup), /Quantity needed/);

const missingPricePayload = wizardCaptureToCartPayload(wizardWithArticle({ quantity: 1, unitPrice: null }, [], ["Missing or unparsed unitPrice."]));
const missingPrice = parseExtractedCartPayload(JSON.stringify(missingPricePayload)).parsed;
assert.equal(missingPrice.sellers[0].items[0].price, null);
assert.equal(buildOfferGroups(missingPrice.sellers)[0].offers[0].unitPrice, null);
assert.deepEqual(unresolvedOfferRows(missingPrice.sellers).map(row => row.field), ["price"]);
const missingPriceGroup = buildOfferGroups(missingPrice.sellers)[0];
state.desiredQuantityByCard = { [missingPriceGroup.cardName]: missingPriceGroup.requiredQuantity };
assert.match(desiredCardTemplate(missingPriceGroup), /Price unknown/);
assert.match(variantBodyTemplate(missingPriceGroup), /Unknown/);

// Explicit zero remains a real price and manual correction removes the import blocker.
const explicitZero = parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload(wizardWithArticle({ quantity: 1, unitPrice: 0 })))).parsed;
assert.equal(explicitZero.sellers[0].items[0].price, 0);
assert.deepEqual(unresolvedOfferRows(explicitZero.sellers), []);
assert.equal(coerceItemField("quantity", ""), null);
assert.equal(coerceItemField("quantity", "2"), 2);
assert.equal(coerceItemField("price", ""), null);
assert.equal(coerceItemField("price", "0"), 0);
missingQuantity.sellers[0].items[0].quantity = coerceItemField("quantity", "2");
assert.deepEqual(unresolvedOfferRows(missingQuantity.sellers), []);

// Confirmation rejects any unresolved imported row even if a stale result object exists.
state.parsed = missingPrice;
state.optimizationResult = { selectedOffers: [] };
const blockedPlan = await buildCurrentConfirmedPlan();
assert.equal(blockedPlan.ok, false);
assert.match(blockedPlan.error, /Seller Missing.*Test Card.*price/);
state.parsed = { sellers: [] };
state.optimizationResult = null;

// Any-printing wants still see all Wizard printing groups; their explicit row quantity is retained.
const anyWant = {
  idWant: "want-any", row: 1, cardName: "Swamp", quantity: 2, productPath: "any", idProduct: null,
  expansion: "", languageAny: true, languages: [], minCondition: "Good", foil: "any", signed: "any", altered: "any", warnings: []
};
const adapted = adaptSelectedWants({ capture: { data: { wants: [anyWant], warnings: [] } }, offerGroups: groups });
assert.equal(adapted.ambiguities.length, 0);
assert.equal(adapted.groups[0].requiredQuantity, 2);
assert.equal(adapted.groups[0].offers.length, 3);

console.log("✓ Wizard import regressions: selected copies, exact print/foil identity, missing fields, warnings and wants quantities");
