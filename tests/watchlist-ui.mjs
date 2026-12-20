import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { WATCHLIST_KEY, createWatchlistStore } from "../src/watchlist.mjs";

const root = new URL("../", import.meta.url);
const html = await readFile(new URL("index.html", root), "utf8");
const contentScript = await readFile(new URL("extension/watchlist-content.js", root), "utf8");
const manifest = JSON.parse(await readFile(new URL("extension/manifest.json", root), "utf8"));
const wantsFixture = await readFile(new URL("tests/fixtures/pages-2026-12/wants-list.html", root), "utf8");

assert.match(html, /id="watchlistView"/);
assert.match(html, /name="targetBasis" value="unit"/);
assert.match(html, /name="targetBasis" value="delivered"/);
assert.match(html, /name="productId"[^>]+required/);
assert.match(html, /id="watchlistEmpty"/);
assert.match(html, /aria-label="Saved watch rules"/);
assert.match(contentScript, /Wants/);
assert.match(contentScript, /Watch with KAIKATA/);
assert.match(contentScript, /product-images\.s3\.cardmarket\.com/);
assert.ok(manifest.content_scripts.some((entry) => entry.js.includes("watchlist-content.js")));
assert.match(wantsFixture, /class="accordion-item"/);
assert.match(wantsFixture, /\/Products\/Singles\//);

const values = new Map();
const storage = {
  async get(key) { return values.has(key) ? { [key]: structuredClone(values.get(key)) } : {}; },
  async set(data) { for (const [key, value] of Object.entries(data)) values.set(key, structuredClone(value)); }
};
const store = createWatchlistStore({ storage, idFactory: () => "fixture-watch", now: () => Date.parse("2026-12-20T12:00:00Z") });
const saved = await store.add({ cardName: "Trouble in Pairs", printing: { productId: "873433", expansion: "Teenage Mutant Ninja Turtles" }, finish: "foil", quantity: 2, targetCents: 1250, targetBasis: "delivered", filters: { condition: "EX" }, source: "wants" });
assert.equal(saved.added, true);
assert.equal(values.get(WATCHLIST_KEY).entries[0].targetBasis, "delivered");
assert.equal((await createWatchlistStore({ storage }).load()).length, 1, "watch rules survive a fresh app instance");
console.log("✓ watchlist UI entry points, target semantics, Wants fixture and persistent rule adapter");
