import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { adaptSelectedWants } from "../src/offer-demand-adapter.mjs";
import { parseExtractedCartPayload } from "../src/importer.mjs";
import { buildShippingIndex } from "../src/parser.mjs";
import { buildSellerShippingRecords } from "../src/shipping-calibration.mjs";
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
assert.deepEqual(
  Object.fromEntries(sellers.map((seller) => [seller.sellerName, seller.trusteeValue])),
  Object.fromEntries(Object.entries(cartSummary).map(([name, cart]) => [name, cart.trustee])),
  "The importer reads each seller's Trustee Service line (0 when the summary has none)."
);
assert.ok(items.every((item) => item.price === round(item.price) && item.price > 0 && item.price < 110), "No phantom prices.");

// --- 3. Model vs cart, seller by seller
const offerGroups = __testing.buildOfferGroups(sellers);
__testing.state.shippingData = shippingData;
__testing.state.variantPreferences = {};
__testing.state.desiredQuantityByCard = __testing.buildDefaultDesiredQuantities(offerGroups);
const result = __testing.optimizeCart(sellers, offerGroups);
assert.equal(round(result.currentTotal), cartTotal, "KAIKATA's 'current' total equals the cart.");

// The cart's own selection through the app's cost path: every cart row at its own seller, with
// the cart's quantities, on the calibrated per-seller shipping rows.
const calibrated = buildSellerShippingRecords({
  shippingRecords: buildShippingIndex(shippingData),
  sellers,
  cartCardCountBySeller: new Map(sellers.map((seller, index) => [index, seller.items.reduce((sum, item) => sum + item.quantity, 0)]))
}).recordsBySellerIndex;
const cartSelection = offerGroups.flatMap((group) => group.offers.map((offer) => ({ ...offer, requiredQuantity: offer.quantity })));
function costsOnCartSelection(sellerList) {
  return __testing.scoreSelection(cartSelection, sellerList, calibrated).sellerCosts;
}

// 3a. S4.0: shipping, method and trustee equal the cart for all 10 sellers.
const onCart = costsOnCartSelection(sellers);
assert.equal(onCart.length, 10);
for (const cost of onCart) {
  const seller = sellers[cost.sellerIndex];
  const cart = cartSummary[seller.sellerName];
  assert.equal(cost.shippingValue, cart.shipping, `${seller.sellerName}: shipping`);
  assert.equal(cost.shippingMethod, seller.observedShipping.selected.method, `${seller.sellerName}: same method as the cart`);
  assert.equal(round(cost.trusteeFeeValue), cart.trustee, `${seller.sellerName}: trustee`);
  assert.equal(round(cost.totalCost), round(cart.shipping + cart.trustee), `${seller.sellerName}: shipping + trustee`);
}
assert.equal(onCart.find((cost) => sellers[cost.sellerIndex].sellerName === "Seller06").shippingMethod, "DPD EXPRESS A0", "Seller06 is no longer priced with the table's Italian letter.");
assert.equal(onCart.find((cost) => sellers[cost.sellerIndex].sellerName === "Seller10").trusteeRate, 0.01, "Seller10's tracked letter pays 1 %.");

// 3b. The trustee RULE alone (without the cart's own fee, as for any other subset) reproduces
// the cart for 9 of 10 sellers. Open question, not decided by the evidence: Seller06 pays 0,05 EUR
// on 9,03 EUR, below the 25 EUR threshold. Either the buyer switched "Use Trustee service" on or
// the seller is new (fewer than 5 sales); the cart text shows neither. The model keeps the
// observed 0,05 EUR for the cart's own selection (3a) and charges 0 for other subsets.
const withoutObservedFee = sellers.map((seller) => ({ ...seller, trusteeValue: null }));
for (const cost of costsOnCartSelection(withoutObservedFee)) {
  const name = sellers[cost.sellerIndex].sellerName;
  if (name === "Seller06") {
    assert.equal(round(cost.trusteeFeeValue), 0, "Seller06: rule says 0 below 25 EUR");
    console.log(`Open question Seller06: cart trustee ${cartSummary[name].trustee} on 9.03 EUR, rule gives ${cost.trusteeFeeValue}`);
  } else {
    assert.equal(round(cost.trusteeFeeValue), cartSummary[name].trustee, `${name}: trustee rule`);
  }
}

