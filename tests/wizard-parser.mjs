import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

await import("../extension/cartforge-wants-parser.js");
await import("../extension/cartforge-wizard-parser.js");
const { parseWizardResults } = globalThis.CartforgeWizardParser;
const html = await readFile(new URL("./fixtures/pages-2026-12/wizard-results.html", import.meta.url), "utf8");
const result = parseWizardResults(html);

assert.equal(result.sellers.length, 10);
assert.deepEqual(result.totals, { articleValue: 276.83, shipping: 59.45, total: 336.28, articles: 30, shipments: 10 });
assert.deepEqual(result.summary, { wantedArticles: 30, articleValue: 276.83, articles: 30, shipping: 59.45, shipments: 10, total: 336.28 });
assert.deepEqual(result.warnings, []);
assert.ok(result.sellers.every((seller) => seller.sellerName?.startsWith("Seller") && seller.country && seller.warnings.length === 0));
assert.ok(result.sellers.every((seller) => seller.articles.every((article) => article.warnings.length === 0 && article.idArticle && article.idProduct && article.unitPrice > 0)));
assert.equal(result.sellers.reduce((sum, seller) => sum + seller.articles.reduce((n, article) => n + article.quantity, 0), 0), 30);
assert.ok(!result.sellers.some((seller) => seller.sellerName === "Buyer"));
assert.equal(result.sellers.find((seller) => seller.sellerName === "Seller06").articles.length, 3);
assert.deepEqual(result.sellers.find((seller) => seller.sellerName === "Seller06").articles.map((article) => [article.cardName, article.quantity, article.foil, article.unitPrice]),
  [["Swamp (V.1)", 7, true, 0.47], ["Swamp (V.2)", 7, true, 0.47], ["Swamp (V.3)", 7, true, 0.35]]);

// A buyer profile elsewhere on the page must never produce a seller.
const withBuyer = html.replace("<main", '<div class="seller-name"><a href="/en/Magic/Users/Buyer">Buyer</a></div><main');
assert.equal(parseWizardResults(withBuyer).sellers.length, 10);
assert.ok(!parseWizardResults(withBuyer).sellers.some((seller) => seller.sellerName === "Buyer"));

const mismatched = parseWizardResults(html.replace("336,28 €", "336,99 €"));
assert.ok(mismatched.warnings.some((warning) => warning.includes("total does not reconcile")));

const wrongWanted = html.replace(/(<span>Wanted Articles<\/span><\/dt><dd[^>]*>)30(<\/dd>)/, (_match, before, after) => `${before}31${after}`);
assert.notEqual(wrongWanted, html, "fixture summary Wanted Articles was changed");
const wantedMismatch = parseWizardResults(wrongWanted);
assert.equal(wantedMismatch.summary.wantedArticles, 31);
assert.equal(wantedMismatch.summary.articles, 30);
assert.ok(wantedMismatch.warnings.some((warning) => warning.includes("Summary Wanted Articles")));

const missing = parseWizardResults(html.replaceAll('name="amount[2226977109]" value="1"', 'name="amount[2226977109]" value="?"'));
assert.equal(missing.sellers[0].articles[0].quantity, null);
assert.ok(missing.sellers[0].articles[0].warnings.some((warning) => warning.includes("quantity")));
assert.ok(missing.warnings.some((warning) => warning.includes("articles do not reconcile")));

const noCards = parseWizardResults("<main><a href='/en/Magic/Users/Buyer'>Buyer</a></main>");
assert.deepEqual(noCards.sellers, []);
assert.ok(noCards.warnings.some((warning) => warning.includes("No detailed seller")));
assert.ok(noCards.warnings.some((warning) => warning.includes("summary")));

console.log("✓ Wizard parser: fixture totals, article details, reconciliation, malformed input, buyer regression");
