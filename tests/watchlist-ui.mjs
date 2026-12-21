import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { WATCHLIST_KEY, createWatchlistStore } from "../src/watchlist.mjs";
import { UNRESOLVED_LOOKUP_NOTE, assertWatchIdentity, resolveWatchIntent, setLanguageSelect } from "../src/watchlist-ui.mjs";
import { matchWatchOffers } from "../src/watchlist-offers.mjs";

const root = new URL("../", import.meta.url);
const html = await readFile(new URL("index.html", root), "utf8");
const contentScript = await readFile(new URL("extension/watchlist-content.js", root), "utf8");
const wantsParserScript = await readFile(new URL("extension/cartforge-wants-parser.js", root), "utf8");
const manifest = JSON.parse(await readFile(new URL("extension/manifest.json", root), "utf8"));
const wantsFixture = await readFile(new URL("tests/fixtures/pages-2026-12/wants-list.html", root), "utf8");
const productFixture = await readFile(new URL("tests/fixtures/watchlist-2.7.2/product-page.html", root), "utf8");

assert.match(html, /id="watchlistView"/);
assert.match(html, /name="targetBasis" value="unit"/);
assert.match(html, /name="targetBasis" value="delivered"/);
assert.match(html, /name="productId"[^>]+required/);
assert.match(html, /<select id="watchLanguage" name="language">/);
assert.match(html, /<option>Japanese<\/option>/);
const languageOptions = [...html.match(/<select id="watchLanguage" name="language">([\s\S]*?)<\/select>/)[1].matchAll(/<option(?: value="([^"]*)")?>([^<]*)<\/option>/g)].map(([, value, label]) => value ?? label);
assert.deepEqual(languageOptions, ["", "English", "French", "German", "Spanish", "Italian", "Simplified Chinese", "Japanese", "Portuguese", "Russian", "Korean", "Traditional Chinese"]);
assert.match(html, /id="watchlistEmpty"/);
assert.match(html, /aria-label="Saved watch rules"/);
assert.match(contentScript, /Wants/);
assert.match(contentScript, /Watch with KAIKATA/);
assert.match(contentScript, /product-images/);
const contentContext = { URL, console, setTimeout, clearTimeout };
contentContext.globalThis = contentContext;
vm.runInNewContext(contentScript, contentContext);
assert.equal(contentContext.KaikataWatchActions.productIdFromEvidence({ imageUrls: ["https://product-images.s3.cardmarket.com/1/19/9040/9040.jpg"] }), "9040", "the exact idProduct in a standard Cardmarket image path can identify a printing");
assert.equal(contentContext.KaikataWatchActions.productIdFromEvidence({ imageUrls: ["https://product-images.s3.cardmarket.com/1/19/9040/a.jpg", "https://product-images.s3.cardmarket.com/1/19/9040/b.jpg"] }), "9040", "all images in the main image block may agree on one printing");
assert.equal(contentContext.KaikataWatchActions.productIdFromEvidence({ imageUrls: ["https://product-images.s3.cardmarket.com/1/19/9040/a.jpg", "https://product-images.s3.cardmarket.com/1/19/9041/b.jpg"] }), "", "conflicting main image printing IDs are unavailable");
assert.equal(contentContext.KaikataWatchActions.productIdFromEvidence({ imageUrls: ["https://example.test/cards/ancient-tomb"] }), "", "a card slug is never treated as an ID");
assert.equal(contentContext.KaikataWatchActions.productIdFromEvidence({ directProductId: "bad", imageUrls: [] }), "", "malformed page identity stays unresolved");
assert.equal(contentContext.KaikataWatchActions.isSingleProductPage("/en/Magic/Products/Singles/Alpha/Black-Lotus"), true);
assert.ok(manifest.content_scripts.some((entry) => entry.js.includes("watchlist-content.js")));
assert.match(wantsFixture, /class="accordion-item"/);
assert.match(wantsFixture, /\/Products\/Singles\//);

const wantsContext = {};
vm.runInNewContext(wantsParserScript, wantsContext);
const productTree = wantsContext.CartforgeWantsParser.parseHtml(productFixture);
const findTree = (node, predicate) => [ ...(predicate(node) ? [node] : []), ...(node.children || []).flatMap((child) => findTree(child, predicate)) ];
const treeHeading = findTree(productTree, (node) => node.tag === "h1")[0];
const domByTree = new Map();
function makeDom(treeNode, parentElement = null) {
  const dom = { tagName: treeNode.tag.toUpperCase(), attrs: treeNode.attrs, parentElement, children: [],
    getAttribute(name) { return this.attrs[name] ?? null; },
    querySelectorAll(selector) {
      const nodes = this.children.flatMap((child) => [child, ...child.querySelectorAll(selector)]);
      return nodes.filter((child) => selector.includes("img") && child.tagName === "IMG"
        || selector.includes("data-bs-title") && ("data-bs-title" in child.attrs || "data-bs-original-title" in child.attrs));
    },
    querySelector(selector) {
      if (selector === "#mainContent > #image") {
        const content = this.children.find((child) => child.attrs.id === "mainContent");
        return content?.children.find((child) => child.attrs.id === "image") || null;
      }
      return null;
    },
    closest(selector) {
      for (let node = this; node; node = node.parentElement) if (selector === "main" && node.tagName === "MAIN") return node;
      return null;
    }
  };
  domByTree.set(treeNode, dom);
  for (const child of treeNode.children || []) dom.children.push(makeDom(child, dom));
  return dom;
}
const productDom = makeDom(productTree);
const productHeading = domByTree.get(treeHeading);
const mainImageBlock = contentContext.KaikataWatchActions.productImageBlockFor(productHeading);
assert.equal(mainImageBlock?.attrs.id, "image", "only Cardmarket's hero image block beside the product title is selected");
const heroUrls = mainImageBlock.querySelectorAll("img, [data-bs-title], [data-bs-original-title]").flatMap((image) =>
  [image.getAttribute("src"), image.getAttribute("data-src"), image.getAttribute("data-original"), image.getAttribute("srcset"),
    image.getAttribute("data-bs-title"), image.getAttribute("data-bs-original-title")].filter(Boolean));
assert.equal(contentContext.KaikataWatchActions.productIdFromEvidence({ imageUrls: heroUrls }), "744736", "main image fixture resolves its agreed idProduct");
assert.match(productFixture, /product-images\.s3\.cardmarket\.com\/1\/5490\/734675\//, "other visible printing IDs remain in the anonymized page");
const noHeroHeading = { closest: () => ({ querySelector: () => null }) };
assert.equal(contentContext.KaikataWatchActions.productImageBlockFor(noHeroHeading), null, "IDs shown only in other printing blocks are unavailable");

const values = new Map();
const storage = {
  async get(key) { return values.has(key) ? { [key]: structuredClone(values.get(key)) } : {}; },
  async set(data) { for (const [key, value] of Object.entries(data)) values.set(key, structuredClone(value)); }
};
let fixtureWatchId = 0;
const store = createWatchlistStore({ storage, idFactory: () => `fixture-watch-${++fixtureWatchId}`, now: () => Date.parse("2026-12-20T12:00:00Z") });
const saved = await store.add({ cardName: "Trouble in Pairs", printing: { productId: "873433", expansion: "Teenage Mutant Ninja Turtles" }, finish: "foil", quantity: 2, targetCents: 1250, targetBasis: "delivered", filters: { condition: "EX" }, source: "wants" });
assert.equal(saved.added, true);
assert.equal(values.get(WATCHLIST_KEY).entries[0].targetBasis, "delivered");
assert.equal((await createWatchlistStore({ storage }).load()).length, 1, "watch rules survive a fresh app instance");
const chineseRule = await store.add({ cardName: "Ancient Tomb", printing: { productId: "9040" }, finish: "nonfoil", quantity: 1,
  targetCents: 9000, targetBasis: "unit", filters: { language: "Simplified Chinese" } });
const chineseMatch = matchWatchOffers(chineseRule.entry, { capturedAt: "2026-12-20T12:00:00Z", offers: [{ productId: "9040", cardName: "Ancient Tomb",
  foil: false, language: "Simplified Chinese", price: 80, available: 1, sellerName: "Seller01", idArticle: "article-1" }] }, Date.parse("2026-12-20T12:30:00Z"));
assert.equal(chineseMatch.status, "match", "Simplified Chinese filter matches the parser's exact language value");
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

const fakeDoc = { createElement: () => ({}) };
const fakeSelect = { options: [{ value: "", textContent: "Any language" }, { value: "English", textContent: "English" }], value: "",
  append(option) { this.options.push(option); } };
setLanguageSelect(fakeSelect, "Esperanto", fakeDoc);
assert.equal(fakeSelect.options.at(-1).textContent, "Esperanto (saved)");
assert.equal(fakeSelect.value, "Esperanto", "saved free-text languages remain selectable");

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
