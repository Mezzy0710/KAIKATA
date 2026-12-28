// "Before you buy" (src/card-check.mjs): cheaper allowed versions and announced new ones, per plan card.
import assert from "node:assert/strict";
import { applyWantsCapture, currentPlanChoices } from "../src/candidates-flow.mjs?v=20270101a1";
import { checkPlanCards } from "../src/card-check.mjs";
import { editionName } from "../src/edition-names.mjs";
import { host } from "../src/host.mjs?v=20270101a1";
import { groupsNow, LIST, listData, read, SOURCES, suite, withStock } from "./helpers/december.mjs";

const { test, finish } = suite("card-check");
const NOW = Date.parse("2026-12-24T12:00:00Z");
// Editions 1-4 are invented; 1297 = World Championship Decks, 1273 = Commander 2011.
// One card (metacard 7) in five versions: [idProduct, idExpansion, low, trend, low foil, trend foil]
const guideOf = (rows, date = "2026-12-24T02:42:01+0100") => ({
  schemaVersion: 1, savedAt: NOW, priceGuideCreatedAt: date,
  columns: ["idProduct", "idMetacard", "idExpansion", "low", "trend", "low-foil", "trend-foil"],
  rows: rows.map(([id, edition, low, trend, lowFoil = null, trendFoil = null]) => [id, 7, edition, low, trend, lowFoil, trendFoil])
});
const offer = (productId, unitPrice, details = {}) => ({ cardName: "Alpha", productId: String(productId), unitPrice, foil: false, setName: "Set A", quantity: 4, ...details });
const rowOf = (current, others = []) => ({
  demandIndex: 0, cardName: "Alpha", wanted: current.reduce((sum, entry) => sum + (entry.quantity || 1), 0),
  current: current.map(({ quantity = 1, ...entry }) => ({ offer: entry, quantity })), others: others.map((entry) => ({ offer: entry, unitDifference: 0 }))
});
const bought = (productId, unitPrice, copies = 1, details = {}) => ({ ...offer(productId, unitPrice, details), quantity: copies });
const anyVersion = { productPath: "any", foil: "no", languageAny: true, minCondition: "EX" };
const check = (rows, options = {}) => checkPlanCards({ rows, groups: [{ selectedWant: anyVersion }], now: NOW, ...options }).cards[0];
const ids = (card) => card.cheaper.versions.map((version) => version.idProduct);

await test("a cheaper version that the list allows, with the usual price and the difference for all copies", () => {
  const { cheaper } = check([rowOf([bought(100, 6, 2)])], { guide: guideOf([[100, 1, 5, 6], [101, 2, 2, 3], [102, 3, 1, 4]]) });
  assert.equal(cheaper.state, "found");
  assert.deepEqual(cheaper.versions.map(({ idProduct, usualPrice, saving }) => [idProduct, usualPrice, saving]), [[101, 3, 6], [102, 4, 4]]);
  assert.match(cheaper.versions[0].url, /idProduct=101$/);
});

await test("the usual price is the trend, or the lowest offer when even that is dearer", () => {
  const guide = guideOf([[100, 1, 5, 6], [101, 2, 5.5, 2], [102, 3, 0.1, 3]]);
  assert.deepEqual(ids(check([rowOf([bought(100, 6)])], { guide })), [102], "101 has a trend of 2, but nobody sells it below 5.50");
});

await test("a version nobody offers, or without a price, is not a cheaper version", () => {
  assert.equal(check([rowOf([bought(100, 6)])], { guide: guideOf([[100, 1, 5, 6], [101, 2, null, 2], [102, 3, 1, 0]]) }).cheaper.state, "none");
});

