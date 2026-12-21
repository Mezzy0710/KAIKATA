import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { parseExtractedCartPayload } from "../src/importer.mjs";
import { buildShippingIndex } from "../src/parser.mjs";
import { buildSellerShippingRecords } from "../src/shipping-calibration.mjs";
import { estimateSellerCost } from "../src/seller-cost.mjs";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs";
import { analyzeSellerHeadroom, rankSellerFlags } from "../src/shipping-headroom.mjs";
import { estimateShipmentWeight } from "../src/shipping.mjs";

const rows = [
  { country: "Germany", method: "Letter 20g", price: 1, tracked: false, max_weight_g: 20, max_value_eur: 24.99 },
  { country: "Germany", method: "Letter 50g", price: 1.5, tracked: false, max_weight_g: 50, max_value_eur: 24.99 },
  { country: "Germany", method: "Letter 100g", price: 2, tracked: false, max_weight_g: 100, max_value_eur: 24.99 },
  { country: "Germany", method: "Letter 500g", price: 2.5, tracked: false, max_weight_g: 500, max_value_eur: 24.99 },
  { country: "Germany", method: "Tracked Letter", price: 3, tracked: true, is_letter: true, max_weight_g: 100, max_value_eur: 100 },
  { country: "Germany", method: "Tracked Parcel", price: 5, tracked: true, max_weight_g: 500, max_value_eur: 500 }
];
function headroom(count, value, overrides = {}) {
  const seller = { sellerName: "Seller", sellerCountry: "Germany", items: [], ...overrides.seller };
  const offers = Array.from({ length: count }, (_, index) => ({ cardName: `Card ${index}`, unitPrice: value / count, requiredQuantity: 1 }));
  const selected = rows.filter((row) => row.tracked ? value >= 25 : value < 25).filter((row) => value <= row.max_value_eur).sort((a, b) => a.price - b.price).find((row) => estimateShipmentWeight(count) <= row.max_weight_g);
  const currentShipping = overrides.shippingValue ?? selected?.price;
  return analyzeSellerHeadroom({ seller, sellerIndex: 0, offers, sellerCost: { shippingValue: currentShipping, source: "recalculated", shippingUnknown: overrides.shippingUnknown }, shippingRecords: overrides.records || rows });
}

// Weight brackets: below each edge, the last copy fits at the current price; at and above
// the edge the next copy needs a higher priced method or exceeds known capacity.
assert.equal(headroom(3, 5).additionalCards, 1);
assert.equal(headroom(4, 5).additionalCards, 0);
assert.equal(headroom(5, 5).currentShipping, 1.5, "the first card above four crosses the 4-card step");
assert.equal(headroom(16, 5).additionalCards, 1);
assert.equal(headroom(17, 5).additionalCards, 0);
assert.equal(headroom(18, 5).currentShipping, 2, "the first card above seventeen crosses the 17-card step");
assert.equal(headroom(39, 5).additionalCards, 1);
assert.equal(headroom(40, 5).additionalCards, 0);
assert.equal(headroom(41, 5).currentShipping, 2.5, "the first card above forty uses the estimated weight row");
assert.equal(headroom(41, 5).estimated, true);

// Value boundary: below €25 only €0.01 remains; at €25 the tracked method applies. At €100
// there is no value room on the tracked letter; above €100 the parcel rate is required.
assert.equal(headroom(1, 24.98).valueRoom, 0.01);
assert.equal(headroom(1, 24.99).valueRoom, 0);
assert.equal(headroom(1, 25).currentShipping, 3);
assert.equal(headroom(1, 25).valueRoom, 75);
assert.equal(headroom(1, 25.01).currentShipping, 3);
assert.equal(headroom(1, 99.99).valueRoom, 0.01);
assert.equal(headroom(1, 100).valueRoom, 0);
assert.equal(headroom(1, 100.01).currentShipping, 5);

// Seller method restrictions win over cheaper country-table fallback rows.
const restricted = headroom(4, 25, {
  seller: { observedShipping: { selected: { method: "Tracked Parcel" } } },
  records: [
    { ...rows[2], fallbackOnly: true },
    { ...rows[4], max_weight_g: 20, price: 8, fallbackOnly: false }
  ],
  shippingValue: 8
});
assert.equal(restricted.additionalCards, 0);
assert.equal(restricted.currentShipping, 8);

assert.equal(headroom(4, 5, { seller: { shippingCostOverride: 1.25 } }).ok, false, "fixed override never yields inferred headroom");
assert.equal(headroom(4, 5, { seller: { shippingCostObserved: true }, shippingValue: null, shippingUnknown: true }).ok, false, "changed Wizard shipment is unknown");

