import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseExtractedCartPayload } from "../src/importer.mjs";
import { __testing } from "../src/app.mjs";

// Cart captured 18 Dec 2026 (the cart built from the Wizard result in pages-2026-12, with one
// seller swapped). tests/fixtures/real-cart-2026-12.txt is what the real extension content script
// copies from tests/fixtures/pages-2026-12/cart.html; regenerate with
//   node scripts/extract-cart-fixture.cjs tests/fixtures/pages-2026-12/cart.html tests/fixtures/real-cart-2026-12.txt
const shippingData = JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8"));
const cartText = await readFile(new URL("./fixtures/real-cart-2026-12.txt", import.meta.url), "utf8");
const payload = JSON.parse(cartText.slice("CARTFORGE_CART=".length));
const round = (value) => Math.round(value * 100) / 100;
const euro = (text) => Number(String(text).replace(/\./g, "").replace(",", "."));

// --- 1. Extraction (what the extension produced)
assert.equal(payload.sellers.length, 10);
assert.deepEqual(payload.warnings, []);
assert.ok(payload.sellers.some((seller) => seller.items.some((item) => !item.rawLine.includes("\n"))), "Fixture keeps the extension's flattened duplicate rows.");

// The cart's own per-seller summary: Shipping, optional Trustee Service, Total.
const cartSummary = Object.fromEntries(payload.sellers.map((seller) => {
  const match = seller.rawText.match(/Shipping\n([\d.,]+) €\n(?:Trustee Service\n([\d.,]+) €\n)?Total\n([\d.,]+) €/);
  assert.ok(match, `${seller.sellerName}: summary found`);
  return [seller.sellerName, { shipping: euro(match[1]), trustee: match[2] ? euro(match[2]) : 0, total: euro(match[3]) }];
}));
const cartTotal = round(Object.values(cartSummary).reduce((sum, seller) => sum + seller.total, 0));
assert.equal(cartTotal, 336.53);

// --- 2. Import
const imported = parseExtractedCartPayload(cartText, shippingData);
assert.equal(imported.ok, true);
const sellers = imported.parsed.sellers;
const items = sellers.flatMap((seller) => seller.items);
assert.equal(items.length, 12, "Flattened duplicates are dropped.");
assert.ok(items.every((item) => item.rawLine.includes("\n")));
assert.equal(items.reduce((sum, item) => sum + item.quantity, 0), 30);
assert.deepEqual(
  Object.fromEntries(sellers.map((seller) => [seller.sellerName, seller.sellerCountry])),
  {
    Seller01: "Germany", Seller02: "Germany", Seller04: "Germany", Seller05: "Germany", Seller06: "Italy",
    Seller07: "Belgium", Seller08: "Germany", Seller09: "Spain", Seller10: "Netherlands", Seller11: "Spain"
  }
);
assert.ok(sellers.every((seller) => seller.observedShipping?.selected?.price > 0), "Every seller's selected shipping method is read.");
assert.ok(items.every((item) => item.price === round(item.price) && item.price > 0 && item.price < 110), "No phantom prices.");

// --- 3. Model vs cart, seller by seller
const offerGroups = __testing.buildOfferGroups(sellers);
__testing.state.shippingData = shippingData;
__testing.state.variantPreferences = {};
__testing.state.desiredQuantityByCard = __testing.buildDefaultDesiredQuantities(offerGroups);
const result = __testing.optimizeCart(sellers, offerGroups);
assert.equal(round(result.currentTotal), cartTotal, "KAIKATA's 'current' total equals the cart.");

// Known gaps (docs/overhaul-backlog.md, revision log 18 Dec 2026), kept out of the exact checks:
//  - Seller06 offers only one tracked parcel; the model still uses a cheaper table letter.
//  - Seller10's trustee fee is 1% in the cart, the model's rule gives 0.5%.
//  - The three Swamp versions form one card group, and a group is served by one offer, so
//    7 of 21 Swamps are planned (see 4.).
const KNOWN_SHIPPING_GAP = new Set(["Seller06"]);
const KNOWN_TRUSTEE_GAP = new Set(["Seller06", "Seller10"]);
for (const cost of result.sellerCosts) {
  const name = sellers[cost.sellerIndex].sellerName;
  const cart = cartSummary[name];
  if (!KNOWN_SHIPPING_GAP.has(name)) {
    assert.equal(cost.shippingValue, cart.shipping, `${name}: shipping`);
    assert.equal(cost.shippingMethod, sellers[cost.sellerIndex].observedShipping.selected.method, `${name}: same method as the cart`);
  }
  if (!KNOWN_TRUSTEE_GAP.has(name)) assert.equal(round(cost.trusteeFeeValue), cart.trustee, `${name}: trustee`);
  if (KNOWN_SHIPPING_GAP.has(name) || KNOWN_TRUSTEE_GAP.has(name)) {
    console.log(`Known gap ${name}: model ${cost.shippingMethod} ${cost.shippingValue} + trustee ${cost.trusteeFeeValue} vs cart ${cart.shipping} + ${cart.trustee}`);
  }
}

// --- 4. Variant grouping (documents current behavior; the wants-list work must change it)
const swampGroup = offerGroups.find((group) => group.cardName === "Swamp");
assert.ok(swampGroup && swampGroup.offers.length === 3, "Swamp (V.1)/(V.2)/(V.3) are grouped as one card today.");
assert.equal(offerGroups.length, 10);
console.log(`Real cart 2026-12: cart ${cartTotal.toFixed(2)} €, KAIKATA plan ${result.selectedTotal.toFixed(2)} € (includes 14 dropped Swamps and the known gaps)`);
console.log("✅ real-cart-2026-12 passed");
