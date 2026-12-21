import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const parserSource = await readFile(new URL("../extension/cartforge-wants-parser.js", import.meta.url), "utf8");
const contentSource = await readFile(new URL("../extension/watchlist-content.js", import.meta.url), "utf8");
const wantsHtml = await readFile(new URL("./fixtures/pages-2026-12/wants-list.html", import.meta.url), "utf8");
const listingHtml = await readFile(new URL("./fixtures/pages-2026-12/products-listing-search.html", import.meta.url), "utf8");
const manifest = JSON.parse(await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"));

const sandbox = { URL };
vm.runInNewContext(parserSource, sandbox);
vm.runInNewContext(contentSource, sandbox);
const { findWatchTargets, isSingleProductPage } = sandbox.KaikataWatchActions;
const parser = sandbox.CartforgeWantsParser;

const wantsRoot = parser.parseHtml(wantsHtml);
const found = findWatchTargets(wantsRoot);
assert.equal(found.targets.length, 12, "Desktop and mobile markup resolve to one target per logical want.");
assert.equal(new Set(found.targets.map((target) => target.idWant)).size, 12);
assert.ok(found.targets.every((target) => target.rows.length === 2), "Each logical target retains its desktop and mobile row.");
assert.equal(found.skipped.length, 0);
const anyExpansion = found.targets.filter((target) => target.href.includes("/Cards/"));
const exactPrinting = found.targets.filter((target) => target.href.includes("/Products/"));
assert.equal(anyExpansion.length, 7);
assert.ok(anyExpansion.every((target) => target.printing.metacardId && !target.printing.productId));
assert.equal(exactPrinting.length, 5);
assert.ok(exactPrinting.every((target) => target.printing.productId && !target.printing.metacardId));

// Add an anonymized row with neither a product ID nor metacard ID to the same
// parser tree. It remains visible in `skipped`, never becomes a watch target.
const noIdTree = parser.parseHtml('<tr><td><input data-id-want="no-card-id"><a href="/en/Magic/Cards/Unknown-Card">Unknown Card</a></td></tr>');
const findAll = (root, predicate, result = []) => {
  if (!root || root.tag === "#text") return result;
  if (predicate(root)) result.push(root);
  for (const child of root.children || []) findAll(child, predicate, result);
  return result;
};
const wantsTable = findAll(wantsRoot, (node) => node.attrs?.id === "WantsListTable")[0];
const tableBody = findAll(wantsTable, (node) => node.tag === "tbody")[0];
const unidentifiedRow = noIdTree.children.find((node) => node.tag === "tr");
tableBody.children.push(unidentifiedRow);
unidentifiedRow.parent = tableBody;
const withSkipped = findWatchTargets(wantsRoot);
assert.equal(withSkipped.targets.length, 12);
assert.equal(withSkipped.skipped.length, 1);
assert.equal(withSkipped.skipped[0].idWant, "no-card-id");
assert.match(withSkipped.skipped[0].reason, /IDs are unavailable/);

const listing = findWatchTargets(parser.parseHtml(listingHtml));
assert.deepEqual({ targets: listing.targets.length, skipped: listing.skipped.length }, { targets: 0, skipped: 0 });
assert.equal(isSingleProductPage("/en/Magic/Products/Singles/Example-Set/Example-Card"), true);
assert.equal(isSingleProductPage("/en/Magic/Products/Singles"), false);
assert.equal(isSingleProductPage("/en/Magic/Products/Singles?search=Island"), false);

const watchScript = manifest.content_scripts.find((entry) => entry.js.includes("watchlist-content.js"));
assert.ok(watchScript);
assert.ok(watchScript.js.indexOf("cartforge-wants-parser.js") < watchScript.js.indexOf("watchlist-content.js"));

console.log("✓ watchlist targets: desktop/mobile de-duplication, metacard IDs, skip reasons, and single-product routing");
