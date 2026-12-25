// Which wants list a Wizard result was made from: a list fits when every article is accepted by
// one of its rows and no row gets more copies than it wants. December fixtures + small lists.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261225m7";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261225m7";
import { listFits, recognizeWantsList } from "../src/wizard-list-match.mjs?v=20261225m7";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf8");
const sandbox = vm.createContext({ URL });
for (const name of ["wants-parser", "wantslist-parser", "wizard-parser"]) vm.runInContext(read(`../extension/cartforge-${name}.js`), sandbox);
const plain = (value) => JSON.parse(JSON.stringify(value));
const wizardData = plain(sandbox.CartforgeWizardParser.parseWizardResults(read("fixtures/pages-2026-12/wizard-results.html")));
const wantsApi = Object.entries(sandbox).find(([key]) => /wantslist/i.test(key))[1];
const listData = plain(Object.values(wantsApi).find((value) => typeof value === "function")(read("fixtures/pages-2026-12/wants-list.html"), "https://www.cardmarket.com/en/Magic/Wants/90000001"));
const parsed = parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload({ data: wizardData })), JSON.parse(read("../shipping_data.json"))).parsed;

const NOW = Date.parse("2026-12-23T12:00:00Z");
const entry = (id, data, hours = 1) => ({ id, name: `List ${id}`, capture: data && { capturedAt: new Date(NOW - hours * 3600000).toISOString(), data } });
const recognize = (lists, sellers = parsed.sellers) => recognizeWantsList({ sellers, lists, now: NOW });

assert.deepEqual(recognize([entry("1", listData), entry("2", null)]), { kind: "one", ids: ["1"] }, "the December list fits its Wizard result");
assert.deepEqual(recognize([entry("1", listData), entry("2", listData)]), { kind: "several", ids: ["1", "2"] }, "two fitting lists are a question, never a guess");
const without = { ...listData, wants: listData.wants.slice(1) };
assert.deepEqual(recognize([entry("2", without)]), { kind: "none", ids: [] });
assert.deepEqual(recognize([]), { kind: "none", ids: [] });
assert.deepEqual(recognize([entry("1", listData, 25)]), { kind: "old", ids: ["1"] }, "read more than 24 h ago: never silently");
assert.deepEqual(recognize([entry("1", listData, 25), entry("2", listData)]), { kind: "several", ids: ["1", "2"] });
assert.deepEqual(recognize([entry("1", listData)], []), { kind: "none", ids: [] }, "an empty result fits nothing");
const fewer = { ...listData, wants: listData.wants.map((want) => (want.quantity === 7 ? { ...want, quantity: 6 } : want)) };
assert.equal(listFits(parsed.sellers, fewer), false, "too many copies for a row");
assert.equal(listFits(parsed.sellers, { ...listData, wants: [...listData.wants, { ...listData.wants[0], cardName: "Another Card", row: 99 }] }), true, "a list may want more than the Wizard found");

// Two rows of one card: the copies are spread so that both rows can take theirs.
const want = (extra) => ({ cardName: "Sol Ring", quantity: 1, productPath: "any", languageAny: true, languages: [], minCondition: "EX", foil: "any", signed: "any", altered: "any", ...extra });
const seller = (...items) => [{ sellerName: "Seller01", items: items.map((item) => ({ cardName: "Sol Ring", condition: "Near Mint", language: "English", quantity: 1, price: 1, ...item })) }];
const rows = { wants: [want(), want({ minCondition: "NM" })] };
assert.equal(listFits(seller({}, { condition: "Excellent" }), rows), true, "the Near Mint copy leaves the loose row to the Excellent one");
assert.equal(listFits(seller({ quantity: 2 }), rows), true);
assert.equal(listFits(seller({ condition: "Excellent" }, { condition: "Excellent" }), rows), false);
assert.equal(listFits(seller({ language: "" }), { wants: [want({ languageAny: false, languages: ["English"] })] }), false, "an unknown detail is not a match");
console.log("✓ wizard-list-match: one, several, none, old, too many copies");