// 3c. Plan (optimizer output, default quantity 1 per card): every planned seller uses a method it lists;
// when a seller keeps all its cart cards, shipping and trustee equal the cart.
for (const cost of result.sellerCosts) {
  const name = sellers[cost.sellerIndex].sellerName;
  assert.equal(cost.shippingMethod, sellers[cost.sellerIndex].observedShipping.selected.method, `${name}: plan uses a method the seller lists`);
  if (cost.quantity === sellers[cost.sellerIndex].items.reduce((sum, item) => sum + item.quantity, 0)) {
    assert.equal(cost.shippingValue, cartSummary[name].shipping, `${name}: plan shipping`);
    assert.equal(round(cost.trusteeFeeValue), cartSummary[name].trustee, `${name}: plan trustee`);
  }
}

// --- 4. Demand model (roadmap step 5): Swamp (V.1)/(V.2)/(V.3) are three products in ONE seller's cart,
// so they are three demands ("one seller holds several versions" rule), not one merged "Swamp".
const swampGroups = offerGroups.filter((group) => group.cardName.startsWith("Swamp"));
assert.deepEqual(swampGroups.map((group) => group.cardName), ["Swamp (V.1)", "Swamp (V.2)", "Swamp (V.3)"]);
assert.ok(swampGroups.every((group) => group.offers.length === 1 && group.offers[0].quantity === 7));
assert.equal(offerGroups.length, 12);

// 4a. Acceptance: desired quantities = the cart's. All 21 Swamps are planned and the plan equals the cart.
const cartQuantities = Object.fromEntries(offerGroups.map((group) => [group.cardName, group.requiredQuantity]));
__testing.state.desiredQuantityByCard = cartQuantities;
const full = __testing.optimizeCart(sellers, offerGroups);
const plannedSwamps = full.selectedOffers.filter((offer) => offer.cardName.startsWith("Swamp")).reduce((sum, offer) => sum + offer.requiredQuantity, 0);
assert.equal(plannedSwamps, 21, "21 of 21 Swamps are planned");
assert.equal(full.insufficientGroups.length, 0);
assert.equal(full.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0), offerGroups.reduce((sum, group) => sum + group.requiredQuantity, 0));
assert.equal(round(full.selectedTotal), cartTotal, `Plan with the cart's quantities equals the cart total (${full.selectedTotal.toFixed(2)} vs ${cartTotal})`);
console.log(`Real cart 2026-12: cart ${cartTotal.toFixed(2)} €, plan at cart quantities ${full.selectedTotal.toFixed(2)} €, default plan ${result.selectedTotal.toFixed(2)} €`);

// --- 5. The cart row's language and extras reach the offers, so the buyer's own wants list matches its cart.
const parsers = {};
for (const name of ["cartforge-wants-parser", "cartforge-wantslist-parser"]) {
  vm.runInNewContext(await readFile(new URL(`../extension/${name}.js`, import.meta.url), "utf8"), parsers);
}
const wantsPage = await readFile(new URL("fixtures/pages-2026-12/wants-list.html", import.meta.url), "utf8");
const wantsList = JSON.parse(JSON.stringify(parsers.CartforgeWantsListParser.parseWantsList(wantsPage, "https://www.cardmarket.com/en/Magic/Wants/90000001")));
const adapted = adaptSelectedWants({ capture: { data: wantsList }, offerGroups });
assert.deepEqual(adapted.ambiguities, [], "no want needs a manual accept");
assert.equal(adapted.groups.length, 12);
assert.ok(adapted.groups.every((group) => group.offers.reduce((sum, offer) => sum + offer.quantity, 0) >= group.requiredQuantity), "every want is covered by the cart");
console.log("✅ real-cart-2026-12 passed");
