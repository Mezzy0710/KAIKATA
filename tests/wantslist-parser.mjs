import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

await import("../extension/cartforge-wants-parser.js");
await import("../extension/cartforge-wantslist-parser.js");
const { parseWantsList } = globalThis.CartforgeWantsListParser;
const html = await readFile(new URL("./fixtures/pages-2026-12/wants-list.html", import.meta.url), "utf8");
const result = parseWantsList(html, "https://www.cardmarket.com/en/Magic/Wants/90000001");

assert.equal(result.id, "90000001");
assert.equal(result.name, "0-Wants");
assert.equal(result.wantCount, 12);
assert.equal(result.cardCount, 30);
assert.equal(result.wants.length, 12);
assert.equal(result.wants.reduce((sum, want) => sum + want.quantity, 0), 30);
assert.equal(result.lists.length, 13);
assert.equal(new Set(result.lists.map((list) => list.id)).size, 13);
assert.deepEqual(result.lists[0], { id: "90000001", name: "0-Wants", wantCount: 12, cardCount: 30 });
assert.deepEqual(result.lists[1], { id: "90000002", name: "List 02", wantCount: null, cardCount: null });
assert.deepEqual(result.warnings, []);
assert.ok(result.wants.every((want) => want.warnings.length === 0));
assert.equal(result.wants.filter((want) => want.productPath === "product").length, 5);
assert.equal(result.wants.filter((want) => want.productPath === "any").length, 7);
assert.ok(result.wants.every((want) => want.idWant && want.idProduct > 0 && want.idExpansion > 0));
assert.ok(result.wants.every((want) => want.minCondition && want.conditionName && want.emailAlarm === false));
assert.ok(result.wants.every((want) => ["any", "yes", "no"].includes(want.foil) && want.signed === "any" && want.altered === "any"));
assert.ok(result.wants.every((want) => want.buyPrice === null));
assert.ok(result.wants.every((want) => want.languageAny || want.languages.length > 0));
assert.deepEqual(result.wants.filter((want) => want.cardName.startsWith("Swamp")).map((want) => [want.quantity, want.idProduct, want.foil, want.minCondition]),
  [[7, 907348, "yes", "NM"], [7, 907349, "yes", "NM"], [7, 907350, "yes", "NM"]]);
assert.ok(!result.lists.some((list) => list.name === "Buyer"));

// Duplicate Move/Copy menus and mobile accordion must not double count.
assert.equal(parseWantsList(html).wants.length, 12);
assert.equal(parseWantsList(html).lists.length, 13);

const missing = parseWantsList(html
  .replace('data-amount="1"', 'data-amount="?"')
  .replace('name="move"', 'name="other"')
  .replace('name="copy"', 'name="other"'));
assert.equal(missing.wants[0].quantity, null);
assert.ok(missing.wants[0].warnings.some((warning) => warning.includes("quantity")));
assert.ok(missing.warnings.some((warning) => warning.includes("Card count mismatch")));
assert.ok(missing.warnings.some((warning) => warning.includes("dropdowns missing")));

// Restrictions not exercised by the saved page: several languages, No, Yes, and a ceiling.
const variants = parseWantsList(`<main><h1>Test list</h1><section id="WantsListTable">
  <h2>1 Wants - 2 Cards</h2><table><tbody><tr>
  <td class="amount" data-amount="2">2</td>
  <td class="name"><a href="/en/Magic/Products/Singles/Test-Set/Test-Card">Test Card</a></td>
  <td class="preview"><span data-bs-title='&lt;img src="https://product-images.s3.cardmarket.com/1/99/123/123.jpg"&gt;'></span></td>
  <td class="expansion"><span data-bs-original-title="Test Set"></span></td>
  <td class="languages"><span aria-label="English"></span><span aria-label="German"></span></td>
  <td class="condition"><a class="article-condition" data-bs-original-title="Excellent"><span class="badge">EX</span></a></td>
  <td class="ternary-header"><span name="no"></span></td>
  <td class="ternary-header"><span name="yes"></span></td>
  <td class="ternary-header">Any</td>
  <td class="buyPrice" data-text="12,34">12,34 €</td>
  <td class="mailAlert">Y</td>
  <td><input name="idWant" value="want-1"></td>
  </tr></tbody></table></section><select name="move"><option value="2">Second</option></select></main>`,
  "https://www.cardmarket.com/en/Magic/Wants/1");
assert.deepEqual(variants.warnings, []);
assert.deepEqual(variants.wants[0].warnings, []);
assert.deepEqual([variants.wants[0].quantity, variants.wants[0].idProduct, variants.wants[0].expansion, variants.wants[0].languages,
  variants.wants[0].foil, variants.wants[0].signed, variants.wants[0].altered, variants.wants[0].buyPrice, variants.wants[0].emailAlarm],
  [2, 123, "Test Set", ["English", "German"], "no", "yes", "any", 12.34, true]);

const broken = parseWantsList("<main><h1>Broken</h1></main>");
assert.equal(broken.id, null);
assert.deepEqual(broken.wants, []);
assert.ok(broken.warnings.some((warning) => warning.includes("wants table")));
assert.ok(broken.warnings.some((warning) => warning.includes("ID")));

console.log("✓ wants-list parser: fixture fields, list discovery, malformed input, buyer regression");
