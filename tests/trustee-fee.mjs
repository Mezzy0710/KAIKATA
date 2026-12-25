// The trustee fee: a Wizard result has it inside its shipping price, a cart shows it apart, and the shipping
// method decides whether it is 1 % or 0.5 %. Figures: the December fixtures and the live test of 25 Dec 2026.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261225z2";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261225z2";
import { buildShippingIndex } from "../src/parser.mjs?v=20261225z2";
import { cartTotalNow, estimateSellerCost, splitWizardCharge } from "../src/seller-cost.mjs?v=20261225z2";
import { buildSellerShippingRecords, parseObservedShipping } from "../src/shipping-calibration.mjs?v=20261225z2";
import { calculateShippingCost, calculateTrusteeFee } from "../src/shipping.mjs?v=20261225z2";

const file = (path) => readFile(new URL(path, import.meta.url), "utf8");
const table = buildShippingIndex(JSON.parse(await file("../shipping_data.json")));
const sandbox = vm.createContext({ URL });
for (const name of ["cartforge-wants-parser", "cartforge-wizard-parser"]) vm.runInContext(await file(`../extension/${name}.js`), sandbox);
const round = (value) => Math.round(value * 100) / 100;

// ── the Wizard's "Shipping Cost" is the cart's shipping plus its trustee fee, for every seller ──
{
  const wizard = JSON.parse(JSON.stringify(sandbox.CartforgeWizardParser.parseWizardResults(await file("fixtures/pages-2026-12/wizard-results.html"))));
  const cart = [...(await file("fixtures/pages-2026-12/cart.html")).matchAll(/data-item-value="([\d.]+)" data-ship-cost="([\d.]+)" data-service-cost="([\d.]+)"/g)].map((match) => match.slice(1).map(Number));
  assert.ok(cart.filter(([, , fee]) => fee > 0).length >= 4);
  let others = 0;
  for (const [value, shipping, fee] of cart) {
    const seller = wizard.sellers.find((entry) => entry.articleValue === value);
    if (!seller) { others += 1; continue; } // one shop was changed on the way to the cart
    assert.equal(seller.shipping, round(shipping + fee), `${value} €`);
    if (value < 25) continue; // below 25 € a fee can't be told from the price
    const split = splitWizardCharge(seller.shipping, value, table, seller.country);
    assert.deepEqual([split.shipping, round(seller.shipping - split.shipping)], [shipping, fee], `${value} €: taken apart as in the cart`);
  }
  assert.equal(others, 1);
}

// ── the rate ──
const rate = (country, value, cards = 1) => {
  const shipping = calculateShippingCost({ shippingRecords: table, country, cardCount: cards, orderValue: value });
  return [shipping.cost, calculateTrusteeFee({ articleValue: value, shippingMethod: shipping.method, tracked: shipping.tracked, isRegistered: shipping.isRegistered }).fee];
};
assert.deepEqual(rate("Italy", 71.85, 3), [12.35, 0.72], "Posteminibox Exprès, read from the cart: 1 %");
assert.deepEqual(rate("Spain", 41), [16.04, 0.41], "Paq Light Internacional: 16.45 € in the Wizard");
assert.deepEqual(rate("Germany", 104.99), [7.19, 0.53], "DHL Paket: 0.5 %");
assert.deepEqual(rate("Germany", 42), [3.95, 0.42], "Einschreiben: 1 %");
{
  // The same method, read from the seller's dropdown as "Tracked Parcel".
  const dropdown = (country, tracked) => {
    const seller = { sellerName: "S", sellerCountry: country, articleValue: 13, items: [{}], observedShipping: parseObservedShipping(`Select shipping method\nPriority Letter (2,60 €) max. Weight: 50g\nNo tracking\nLetter (2,60 €)\nTracked Parcel (${tracked} €)`) };
    const records = buildSellerShippingRecords({ shippingRecords: table, sellers: [seller], cartCardCountBySeller: new Map([[0, 1]]) }).recordsBySellerIndex.get(0);
    return calculateShippingCost({ shippingRecords: records, country, cardCount: 1, orderValue: 41 }).isRegistered;
  };
  assert.equal(dropdown("Spain", "16,04"), true);
  assert.equal(dropdown("Spain", "8,55"), false, "an own method of the seller: the rate is not known, 0.5 % as before");
  assert.equal(dropdown("Germany", "7,19"), false);
}