await test("a dear mint copy does not make other versions look cheap", () => {
  const guide = guideOf([[100, 1, 5, 6], [101, 2, 5, 5.8]]);
  assert.equal(check([rowOf([bought(100, 12)])], { guide }).cheaper.state, "none", "12 paid, but this version usually costs 6");
  assert.equal(check([rowOf([bought(100, 3)])], { guide: guideOf([[100, 1, 5, 6], [101, 2, 2, 2.5]]) }).cheaper.state, "none", "a bargain at 3 is compared with 3, not with 6");
});

await test("small differences stay silent: at least 1 € and 10 %", () => {
  const guide = guideOf([[100, 1, 5, 6], [101, 2, 4, 5.1]]);
  assert.equal(check([rowOf([bought(100, 6)])], { guide }).cheaper.state, "none", "0.90 €");
  assert.deepEqual(ids(check([rowOf([bought(100, 6, 2)])], { guide })), [101], "1.80 € for two copies");
  assert.equal(check([rowOf([bought(100, 60)])], { guide: guideOf([[100, 1, 50, 60], [101, 2, 50, 55]]) }).cheaper.state, "none", "5 € of 60 €");
});

await test("the list decides which versions count", () => {
  const guide = guideOf([[100, 1, 5, 6], [101, 2, 2, 3, 1, 1.5]]);
  const reasonFor = (group, options = {}) => { const { state, reason, versions } = check([rowOf([bought(100, 6)])], { guide, groups: [group], ...options }).cheaper; assert.equal(state, "not-checked"); assert.deepEqual(versions, []); return reason; };
  assert.equal(reasonFor({ selectedWant: { ...anyVersion, productPath: "product", idProduct: "100" } }), "one-version-on-list");
  assert.equal(reasonFor({ selectedWant: { ...anyVersion, productPath: null } }), "list-unclear");
  assert.equal(reasonFor({ wizardSelection: true, printingRule: { productIds: ["100"], foil: false } }), "no-list");
  assert.equal(reasonFor({ printingRule: { productIds: ["100"] } }), "one-version-in-cart");
  assert.equal(reasonFor({ selectedWant: anyVersion }, { narrowed: () => true }), "chosen-by-hand");
  assert.deepEqual(ids(check([rowOf([bought(100, 6)])], { guide, groups: [{ printingRule: null }] })), [101], "a cart without a list: any version");
});

await test("a list that asks for exactly one version: other versions only from 5 €, and never as a replacement", () => {
  const cheaper = (price, copies = 1, want = {}) => check([rowOf([bought(100, 9, copies)])], {
    guide: guideOf([[100, 1, 8, 9], [101, 2, 1, price, 0.5, 1], [102, 1297, 1, 1]]), groups: [{ selectedWant: { ...anyVersion, productPath: "product", idProduct: "100", ...want } }]
  }).cheaper;
  assert.deepEqual([cheaper(4).state, cheaper(4).reason, cheaper(4).versions.map((version) => [version.idProduct, version.foil, version.saving])], ["outside-list", "one-version-on-list", [[101, false, 5]]]);
  assert.deepEqual([cheaper(4.01).state, cheaper(4.01).reason, cheaper(4.01).versions], ["not-checked", "one-version-on-list", []], "4.99 €");
  assert.equal(cheaper(7, 3).state, "outside-list", "6 € for three copies");
  assert.deepEqual(cheaper(4, 1, { foil: "any" }).versions.map((version) => version.foil), [true, false], "the list's other rules still hold");
});

await test("foil only where the list or the plan wants it", () => {
  const guide = guideOf([[100, 1, 5, 6, 8, 9], [101, 2, 2, 3, 1, 1.5]]);
  const versions = (foil, copy = bought(100, 6)) => check([rowOf([copy])], { guide, groups: [{ selectedWant: { ...anyVersion, foil } }] }).cheaper.versions.map((version) => [version.idProduct, version.foil]);
  assert.deepEqual(versions("no"), [[101, false]]);
  assert.deepEqual(versions("any"), [[101, true], [101, false]]);
  assert.deepEqual(versions("yes", bought(100, 9, 1, { foil: true })), [[101, true]]);
  const cart = (foil) => check([rowOf([bought(100, 9, 1, { foil })])], { guide, groups: [{}] }).cheaper;
  assert.deepEqual(cart(true).versions.map((version) => version.foil), [true], "a foil in the cart is compared with foils");
  assert.equal(cart(null).reason, "finish-unknown");
});

