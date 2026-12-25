import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { WATCHLIST_KEY, createWatchlistStore } from "../src/watchlist.mjs";
import { cardFor, watchFromForm, watchPrefill, WATCH_FORM_DEFAULTS } from "../src/panel-watchlist.mjs?v=20261225m8";
import { matchWatchOffers } from "../src/watchlist-offers.mjs";

const root = new URL("../", import.meta.url);
const html = await readFile(new URL("index.html", root), "utf8");
const contentScript = await readFile(new URL("extension/watchlist-content.js", root), "utf8");
const wantsParserScript = await readFile(new URL("extension/cartforge-wants-parser.js", root), "utf8");
const manifest = JSON.parse(await readFile(new URL("extension/manifest.json", root), "utf8"));
const wantsFixture = await readFile(new URL("tests/fixtures/pages-2026-12/wants-list.html", root), "utf8");
const singlesFixture = await readFile(new URL("tests/fixtures/watchlist-2.7.2/singles-page.html", root), "utf8");

assert.match(html, /id="watchlistView"/);
assert.match(contentScript, /Wants/);
assert.match(contentScript, /Watch with KAIKATA/);
const contentContext = { URL, console, setTimeout, clearTimeout };
contentContext.globalThis = contentContext;
vm.runInNewContext(contentScript, contentContext);
const { productIdFromFields } = contentContext.KaikataWatchActions;
assert.equal(productIdFromFields(["9040"]), "9040", "one idProduct field identifies the printing");
assert.equal(productIdFromFields(["9040", "9040"]), "9040", "agreeing fields identify the printing");
assert.equal(productIdFromFields(["9040", "9041"]), "", "conflicting idProduct fields are unavailable");
assert.equal(productIdFromFields([]), "", "a page without idProduct fields is unavailable");
assert.equal(productIdFromFields(["bad"]), "", "malformed page identity stays unresolved");
assert.equal(productIdFromFields(["9040", ""]), "", "an empty field makes the identity unavailable");
assert.equal(contentContext.KaikataWatchActions.isSingleProductPage("/en/Magic/Products/Singles/Alpha/Black-Lotus"), true);
assert.ok(manifest.content_scripts.some((entry) => entry.js.includes("watchlist-content.js")));
assert.match(wantsFixture, /class="accordion-item"/);
assert.match(wantsFixture, /\/Products\/Singles\//);

const wantsContext = {};
vm.runInNewContext(wantsParserScript, wantsContext);
// Real Singles page (Cavern of Souls (V.1), anonymized): the image slideshow beside the title
// also shows the previous and next products, so identity comes only from idProduct fields.
const singlesTree = wantsContext.CartforgeWantsParser.parseHtml(singlesFixture);
const findTree = (node, predicate) => [ ...(predicate(node) ? [node] : []), ...(node.children || []).flatMap((child) => findTree(child, predicate)) ];
const singlesSource = singlesFixture.match(/kaikata-source-url" content="([^"]+)"/)[1];
assert.equal(contentContext.KaikataWatchActions.isSingleProductPage(new URL(singlesSource).pathname), true, "the fixture is a single-printing product page");
assert.equal(contentContext.KaikataWatchActions.isSingleProductPage("/en/Magic/Cards/Cavern-of-Souls"), false, "an all-printings card page is not an exact-printing page");
const idFields = findTree(singlesTree, (node) => node.tag === "input" && node.attrs?.name === "idProduct").map((node) => node.attrs.value);
assert.ok(idFields.length >= 2, "the Singles page carries idProduct in its offer forms");
assert.equal(productIdFromFields(idFields), "740912", "the Singles page resolves its own idProduct");
const slideshowAlts = findTree(singlesTree, (node) => node.tag === "img" && /\bis-front\b/.test(node.attrs?.class || "")).map((node) => node.attrs.alt);
assert.ok(slideshowAlts.includes("Roaming Throne") && slideshowAlts.includes("Echoing Deeps"), "the slideshow shows neighbouring products, which must not identify the page");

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
  const prefill = watchPrefill(anyExpansionIntent(cardName, lookupProductId));
  assert.equal(prefill.productId, "", `${cardName}: the lookup printing is not the watched printing`);
  assert.equal(cardFor(priceGuide, prefill), metacardId, cardName);
}

// Without a price guide (or without an entry) no id is guessed and the form cannot be saved.
for (const guide of [null, { products: [] }]) {
  assert.equal(cardFor(guide, watchPrefill(anyExpansionIntent("Ancient Tomb", "9040"))), "");
}
const formFor = (intent, guide = null) => {
  const prefill = watchPrefill(intent);
  return { ...WATCH_FORM_DEFAULTS, ...prefill, metacardId: cardFor(guide, prefill), printing: prefill.productId ? "one" : "any", price: "90" };
};
assert.throws(() => watchFromForm(formFor(anyExpansionIntent("Ancient Tomb", "9040"))), /Choose a card/);
// One printing from a product page is saved without the daily prices.
const exact = watchFromForm(formFor({ cardName: "Trouble in Pairs", printing: { productId: "873433", expansion: "Commander" }, finish: "foil", source: "product" }));
assert.deepEqual(exact.printing, { productId: "873433", expansion: "Commander" });
assert.equal(exact.finish, "foil");
assert.equal(exact.source, "product");
for (const broken of [null, {}, { cardName: "No ids", printing: {} }]) assert.equal(watchPrefill(broken), null);

// On the wants list every button stands in one vertical line, however long the card name is: at the right end of
// the Card cell, vertically centered, or in a narrow window on its own line under the name.
{
  const { placeInCell } = contentContext.KaikataWatchActions;
  const styleOf = () => Object.defineProperties({}, {
    setProperty: { value(name, value, priority) { this[name] = `${value} ${priority}`; } }, removeProperty: { value(name) { delete this[name]; } }
  });
  const cellOf = () => ({ cell: { style: styleOf() }, button: { style: styleOf() } });
  const { cell, button } = cellOf();
  placeInCell(cell, button, true);
  assert.deepEqual([cell.style.position, button.style.position, button.style.top, button.style.transform], ["relative", "absolute", "50%", "translateY(-50%)"]);
  const px = (value) => Number.parseInt(value, 10);
  assert.ok(px(cell.style["padding-right"]) >= px(button.style.width) + px(button.style.right) + 8, "a name never runs into the button");
  assert.match(cell.style["padding-right"], /important/, "Cardmarket's padding class would win otherwise");
  assert.ok(px(cell.style.minWidth) - px(cell.style["padding-right"]) >= 160, "and keeps room of its own");
  placeInCell(cell, button, false);
  const fresh = cellOf();
  placeInCell(fresh.cell, fresh.button, false);
  assert.deepEqual([cell.style, button.style], [fresh.cell.style, fresh.button.style], "a window made narrower leaves nothing behind");
  assert.deepEqual([button.style.display, button.style.position, cell.style["padding-right"]], ["block", "", undefined]);
}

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
  const result = await keyStore.add(watchFromForm(formFor(anyExpansionIntent(cardName, lookupProductId), sameExpansionGuide)));
  assert.equal(result.added, true, `${cardName} is a separate watch`);
}
assert.deepEqual(keyValues.get(WATCHLIST_KEY).entries.map((entry) => entry.printing.metacardId), ["172", "90410"]);

console.log("✓ watch buttons on Cardmarket, target semantics, Wants fixture, persistent rule adapter, price-guide metacard lookup and unresolved-save refusal");