// ── a Wizard parcel ──
const wizardSeller = (country, shipping, ...prices) => {
  const articleValue = round(prices.reduce((sum, price) => sum + price, 0));
  const payload = wizardCaptureToCartPayload({ data: { sellers: [{ sellerName: "Shop", country, articleValue, shipping, total: round(articleValue + shipping),
    articles: prices.map((unitPrice, index) => ({ idArticle: `${index + 1}`, idProduct: `${index + 1}`, cardName: `Card ${index + 1}`, condition: "NM", language: "English", quantity: 1, unitPrice, foil: false })) }] } });
  return parseExtractedCartPayload(JSON.stringify(payload)).parsed.sellers[0];
};
const offers = (seller, keep = seller.items.length) => seller.items.slice(0, keep).map((item, itemIndex) => ({ ...item, sellerIndex: 0, itemIndex, unitPrice: item.price, requiredQuantity: 1 }));
const added = (unitPrice) => ({ cardName: "New", itemIndex: "cand:9", articleId: "9", quantity: 1, requiredQuantity: 1, unitPrice, source: "candidate" });
const cost = (seller, chosen) => { const { shippingValue, trusteeFeeValue, totalCost, trusteeSource } = estimateSellerCost(seller, 0, chosen, table); return [shippingValue, trusteeFeeValue, totalCost, trusteeSource]; };

const poland = wizardSeller("Poland", 5.53, 44.44);
assert.deepEqual(cost(poland, offers(poland)), [5.53, 0, 5.53, "in_shipping"], "unchanged: the Wizard's price, nothing on top (3.2.1 added 0.23 €)");
assert.equal(cartTotalNow([poland, wizardSeller("Spain", 16.45, 41)]), 107.42);
{
  // An Italian shop in the live test: 18.95 € with a 1.40 € letter, then two more cards make it a tracked parcel at 1 %.
  const italy = wizardSeller("Italy", 1.4, 18.95);
  assert.deepEqual(cost(italy, [...offers(italy), added(52.9)]), [12.35, 0.72, 13.07, "estimated_rule"]);
}
{
  const spain = wizardSeller("Spain", 16.65, 41, 20); // 16.04 € + 1 % of 61 €
  assert.deepEqual(cost(spain, offers(spain, 1)), [16.04, 0.41, 16.45, "estimated_rule"], "one card less: the fee of what is left, at the same rate");
  assert.deepEqual(cost(spain, [offers(spain)[1]]).slice(0, 2), [16.04, 0], "below 25 € there is no fee");
  const dearer = offers(spain).map((offer) => ({ ...offer, cartUnitPrice: offer.unitPrice, unitPrice: offer.unitPrice + 5 }));
  assert.deepEqual(cost(spain, dearer).slice(0, 2), [16.04, 0.71], "the same cards at new prices");
}
{
  // Another Wizard result showed a parcel of this seller: exactly the same one costs what it says.
  const shop = { sellerName: "Shop", sellerCountry: "Spain", items: [], wizardShipments: [{ shipping: 16.45, capturedAt: "2026-12-25T18:00:00Z", articles: [{ articleId: "9", quantity: 1, price: 41 }] }] };
  assert.deepEqual(cost(shop, [added(41)]), [16.45, 0, 16.45, "in_shipping"]);
  shop.wizardShipments[0].articles.push({ articleId: "8", quantity: 1, price: 20 });
  shop.wizardShipments[0].shipping = 16.65;
  assert.deepEqual(cost(shop, [added(41)]), [16.04, 0.41, 16.45, "estimated_rule"]);
}
console.log("✓ trustee-fee: inside the Wizard's shipping price, 1 % or 0.5 % by method, never twice");
