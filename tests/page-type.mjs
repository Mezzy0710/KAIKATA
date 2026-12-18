// Page-type detection for the side panel (backlog S1.1) on the URL shapes in the 2026-12 fixtures.
import assert from "node:assert/strict";
import { detectPageType, isCardmarketUrl } from "../src/page-type.mjs";

const cases = [
  ["https://www.cardmarket.com/en/Magic/ShoppingCart", "cart"],
  ["https://www.cardmarket.com/de/Magic/ShoppingCart?foo=1#x", "cart"],
  ["https://www.cardmarket.com/en/Magic/ShoppingCart/Checkout/Address", "other"],
  ["https://www.cardmarket.com/en/Magic/Wants", "wants-list"],
  ["https://www.cardmarket.com/en/Magic/Wants/90000001", "wants-list"],
  ["https://www.cardmarket.com/en/Magic/Wants/90000001/AddCards", "wants-list"],
  ["https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard", "wizard"],
  ["https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard?idWantsList=90000001", "wizard"],
  ["https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard/Results", "wizard"],
  ["https://www.cardmarket.com/en/Magic/Users/Seller01/Offers/Singles", "seller-offers"],
  ["https://www.cardmarket.com/en/Magic/Users/Seller01/Offers/Singles?idWantslist=90000001&page=2", "seller-offers"],
  ["https://www.cardmarket.com/en/Magic/Users/Seller01", "other"],
  ["https://www.cardmarket.com/en/Magic/Products/Singles/Alpha/Swamp", "other"],
  ["https://www.cardmarket.com/en", "other"],
  ["https://www.cardmarket.com/", "other"],
  ["https://example.com/en/Magic/ShoppingCart", "other"],
  ["https://cardmarket.com.evil.test/en/Magic/ShoppingCart", "other"],
  ["http://www.cardmarket.com/en/Magic/ShoppingCart", "other"],
  ["not a url", "other"],
  ["", "other"],
  [undefined, "other"]
];
for (const [url, expected] of cases) {
  assert.equal(detectPageType(url).type, expected, `${url} → ${expected}`);
}

const cart = detectPageType("https://www.cardmarket.com/de/Magic/ShoppingCart");
assert.deepEqual([cart.label, cart.language, cart.game], ["Cart", "de", "Magic"]);
assert.equal(detectPageType("https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard").label, "Shopping Wizard");
assert.equal(isCardmarketUrl("https://sub.cardmarket.com/en"), true);
assert.equal(isCardmarketUrl("https://notcardmarket.com/en"), false);

console.log(`✓ page-type: ${cases.length} URLs`);