await test("collector versions and oversized cards are never a cheaper version", () => {
  assert.equal(editionName(1297), "World Championship Decks 1998");
  const guide = guideOf([[100, 1, 50, 60], [101, 1297, 20, 25], [247134, 1273, 5, 6]]);
  assert.equal(check([rowOf([bought(100, 60)])], { guide }).cheaper.state, "none");
});

await test("an offer the plan already compared with shipping is not suggested again", () => {
  const guide = guideOf([[100, 1, 5, 6], [101, 2, 2, 3]]);
  assert.equal(check([rowOf([bought(100, 6)], [offer(101, 2.9)])], { guide }).cheaper.state, "none");
  assert.deepEqual(ids(check([rowOf([bought(100, 6)], [offer(101, 5)])], { guide })), [101], "the loaded copy was dear, the version is not");
});

await test("copies from two sellers and two versions count together", () => {
  const guide = guideOf([[100, 1, 5, 6], [101, 2, 4, 5], [102, 3, 1, 2]]);
  const { versions } = check([rowOf([bought(100, 6, 2), bought(101, 5, 1)])], { guide }).cheaper;
  assert.deepEqual(versions.map(({ idProduct, saving }) => [idProduct, saving]), [[102, 11]]);
});

await test("without prices or product number it says so instead of 'nothing cheaper'", () => {
  assert.equal(check([rowOf([bought(100, 6)])]).cheaper.reason, "no-prices");
  const guide = guideOf([[100, 1, 5, 6], [101, 2, 2, 3]]);
  assert.equal(check([rowOf([bought(100, 6, 1, { productId: "" })])], { guide }).cheaper.reason, "version-unknown");
  assert.equal(check([rowOf([bought(999, 6)])], { guide }).cheaper.reason, "version-unknown");
  const old = checkPlanCards({ rows: [], guide: guideOf([[100, 1, 5, 6]], "2026-12-20T02:42:01+0100"), now: NOW });
  assert.deepEqual([old.prices.loaded, old.prices.stale, old.news.loaded], [true, true, false]);
});

const printing = (changes = {}) => ({ name: "Alpha", setName: "New Set", releasedAt: "2027-02-05", finishes: ["nonfoil", "foil"], language: "en", firstPrinting: false, ...changes });
const newsOf = (...printings) => ({ schemaVersion: 1, savedAt: NOW, printings });
const upcomingFor = (news, { copy = bought(100, 6), want = anyVersion, now = NOW } = {}) => check([rowOf([copy])], { upcoming: news, groups: [{ selectedWant: want }], now }).upcoming;

await test("a new version is coming: set, date and whether the list would take it", () => {
  const news = newsOf(printing({ setName: "Later Set", releasedAt: "2027-04-09" }), printing(), printing());
  assert.deepEqual(upcomingFor(news), { state: "coming", reason: null, printings: [
    { setName: "New Set", releasedAt: "2027-02-05", allowed: true }, { setName: "Later Set", releasedAt: "2027-04-09", allowed: true }] });
  const allowed = (entry, want) => upcomingFor(newsOf(printing(entry)), { want: { ...anyVersion, ...want } }).printings[0].allowed;
  assert.equal(allowed({}, { productPath: "product", idProduct: "100" }), false, "still shown: the old version may become cheaper");
  assert.equal(allowed({ finishes: ["foil"] }, {}), false);
  assert.equal(allowed({ finishes: ["nonfoil"] }, { foil: "yes" }), false);
  assert.equal(allowed({ language: "ja" }, { languageAny: false, languages: ["English"] }), false);
  assert.equal(allowed({}, { languageAny: false, languages: ["English"] }), true);
});

