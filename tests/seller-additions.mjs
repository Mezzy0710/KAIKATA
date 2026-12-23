import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { onlyExpectedAdditions } from "../src/cart-change.mjs?v=20261223d";

const source = await readFile(new URL("../extension/cartforge-additions.js", import.meta.url), "utf8");
const sandbox = { globalThis: {} };
vm.runInNewContext(source, sandbox);
const { confirmed, mergeProgress } = sandbox.globalThis.CartforgeAdditions;
const dir = new URL("./fixtures/seller-additions-2026-12/", import.meta.url);
const beforeHtml = await readFile(new URL("before.html", dir), "utf8");
const afterHtml = await readFile(new URL("after.html", dir), "utf8");
for (const html of [beforeHtml, afterHtml]) {
  assert.ok(!/name="__cmtkn"|\/Users\/(?!Seller\d{2})|[0-9a-f]{48,}/i.test(html), "fixture has no account link or token");
}
const articleId = "2191184442";
function readCapture(html) {
  const row = html.match(new RegExp(`<div id="stockRow${articleId}"[\\s\\S]*?<form method="POST"`))?.[0];
  assert.ok(row, "capture has the targeted Cardmarket stock row");
  const badge = html.match(/class="badge text-bg-success main-nav-badge">(\d+)/);
  const value = html.match(/id="cart"[\s\S]*?([\d,]+) €/);
  return { cartCount: Number(badge?.[1] || 0), cartValue: Number(value?.[1].replace(",", ".")),
    stock: { [articleId]: Number(row.match(/class="item-count small text-end">(\d+)/)?.[1]) } };
}
const before = readCapture(beforeHtml);
const after = readCapture(afterHtml);
assert.equal(before.stock[articleId], 6);
assert.equal(after.stock[articleId], 5);
assert.equal(after.cartValue - before.cartValue, 11.55, "cart total includes more than the €8.95 article price");
assert.deepEqual(JSON.parse(JSON.stringify(confirmed(before, after, [{ articleId, quantity: 1 }]))), [{ articleId, quantity: 1 }]);
assert.equal(confirmed(before, { ...after, cartCount: 0 }, [{ articleId, quantity: 1 }]).length, 0, "stock alone is not confirmation");
assert.equal(confirmed(before, { ...after, stock: before.stock }, [{ articleId, quantity: 1 }]).length, 0, "cart indicator alone is not confirmation");
assert.equal(confirmed(before, { ...after, stock: {} }, [{ articleId, quantity: 1 }]).length, 0, "disappearing row is not zero stock");
assert.equal(confirmed(before, { ...after, stock: { [articleId]: NaN } }, [{ articleId, quantity: 1 }]).length, 0, "unreadable stock is not confirmation");
assert.equal(confirmed(before, after, [{ articleId: "999", quantity: 1 }]).length, 0, "other article stock is not confirmation");
assert.equal(confirmed(before, { ...after, cartValue: 0 }, [{ articleId, quantity: 1 }]).length, 0);
const twoLess = { cartCount: 2, cartValue: 20, stock: { [articleId]: 4 } };
assert.equal(confirmed(before, twoLess, [{ articleId, quantity: 3 }])[0].quantity, 2, "partial multi-copy addition");
assert.equal(confirmed(before, twoLess, [{ articleId, quantity: 1 }]).length, 0, "stock drop beyond requested is ambiguous");
assert.deepEqual(JSON.parse(JSON.stringify(confirmed(before, after, [{ articleId, quantity: 1 }, { articleId: "999", quantity: 1 }]))),
  [{ articleId, quantity: 1 }], "batch add can succeed for only one selected row");
const planRows = [{ articleId, addQuantity: 3 }];
let progress = mergeProgress(null, "session", [{ articleId, quantity: 2 }], planRows);
assert.equal(progress.quantities[articleId], 2);
progress = mergeProgress(progress, "session", [{ articleId, quantity: 2 }], planRows);
assert.equal(progress.quantities[articleId], 3, "progress caps at plan quantity");
assert.equal(mergeProgress(progress, "another", [], planRows).quantities[articleId], undefined, "new plan resets progress");

