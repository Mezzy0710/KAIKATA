import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readsFrom } from "../src/page-type.mjs";

const manifestPath = new URL("../extension/manifest.json", import.meta.url);
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
assert.ok(
  manifest.host_permissions?.includes("https://downloads.s3.cardmarket.com/*"),
  "Manifest permits the public Cardmarket price-guide and product-list downloads."
);

assert.ok(manifest.permissions.includes("unlimitedStorage"), "Chrome never clears the price history or today's prices to win space.");

assert.equal(manifest.content_security_policy.extension_pages, "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
  "Chrome's default rules plus WebAssembly for the solver, nothing else: no eval and no remote code.");

const cartScript = manifest.content_scripts.find((entry) =>
  Array.isArray(entry.js) && entry.js.includes("content-script.js")
);
assert.ok(cartScript, "Manifest should register content-script.js for Cardmarket.");
const watchScript = manifest.content_scripts.find((entry) => Array.isArray(entry.js) && entry.js.includes("watchlist-content.js"));
assert.ok(watchScript, "Manifest should register Watchlist actions for Cardmarket.");
assert.ok(watchScript.matches.some((pattern) => pattern.includes("/Wants/")), "Watchlist can start from personal Wants pages.");
assert.ok(watchScript.matches.some((pattern) => pattern.includes("/Products/")), "Watchlist can start from product pages.");
const syncScript = manifest.content_scripts.find((entry) => Array.isArray(entry.js) && entry.js.includes("stock-sync-content.js"));
assert.ok(syncScript, "A Cardmarket content script owns multi-seller stock requests.");
assert.ok(syncScript.matches.every((pattern) => /\/\*\/Magic(\/\*|\?\*)?$/.test(pattern)), "Stock sync is injected only on Magic's pages, its start page included.");
assert.ok(syncScript.exclude_matches.some((pattern) => pattern.includes("Checkout")), "Stock sync is excluded from checkout pages.");
const matchesChromePattern = (pattern, url) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(url);
const syncMatches = (url) => syncScript.matches.some((pattern) => matchesChromePattern(pattern, url))
  && !syncScript.exclude_matches.some((pattern) => matchesChromePattern(pattern, url));
assert.equal(syncMatches("https://www.cardmarket.com/en/Magic/ShoppingCart"), true, "stock sync script matches the cart page where the flow starts.");
assert.equal(syncMatches("https://www.cardmarket.com/en/Magic/ShoppingCart/Checkout/"), false, "stock sync script does not match cart checkout pages.");
// The panel tells the two reasons for a silent tab apart: a page the script never runs on, and a tab that needs a reload.
for (const [path, runs] of [["en/Magic", true], ["en/Magic?a=1", true], ["en/Magic/", true], ["en/Magic/Cards/Sol-Ring", true], ["en/Magic/ShoppingCart", true], ["en/Magic/ShoppingCart/Checkout/Address", false],
  ["en/Magic/Checkout", false], ["en/Pokemon", false], ["en/Pokemon/Cards/Mew", false], ["en/MagicFest", false], ["en", false], ["", false]]) {
  const url = `https://www.cardmarket.com/${path}`;
  assert.deepEqual([syncMatches(url), readsFrom(url)], [runs, runs], url);
}
assert.ok(syncScript.js.indexOf("cartforge-wants-parser.js") < syncScript.js.indexOf("stock-sync-content.js"), "The parser loads before the sync message handler.");
assert.equal(manifest.content_scripts.flatMap((entry) => entry.js).filter((file) => file === "cartforge-wants-parser.js").length, 1, "Parser is registered once per matching page.");

const matches = cartScript.matches || [];
assert.ok(
  matches.some((pattern) => pattern.includes("*/*/ShoppingCart")),
  "Manifest must match nested cart URLs like /en/Magic/ShoppingCart (Chrome match patterns use one * per path segment)."
);

console.log(JSON.stringify({ extensionManifestCartMatches: matches.length }, null, 2));