await test("cheap cards get no note about a new version; released ones neither", () => {
  assert.equal(upcomingFor(newsOf(printing()), { copy: bought(100, 1.99) }).state, "none");
  assert.equal(upcomingFor(newsOf(printing()), { now: Date.parse("2027-02-05T08:00:00Z") }).state, "none", "release day");
  assert.equal(upcomingFor(newsOf(printing({ name: "Alphabet" }))).state, "none");
  assert.deepEqual(upcomingFor(null), { state: "not-checked", reason: "no-news", printings: [] });
});

await test("the release day fact: only a new card from €5, not a foil", () => {
  const fact = (price, more = {}, details) => upcomingFor(newsOf(printing({ firstPrinting: true, ...more })), { copy: bought(100, price, 1, details) }).releaseDay;
  assert.match(fact(5), /new cards of €5 or more/);
  assert.equal(fact(4.99), "");
  assert.equal(fact(9, {}, { foil: true }), "");
  assert.equal(upcomingFor(newsOf(printing({ idProduct: 100 })), { copy: bought(100, 9) }).releaseDay, "", "a new version of an older card");
});

await test("the planned copy itself is not out yet", () => {
  const state = (news, details) => upcomingFor(news, { copy: bought(100, 1, 1, details) }).state;
  assert.equal(state(newsOf(printing({ firstPrinting: true })), { setName: "Whatever" }), "not-released", "the card never existed before");
  assert.equal(state(newsOf(printing({ setName: "Nauctis: The Sunken Realm Commander" })), { setName: "Commander: Nauctis: The Sunken Realm" }), "not-released");
  assert.equal(state(newsOf(printing({ idProduct: 100 })), {}), "not-released");
  assert.equal(state(newsOf(printing({ idProduct: 555, setName: "Set A" })), {}), "none", "another version in a set of the same name");
});

// ---- The December order, with the price guide of the day it was saved ----
host.surface = "panel";
const fixture = JSON.parse(await read("fixtures/price-guide-2026-12.json"));
const guide = { schemaVersion: 1, savedAt: NOW, priceGuideCreatedAt: fixture.source.priceGuideCreatedAt, products: fixture.products };
for (const [name, source] of SOURCES) {
  const run = () => { withStock([]); return checkPlanCards({ rows: currentPlanChoices().cards(), groups: groupsNow(), guide, now: Date.parse("2026-12-18T12:00:00Z") }); };
  await test(`December ${name}: checked against the wants list, nothing cheaper is missed or invented`, () => {
    source();
    const before = run();
    if (name === "cart") {
      const scales = before.cards.find((card) => card.cardName === "Hardened Scales").cheaper;
      assert.equal(scales.state, "found", "without a list the Secret Lair copy could be a cheaper one");
      assert.ok(scales.versions.every((version) => version.setName));
    } else assert.ok(before.cards.every((card) => card.cheaper.reason === "no-list"));
    applyWantsCapture({ data: { ...listData, id: LIST } });
    const { cards } = run();
    assert.equal(cards.length, 12);
    const states = Object.groupBy(cards, (card) => card.cheaper.reason || card.cheaper.state);
    assert.deepEqual(states["one-version-on-list"].map((card) => card.cardName).sort(), ["Hardened Scales", "Swamp (V.1)", "Swamp (V.2)", "Swamp (V.3)", "Trouble in Pairs"]);
    const outside = cards.filter((card) => card.cheaper.state === "outside-list");
    assert.deepEqual(outside.map((card) => card.cardName), ["Hardened Scales"], "a Secret Lair copy, chosen on the list");
    assert.ok(outside[0].cheaper.versions[0].saving > 10);
    assert.equal(states.none.length, 7, "World Championship copies of Ancient Tomb at half the price are no answer");
  });
}

finish("versions, list rules, finishes, usual price, new versions, December order");
