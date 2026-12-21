import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { WATCHLIST_KEY, createWatchlistStore } from "../src/watchlist.mjs";
import { UNRESOLVED_LOOKUP_NOTE, assertWatchIdentity, resolveWatchIntent } from "../src/watchlist-ui.mjs";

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
// "Any expansion" intents carry the image's idProduct as lookupProductId. The app
// resolves idMetacard through the stored price guide and never guesses an id.
const priceGuide = JSON.parse(await readFile(new URL("tests/fixtures/price-guide-2026-12.json", root), "utf8"));
const anyExpansionIntent = (cardName, lookupProductId) => ({ cardName, printing: { name: cardName }, finish: "nonfoil", quantity: 1, source: "wants", lookupProductId });
const expectedMetacards = {
  "Ancient Tomb": ["9040", "172"],
  "Cavern of Souls": ["254452", "205360"],
  "Crystalline Entity": ["917783", "471666"],
  "Minamo, School at Water's Edge": ["12112", "7081"],
  "Nykthos, Shrine to Nyx": ["264007", "208617"],
  "Phyrexian Tower": ["10529", "4211"],
  "Talon Gates of Madara": ["772950", "435717"]
};
for (const [cardName, [lookupProductId, metacardId]] of Object.entries(expectedMetacards)) {
  const resolved = resolveWatchIntent(anyExpansionIntent(cardName, lookupProductId), priceGuide);
  assert.equal(resolved.unresolved, false, cardName);
  assert.equal(resolved.intent.printing.metacardId, metacardId, cardName);
  assert.equal(resolved.intent.printing.productId, undefined, cardName);
  assert.equal("lookupProductId" in resolved.intent, false, `${cardName}: lookupProductId is not carried into the form`);
}

// Without a price guide (or without an entry) the intent stays unresolved and saving is refused.
for (const guide of [null, { products: [] }]) {
  const unresolved = resolveWatchIntent(anyExpansionIntent("Ancient Tomb", "9040"), guide);
  assert.equal(unresolved.unresolved, true);
  assert.equal(unresolved.note, UNRESOLVED_LOOKUP_NOTE);
  assert.equal(unresolved.intent.printing.metacardId, undefined);
  assert.equal(unresolved.intent.printing.productId, undefined);
}
const refusedValues = new Map();
const refusedStorage = {
  async get(key) { return refusedValues.has(key) ? { [key]: structuredClone(refusedValues.get(key)) } : {}; },
  async set(data) { for (const [key, value] of Object.entries(data)) refusedValues.set(key, structuredClone(value)); }
};
const refusedStore = createWatchlistStore({ storage: refusedStorage, idFactory: () => "refused" });
const pendingValues = { cardName: "Ancient Tomb", printing: { name: "Ancient Tomb" }, finish: "nonfoil", quantity: 1, targetCents: 9000, targetBasis: "unit", filters: {} };
await assert.rejects(async () => {
  assertWatchIdentity(pendingValues, { lookupPending: true });
  await refusedStore.add({ ...pendingValues, source: "wants" });
}, new RegExp(UNRESOLVED_LOOKUP_NOTE.replace(/\./g, "\\.")));
assert.equal(refusedValues.has(WATCHLIST_KEY), false, "nothing is stored for an unresolved lookup");
// An id the user typed in is not a guess and passes the guard.
assert.doesNotThrow(() => assertWatchIdentity({ ...pendingValues, printing: { productId: "9040" } }, { lookupPending: true }));
// Exact-printing intents pass through unchanged.
const exact = resolveWatchIntent({ cardName: "Trouble in Pairs", printing: { productId: "873433", name: "Trouble in Pairs" } }, null);
assert.deepEqual(exact, { intent: { cardName: "Trouble in Pairs", printing: { productId: "873433", name: "Trouble in Pairs" } }, unresolved: false, note: null });

// Two "Any expansion" wants from the same expansion (image /1/19/...) get different watch keys.
const sameExpansionGuide = { products: [{ idProduct: 9040, idExpansion: 19, idMetacard: 172 }, { idProduct: 9041, idExpansion: 19, idMetacard: 90410 }] };
const keyValues = new Map();
const keyStorage = {
  async get(key) { return keyValues.has(key) ? { [key]: structuredClone(keyValues.get(key)) } : {}; },
  async set(data) { for (const [key, value] of Object.entries(data)) keyValues.set(key, structuredClone(value)); }
};
let nextId = 0;
const keyStore = createWatchlistStore({ storage: keyStorage, idFactory: () => `same-expansion-${++nextId}` });
for (const [cardName, lookupProductId] of [["Ancient Tomb", "9040"], ["Synthetic Card", "9041"]]) {
  const { intent } = resolveWatchIntent(anyExpansionIntent(cardName, lookupProductId), sameExpansionGuide);
  const result = await keyStore.add({ cardName: intent.cardName, printing: intent.printing, finish: intent.finish, quantity: 1, targetCents: 1000, targetBasis: "unit", filters: {}, source: "wants" });
  assert.equal(result.added, true, `${cardName} is a separate watch`);
}
assert.deepEqual(keyValues.get(WATCHLIST_KEY).entries.map((entry) => entry.printing.metacardId), ["172", "90410"]);

console.log("✓ watchlist UI entry points, target semantics, Wants fixture, persistent rule adapter, price-guide metacard lookup and unresolved-save refusal");
