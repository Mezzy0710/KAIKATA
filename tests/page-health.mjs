// Cart page health (backlog S7.1): a changed page is reported, never read partially.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const sandbox = {};
vm.runInNewContext(await readFile(new URL("../extension/cartforge-page-health.js", import.meta.url), "utf8"), { globalThis: sandbox });
const { CHANGED_PREFIX } = sandbox.CartforgePageHealth;
// The script runs in its own realm: compare plain JSON.
const plain = (value) => JSON.parse(JSON.stringify(value));
const checkCartHealth = (counts) => plain(sandbox.CartforgePageHealth.checkCartHealth(counts));
const countCartAnchors = (root) => plain(sandbox.CartforgePageHealth.countCartAnchors(root));

// Healthy: every section has rows, every row sits in a section.
assert.deepEqual(
  checkCartHealth({ sellerSections: 10, articleRows: 12, rowsInSections: 12, sectionsWithRows: 10 }),
  { ok: true, empty: false, counts: { sellerSections: 10, articleRows: 12, rowsInSections: 12, sectionsWithRows: 10 } }
);

// Empty cart / not a cart: nothing of either kind is no evidence of a change.
const empty = checkCartHealth({ sellerSections: 0, articleRows: 0, rowsInSections: 0, sectionsWithRows: 0 });
assert.equal(empty.ok, true);
assert.equal(empty.empty, true);
assert.equal(checkCartHealth(undefined).empty, true);

// Each broken anchor is a change, with a reason that names what is missing.
const broken = {
  "rows but no seller sections": { sellerSections: 0, articleRows: 5, rowsInSections: 0, sectionsWithRows: 0 },
  "sections but no rows": { sellerSections: 4, articleRows: 0, rowsInSections: 0, sectionsWithRows: 0 },
  "a section without rows": { sellerSections: 4, articleRows: 6, rowsInSections: 6, sectionsWithRows: 3 },
  "rows outside any section": { sellerSections: 4, articleRows: 7, rowsInSections: 5, sectionsWithRows: 4 }
};
for (const [name, counts] of Object.entries(broken)) {
  const result = checkCartHealth(counts);
  assert.equal(result.ok, false, name);
  assert.ok(result.message.startsWith(CHANGED_PREFIX), `${name}: ${result.message}`);
  assert.match(result.message, /Nothing was read/);
}
assert.match(checkCartHealth(broken["a section without rows"]).reason, /1 of 4 seller sections/);
assert.match(checkCartHealth(broken["rows outside any section"]).reason, /2 of 7 article rows/);

// countCartAnchors on a document-like tree: duplicates of one row (desktop + mobile copies) count once.
function el(attrs, children = []) {
  return {
    attrs,
    children,
    getAttribute: (name) => attrs[name] ?? null,
    all() { return children.flatMap((child) => [child, ...child.all()]); },
    querySelectorAll(selector) {
      const wantSection = selector === 'section[id^="seller"]';
      return this.all().filter((node) => (wantSection ? node.attrs.tag === "section" && String(node.attrs.id || "").startsWith("seller") : "data-article-id" in node.attrs));
    }
  };
}
const row = (id) => el({ "data-article-id": id });
const section = (id, rows) => el({ tag: "section", id }, rows);
const page = el({}, [
  section("seller1", [row("a"), row("a"), row("b")]),
  section("seller2", [row("c")]),
  el({ id: "summary" }, [row("stray")])
]);
assert.deepEqual(countCartAnchors(page), { sellerSections: 2, articleRows: 4, rowsInSections: 3, sectionsWithRows: 2 });
assert.equal(checkCartHealth(countCartAnchors(page)).ok, false, "a stray row outside the sections is flagged");

// Row details: only what the page says; anything unreadable stays out (= unknown).
const details = (input) => plain(sandbox.CartforgePageHealth.readRowDetails(input));
assert.deepEqual(details({ languageId: "1", extras: [] }), { language: "English", foil: false, signed: false, altered: false });
assert.deepEqual(details({ languageId: "7", extras: ["Foil", "Foil"] }), { language: "Japanese", foil: true, signed: false, altered: false, extras: ["Foil"] });
assert.deepEqual(details({ languageId: "6", extras: ["Foil", "Signiert"] }), { language: "Simplified Chinese", foil: true, extras: ["Foil", "Signiert"] }, "an unknown label leaves the other extras unknown");
assert.deepEqual(details({ languageId: "99", extras: null }), {}, "unlisted language, no extras cell");
assert.deepEqual(details(undefined), {});

console.log("✓ page-health: healthy, empty, four kinds of change, row language and extras");
