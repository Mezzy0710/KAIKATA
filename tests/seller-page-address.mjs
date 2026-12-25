// The filtered address of a seller's page for one planned card (src/seller-page-address.mjs).
import assert from "node:assert/strict";
import { sellerPageAddresses } from "../src/seller-page-address.mjs?v=20261225z7";

const row = (extra = {}) => ({ sellerDisplayName: "Seller02", cardName: "Sol Ring", ...extra });
const query = (extra, index = 0) => Object.fromEntries(new URL(sellerPageAddresses(row(extra))[index]).searchParams);

// The address that was tested live, letter by letter.
assert.equal(sellerPageAddresses(row({ cardName: "sol ring", expansionId: "2901", language: "English", conditionCode: "NM", foil: false }))[0],
  "https://www.cardmarket.com/en/Magic/Users/Seller02/Offers/Singles?name=sol%20ring&idExpansions=2901&idLanguages=1&condition=2&isFoil=N&sortBy=name_asc");

for (const [code, name, id] of [["MT", "Mint", 1], ["NM", "Near Mint", 2], ["EX", "Excellent", 3], ["GD", "Good", 4], ["LP", "Light Played", 5], ["PL", "Played", 6], ["PO", "Poor", 7]]) {
  assert.equal(query({ conditionCode: code }).condition, String(id), code);
  assert.equal(query({ condition: name }).condition, String(id), name);
  assert.equal(query({ conditionCode: "2", condition: name }).condition, String(id), `${name}, with a code that is no condition`);
}
for (const [language, id] of [["English", 1], ["French", 2], ["German", 3], ["Spanish", 4], ["Italian", 5], ["S-Chinese", 6], ["Simplified Chinese", 6], ["Japanese", 7],
  ["Portuguese", 8], ["Russian", 9], ["Korean", 10], ["T-Chinese", 11], ["Traditional Chinese", 11], ["japanese ", 7]]) assert.equal(query({ language }).idLanguages, String(id), language);

// What is not known is left out, never guessed.
assert.deepEqual(query(), { name: "Sol Ring", sortBy: "name_asc" });
assert.deepEqual(query({ language: "Elvish", condition: "Unknown", conditionCode: "", expansionId: "Commander", foil: null, signed: undefined, altered: "no" }), { name: "Sol Ring", sortBy: "name_asc" });
assert.equal(query({ expansionId: 0 }).idExpansions, undefined);
assert.deepEqual([query({ foil: true }).isFoil, query({ signed: true }).isSigned, query({ altered: false }).isAltered], ["Y", "Y", "N"]);

// Without the version, which only Cardmarket's product names carry.
for (const [name, shown] of [["Swamp (V.1)", "Swamp"], ["Swamp (V.12) ", "Swamp"], ["Erase (Not the Urza's Legacy One)", "Erase (Not the Urza's Legacy One)"]]) assert.equal(query({ cardName: name }).name, shown);
for (const name of ["Jace, the Mind Sculptor", "Fire // Ice", "Sword of Dungeons & Dragons", "Lim-Dûl's Vault", "Question? #1 + 2 = 3 100%"]) {
  assert.equal(query({ cardName: name }).name, name, "survives the address");
  assert.doesNotMatch(sellerPageAddresses(row({ cardName: name }))[0].split("name=")[1].split("&")[0], /[ +#?&/]/, "encoded, with %20 for a space");
}
const odd = new URL(sellerPageAddresses(row({ sellerDisplayName: "a/b?c d" }))[0]);
assert.equal(odd.pathname, "/en/Magic/Users/a%2Fb%3Fc%20d/Offers/Singles", "a seller name never changes the path");

// The second address holds the name alone; both are English, the only language KAIKATA reads, and never leave Cardmarket.
const full = row({ cardName: "Swamp (V.2)", expansionId: "12", language: "German", conditionCode: "EX", foil: true });
assert.deepEqual(Object.fromEntries(new URL(sellerPageAddresses(full)[1]).searchParams), { name: "Swamp", sortBy: "name_asc" });
assert.ok(sellerPageAddresses(full, "", "https://www.cardmarket.com/de/Magic/ShoppingCart").every((url) => url.startsWith("https://www.cardmarket.com/en/Magic/Users/")));
assert.ok(sellerPageAddresses(full, "https://evil.example/de/Magic/x").every((url) => url.startsWith("https://www.cardmarket.com/en/Magic/Users/")));
console.log("✓ seller-page-address: conditions, languages, unknown values, versions and special characters");
