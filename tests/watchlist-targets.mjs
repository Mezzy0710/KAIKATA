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
// The image path is /1/<idExpansion>/<idProduct>/: "Any expansion" rows must never
// carry the expansion id as a metacard id. They hand the image's idProduct to the app.
assert.ok(anyExpansion.every((target) => !target.printing.metacardId && !target.printing.productId));
assert.deepEqual(
  Object.fromEntries(anyExpansion.map((target) => [target.cardName, target.lookupProductId])),
  {
    "Ancient Tomb": "9040",
    "Cavern of Souls": "254452",
    "Crystalline Entity": "917783",
    "Minamo, School at Water's Edge": "12112",
    "Nykthos, Shrine to Nyx": "264007",
    "Phyrexian Tower": "10529",
    "Talon Gates of Madara": "772950"
  }
);
assert.ok(anyExpansion.every((target) => !("lookupProductId" in target.printing)), "lookupProductId stays outside printing.");
assert.equal(exactPrinting.length, 5);
assert.ok(exactPrinting.every((target) => target.printing.productId && !target.printing.metacardId && !target.lookupProductId));
assert.deepEqual(
  JSON.parse(JSON.stringify(exactPrinting.map((target) => target.printing))),
  [
    { productId: "877388", expansion: "Secret Lair Drop Series: Totally TubuLair Superdrop", name: "Hardened Scales" },
    { productId: "907348", expansion: "Reality Fracture: Extras Version 1", name: "Swamp (V.1)" },
    { productId: "907349", expansion: "Reality Fracture: Extras Version 2", name: "Swamp (V.2)" },
    { productId: "907350", expansion: "Reality Fracture: Extras Version 3", name: "Swamp (V.3)" },
    { productId: "873433", expansion: "Teenage Mutant Ninja Turtles: Source Material Cards", name: "Trouble in Pairs" }
  ],
  "Exact-printing targets are unchanged."
);

// A row with an explicit data-metacard-id uses it directly and needs no lookup.
const imageTitle = (expansion, product) => `<img src=&quot;https://product-images.s3.cardmarket.com/1/${expansion}/${product}/${product}.jpg&quot;>`;
const metacardRow = parser.parseHtml(`<table id="WantsListTable"><tbody><tr data-metacard-id="172"><td><input data-id-want="direct-metacard"><a href="/en/Magic/Cards/Ancient-Tomb">Ancient Tomb</a><span data-bs-title="${imageTitle(19, 9040)}"></span></td></tr></tbody></table>`);
const direct = findWatchTargets(metacardRow);
assert.equal(direct.targets.length, 1);
assert.equal(direct.targets[0].printing.metacardId, "172");
assert.equal(direct.targets[0].lookupProductId, undefined);

// Two "Any expansion" wants whose images share an expansion keep distinct lookups.
const sameExpansion = findWatchTargets(parser.parseHtml(`<table id="WantsListTable"><tbody>
  <tr><td><input data-id-want="same-a"><a href="/en/Magic/Cards/Ancient-Tomb">Ancient Tomb</a><span data-bs-title="${imageTitle(19, 9040)}"></span></td></tr>
  <tr><td><input data-id-want="same-b"><a href="/en/Magic/Cards/Synthetic-Card">Synthetic Card</a><span data-bs-title="${imageTitle(19, 9041)}"></span></td></tr>
</tbody></table>`));
assert.deepEqual([...sameExpansion.targets.map((target) => target.lookupProductId)], ["9040", "9041"]);
assert.ok(sameExpansion.targets.every((target) => !target.printing.metacardId));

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

console.log("✓ watchlist targets: desktop/mobile de-duplication, lookup product IDs (no expansion IDs), data-metacard-id, skip reasons, and single-product routing");