// A real same-card cart listing plus recalculated target costs can create a ranked
// consolidation opportunity. Its amount is explicitly hypothetical and separate from savings.
const source = { sellerName: "Small", sellerCountry: "Germany", items: [{ cardName: "Sol Ring", productId: "same-print", price: 2, quantity: 1, itemIndex: 0 }] };
const target = { sellerName: "Large", sellerCountry: "Germany", items: [{ cardName: "Sol Ring", productId: "same-print", price: 1.5, quantity: 1, itemIndex: 0 }] };
const entries = [
  { seller: source, sellerIndex: 0, offers: [{ cardName: "Sol Ring", productId: "same-print", unitPrice: 2, requiredQuantity: 1, itemIndex: 0 }], sellerCost: { source: "recalculated", shippingValue: 3, totalCost: 3, trusteeUnknown: false }, shippingRecords: rows },
  { seller: target, sellerIndex: 1, offers: [{ cardName: "Other", unitPrice: 1, requiredQuantity: 1, itemIndex: 1 }], sellerCost: { source: "recalculated", shippingValue: 1.5, totalCost: 1.5, trusteeUnknown: false }, shippingRecords: rows }
];
const flags = rankSellerFlags(entries);
assert.ok(flags.some((flag) => flag.type === "consolidation" && flag.sellerName === "Small" && flag.targetSellerName === "Large" && flag.amountAtStake > 0));
assert.ok(flags.every((flag, index) => index === 0 || (flags[index - 1].amountAtStake ?? -1) >= (flag.amountAtStake ?? -1)));
const unknownFinishFlags = rankSellerFlags([
  { ...entries[0], offers: [{ ...entries[0].offers[0], foil: true }] },
  entries[1]
]);
assert.equal(unknownFinishFlags.filter((flag) => flag.type === "consolidation").length, 0, "a known finish cannot be matched to a listing with unknown finish");

// Exercise both committed December inputs. Cart headroom uses calibrated observed methods;
// Wizard fixed shipping remains explicitly unavailable even when its current basket is exact.
const shippingData = JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8"));
const cartText = await readFile(new URL("./fixtures/real-cart-2026-12.txt", import.meta.url), "utf8");
const cart = parseExtractedCartPayload(cartText, shippingData).parsed;
const baseRows = buildShippingIndex(shippingData);
const calibrated = buildSellerShippingRecords({
  shippingRecords: baseRows, sellers: cart.sellers,
  cartCardCountBySeller: new Map(cart.sellers.map((seller, index) => [index, seller.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0)]))
}).recordsBySellerIndex;
const cartHeadrooms = cart.sellers.map((seller, sellerIndex) => {
  const offers = seller.items.map((item, itemIndex) => ({ ...item, sellerIndex, itemIndex, unitPrice: item.price, requiredQuantity: item.quantity }));
  const rowsForSeller = calibrated.get(sellerIndex) || baseRows;
  const cost = estimateSellerCost(seller, sellerIndex, offers, rowsForSeller);
  return analyzeSellerHeadroom({ seller, sellerIndex, offers, sellerCost: cost, shippingRecords: rowsForSeller });
});
assert.equal(cartHeadrooms.length, 10);
assert.ok(cartHeadrooms.some((entry) => entry.ok), "December cart fixture produces usable seller headroom rows.");

const extensionContext = {};
vm.runInNewContext(await readFile(new URL("../extension/cartforge-wants-parser.js", import.meta.url), "utf8"), extensionContext);
vm.runInNewContext(await readFile(new URL("../extension/cartforge-wizard-parser.js", import.meta.url), "utf8"), extensionContext);
const wizardHtml = await readFile(new URL("./fixtures/pages-2026-12/wizard-results.html", import.meta.url), "utf8");
const wizardPayload = wizardCaptureToCartPayload({ kind: "wizard", sourceUrl: "fixture://wizard", data: extensionContext.CartforgeWizardParser.parseWizardResults(wizardHtml) });
const wizard = parseExtractedCartPayload(JSON.stringify(wizardPayload), shippingData).parsed;
const wizardHeadrooms = wizard.sellers.map((seller, sellerIndex) => {
  const offers = seller.items.map((item, itemIndex) => ({ ...item, sellerIndex, itemIndex, unitPrice: item.price, requiredQuantity: item.quantity }));
  const cost = estimateSellerCost(seller, sellerIndex, offers, baseRows);
  return analyzeSellerHeadroom({ seller, sellerIndex, offers, sellerCost: cost, shippingRecords: baseRows });
});
assert.equal(wizardHeadrooms.length, 10);
assert.ok(wizardHeadrooms.every((entry) => !entry.ok && /override|unknown/i.test(entry.reason)), "Wizard observed fixed charges never imply free headroom.");

console.log("✓ shipping-headroom: boundaries, method restrictions, unknown overrides, ranked consolidation, December cart and Wizard fixtures");