const item = (id, quantity, cardName = "Card") => ({ articleId: id, quantity, cardName, price: 8.95, condition: "NM" });
const oldCart = { sellers: [{ sellerName: "Seller01", items: [item("old", 2)] }] };
const expected = { sellers: [{ sellerName: "Seller01", items: [item("old", 2), item(articleId, 1)] }] };
const addRows = [{ sellerName: "Seller01", articleId, quantity: 3, unitPrice: 8.95 }];
assert.equal(onlyExpectedAdditions(oldCart, expected, addRows, { quantities: { [articleId]: 1 } }), true);
assert.equal(onlyExpectedAdditions(oldCart, expected, addRows, { quantities: {} }), false);
assert.equal(onlyExpectedAdditions(oldCart, { sellers: [{ sellerName: "Seller01", items: [item("old", 1), item(articleId, 1)] }] }, addRows, { quantities: { [articleId]: 1 } }), false, "unrelated removal invalidates");
assert.equal(onlyExpectedAdditions(oldCart, { sellers: [{ sellerName: "Seller01", items: [item("old", 2), item(articleId, 1), item("other", 1)] }] }, addRows, { quantities: { [articleId]: 1 } }), false, "unrelated addition invalidates");
assert.equal(onlyExpectedAdditions(oldCart, { sellers: [{ sellerName: "Seller01", items: [item("old", 2), item(articleId, 2)] }] }, addRows, { quantities: { [articleId]: 1 } }), false, "unconfirmed extra copy invalidates");
assert.equal(onlyExpectedAdditions(oldCart, expected, [{ ...addRows[0], unitPrice: 8.96 }], { quantities: { [articleId]: 1 } }), false, "planned price must match");
const existingPlanned = { sellers: [{ sellerName: "Seller01", items: [item("old", 2), item(articleId, 1)] }] };
const increasedPlanned = { sellers: [{ sellerName: "Seller01", items: [item("old", 2), item(articleId, 2)] }] };
assert.equal(onlyExpectedAdditions(existingPlanned, increasedPlanned, addRows, { quantities: { [articleId]: 1 } }), true, "planned existing row can increase");
assert.equal(onlyExpectedAdditions(existingPlanned, increasedPlanned, [{ ...addRows[0], unitPrice: 8.96 }], { quantities: { [articleId]: 1 } }), false, "existing row increase must match plan price");
assert.equal(onlyExpectedAdditions(oldCart, { sellers: [{ sellerName: "Seller01", items: [item("old", 2), { ...item(articleId, 1), price: 8.96 }] }] }, addRows, { quantities: { [articleId]: 1 } }), false, "added price must match");
assert.equal(onlyExpectedAdditions(oldCart, { sellers: [{ sellerName: "Seller01", items: [item("old", 2), { ...item(articleId, 1), price: null }] }] }, addRows, { quantities: { [articleId]: 1 } }), false, "missing price is not zero");
assert.equal(onlyExpectedAdditions(oldCart, expected, [{ ...addRows[0], quantity: 0 }], { quantities: { [articleId]: 1 } }), false, "plan quantity must be positive");
assert.equal(onlyExpectedAdditions(oldCart, expected, addRows, { quantities: { [articleId]: 1.5 } }), false, "observed copies must be integral");
assert.equal(onlyExpectedAdditions(oldCart, { sellers: [{ sellerName: "Seller01", items: [item("old", 2), item(articleId, 2)] }] }, addRows, { quantities: { [articleId]: 2 } }), true, "two of three planned copies may be added");
assert.equal(onlyExpectedAdditions(oldCart, expected, [...addRows, { sellerName: "Seller02", articleId: "unused", quantity: 1, unitPrice: 4 }], { quantities: { [articleId]: 1 } }), true, "unvisited seller needs no progress yet");
console.log("✓ seller-additions: both captures, correlated DOM evidence, partial quantities, cart reconciliation");
