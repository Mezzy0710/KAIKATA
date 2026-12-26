// "Check in Germany" (src/watch-check.mjs): what a price hit costs delivered, which pages prove it, and when a
// hit is not worth it. Prices are invented; shipping is the real table to Germany.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { suite } from "./helpers/december.mjs";
import { cavernPage, readPages } from "./helpers/card-pages.mjs";
import { buildShippingIndex } from "../src/parser.mjs?v=20261226b1";
import { deliveryCost } from "../src/card-offers.mjs?v=20261226b1";
import { nextPage, watchCheck, WATCH_PAGES_KEY } from "../src/watch-check.mjs?v=20261226b1";
import { priceHit } from "../src/price-hit.mjs";

const { test, finish } = suite("watch-check");
const NOW = Date.parse("2026-12-25T20:00:00Z"), at = (minutes) => new Date(NOW + minutes * 60000).toISOString();
const records = buildShippingIndex(JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8")));
const entry = { id: "w1", cardName: "Cavern of Souls", printing: { metacardId: "500" }, finish: "nonfoil", quantity: 1, targetCents: 4000, targetBasis: "unit", filters: { condition: "EX", language: "English" }, paused: false };
let article = 0;
const offer = (sellerCountry, price, changes = {}) => ({ idArticle: String(++article), productId: "1", sellerName: `Seller${article}`, sellerCountry, sellerSales: 500, price, available: 1, foil: false, extras: [], ...changes });
const world = nextPage(entry, { readings: [], records, now: NOW }), home = "Germany";
const reading = (key, offers, changes = {}) => ({ key, capturedAt: at(-10), countries: [], filterApplied: true, shown: offers.length, more: false, lastPrice: Math.max(0, ...offers.map((one) => one.price)), offers, ...changes });
const checkOf = (readings, changes = {}) => watchCheck({ ...entry, ...changes }, { readings, records, home, now: NOW });
const inGermany = (value) => deliveryCost({ country: "Germany", copies: 1, value, records });

await test("the first page is the card's, with the wanted condition and language, from every country", () => {
  assert.equal(world.url, "https://www.cardmarket.com/en/Magic/Cards/Cavern-of-Souls?language=1&minCondition=3");
  assert.deepEqual([world.countries, world.store], [[], "watch"]);
  const foil = nextPage({ ...entry, finish: "foil", printing: { productId: "77" } }, { readings: [], records, now: NOW });
  assert.equal(foil.url, "https://www.cardmarket.com/en/Magic/Products?idProduct=77&language=1&minCondition=3&isFoil=Y");
  assert.notEqual(foil.key, nextPage({ ...entry, printing: { productId: "77" } }, { readings: [], records, now: NOW }).key);
  assert.equal(checkOf([]), null, "nothing is said before a page was read");
});

await test("a watch saved from a product page holds the set in its name: the page is still recognized as the card's", async () => {
  const saved = { ...entry, cardName: "Cavern of Souls (V.1) The Lost Caverns of Ixalan: Extras - Singles", printing: { productId: "1" } };
  const guide = { names: { 500: "Cavern of Souls" }, products: [{ idProduct: 1, idMetacard: 500 }] };
  assert.equal(nextPage(saved, { readings: [], records, guide, now: NOW }).cardName, "Cavern of Souls");
  assert.equal(nextPage(saved, { readings: [], records, now: NOW }).cardName, saved.cardName, "no guess without the price guide");
});

await test("The case that started this: cheap in Spain, dear to send; the German copy is cheaper delivered, but over the price", () => {
  const check = checkOf([reading(world.key, [offer("Spain", 38), offer("Germany", 42)])]);
  assert.equal(check.verdict, "dear");
  assert.deepEqual([check.offer.country, check.offer.price, check.offer.total], ["Germany", 42, Math.round((42 + inGermany(42)) * 100) / 100]);
  assert.deepEqual([check.cheapest.country, check.cheapest.price], ["Spain", 38]);
  assert.ok(check.cheapest.total > check.offer.total);
  assert.equal(check.limit, Math.round((40 + inGermany(40)) * 100) / 100, "a German copy at the price of the watch, delivered");
});

await test("a copy at the price that costs no more delivered than a German one keeps the hit", () => {
  const german = checkOf([reading(world.key, [offer("Spain", 30), offer("Germany", 39.5)])]);
  assert.deepEqual([german.verdict, german.offer.country], ["worth", "Germany"]);
  const spanish = checkOf([reading(world.key, [offer("Spain", 5), offer("Germany", 39.9)])]);
  assert.deepEqual([spanish.verdict, spanish.offer.country, spanish.home.country], ["worth", "Spain", "Germany"], "far below the price even dear shipping pays off");
  // Exactly at the price counts, a cent above does not, however cheap its delivery.
  assert.equal(checkOf([reading(world.key, [offer("Germany", 40)])]).verdict, "worth");
  assert.equal(checkOf([reading(world.key, [offer("Germany", 40.01)])]).verdict, "dear");
});

await test("offers that are no copy to compare are left out", () => {
  const none = (...offers) => checkOf([reading(world.key, offers)]);
  for (const changes of [{ foil: true }, { extras: ["Altered"] }, { extras: ["Signed"] }, { extras: ["Playset"] }, { sellerCountry: "" }]) assert.equal(none(offer("Germany", 10, changes)).offer, null, JSON.stringify(changes));
  assert.deepEqual([none().verdict, none().offer], ["dear", null], "a complete page without a copy");
  assert.equal(checkOf([], { printing: { productId: "77" } }), null);
  const one = { ...entry, printing: { productId: "77" } }, key = nextPage(one, { readings: [], records, now: NOW }).key;
  assert.equal(watchCheck(one, { readings: [reading(key, [offer("Germany", 10)])], records, home, now: NOW }).offer, null, "another printing");
  // A gold-bordered version is no copy for a watch on any printing, but it is what a watch on that version wants.
  assert.equal(none(offer("Germany", 10, { idExpansion: "61" })).offer, null);
});

await test("outside the EU import tax comes on top: shown, never counted", () => {
  const check = checkOf([reading(world.key, [offer("United Kingdom", 10), offer("Germany", 45)])]);
  assert.deepEqual([check.verdict, check.offer.country, check.cheapest.country, check.cheapest.importTax], ["dear", "Germany", "United Kingdom", true]);
});

await test("a seller that only ships tracked costs the tracked price", () => {
  const plain = checkOf([reading(world.key, [offer("Germany", 5)])]).offer.delivery, tracked = checkOf([reading(world.key, [offer("Germany", 5, { trackedOnly: true })])]).offer.delivery;
  assert.ok(tracked > plain);
});

await test("a full page without a German copy asks for the German page; then for countries that could still be cheaper", () => {
  const many = reading(world.key, [offer("Spain", 35), offer("Italy", 36)], { shown: 50, more: true, lastPrice: 36 });
  assert.equal(checkOf([many]).verdict, "open", "a cheaper copy may follow: the hit is not taken away");
  const ctx = (readings) => ({ readings, records, home, now: NOW }), german = nextPage(entry, ctx([many]));
  assert.match(german.url, /\?sellerCountry=7&language=1&minCondition=3$/);
  const dearHome = reading(german.key, [offer("Germany", 43)], { countries: ["Germany"], capturedAt: at(-9) });
  const third = nextPage(entry, ctx([many, dearHome]));
  assert.equal(checkOf([many, dearHome]).home.price, 43);
  assert.ok(third.countries.length && !third.countries.some(({ name }) => ["Germany", "Spain", "United Kingdom", "Switzerland"].includes(name)), third.url);
  for (const { name } of third.countries) assert.ok(36 + deliveryCost({ country: name, copies: 1, value: 36, records }) <= checkOf([many]).limit, name);
  const others = reading(third.key, [offer("Netherlands", 42)], { countries: third.countries.map(({ name }) => name), capturedAt: at(-8) });
  assert.equal(checkOf([many, dearHome, others]).verdict, "dear", "now every country is covered");
  assert.equal(nextPage(entry, ctx([many, dearHome, others])), null);
  // Never more than three pages for one card.
  assert.equal(nextPage(entry, ctx([many, dearHome, { ...others, more: true, lastPrice: 36.5 }])), null);
  // A German copy worth it ends the search; one on the first page needs no second.
  assert.equal(nextPage(entry, ctx([many, reading(german.key, [offer("Germany", 39)], { countries: ["Germany"], capturedAt: at(-9) })])), null);
  assert.equal(nextPage(entry, ctx([reading(world.key, [offer("Germany", 39)], { more: true, lastPrice: 39 })])), null);
  assert.equal(nextPage(entry, ctx([reading(world.key, [offer("Spain", 38)])])), null, "every offer was shown: there is no German one");
});

await test("a page that did not use the filter proves nothing", () => {
  const check = checkOf([reading(world.key, [offer("Germany", 42)], { filterApplied: false })]);
  assert.deepEqual([check.verdict, check.ignored], ["open", true]);
  assert.equal(nextPage(entry, { readings: [reading(world.key, [], { filterApplied: false })], records, home, now: NOW }), null, "no more pages of that kind");
  assert.equal(checkOf([reading(world.key, [offer("Germany", 39)], { filterApplied: false })]).verdict, "worth", "an offer that was seen exists");
});

await test("readings count for 24 hours, and pages of an earlier check do not mix with a new one", () => {
  const first = reading(world.key, [offer("Germany", 42)]);
  assert.equal(checkOf([{ ...first, capturedAt: at(-24 * 60 - 1) }]), null);
  const many = reading(world.key, [offer("Spain", 38)], { more: true, lastPrice: 38 }), german = nextPage(entry, { readings: [many], records, home, now: NOW });
  const old = reading(german.key, [offer("Germany", 39)], { countries: ["Germany"], capturedAt: at(-60) });
  assert.equal(checkOf([many, old]).home, null);
});

await test("another price or country is judged again from the same pages, another condition is not", () => {
  const pages = [reading(world.key, [offer("Spain", 38), offer("Germany", 42)])];
  assert.equal(checkOf(pages, { targetCents: 4200 }).verdict, "worth");
  assert.equal(checkOf(pages, { filters: { condition: "NM", language: "English" } }), null);
  assert.equal(watchCheck(entry, { readings: pages, records, home: "Spain", now: NOW }).home.country, "Spain");
  assert.equal(watchCheck(entry, { readings: pages, records: null, home, now: NOW }), null, "without the shipping table nothing is judged");
});

await test("only a proven 'not worth it' takes the price hit away, and a newer offer brings it back", () => {
  const guide = { schemaVersion: 1, priceGuideCreatedAt: at(-600), products: [{ idProduct: 1, idMetacard: 500, idExpansion: 1, name: "Cavern of Souls", low: 38, trend: 45 }] };
  const hit = (check, alerts = null) => priceHit(entry, { guide, alerts, now: NOW, check });
  assert.deepEqual(hit(null), { unitCents: 3800, seen: false });
  assert.deepEqual(["worth", "open", "dear"].map((verdict) => Boolean(hit({ verdict, at: NOW - 60000 }))), [true, true, false]);
  const seen = (observedAt) => ({ crossings: { [JSON.stringify(["w1", "offer", "9"])]: { ruleId: "w1", below: true, unitCents: 3900, observedAt } } });
  assert.equal(hit({ verdict: "dear", at: NOW - 60000 }, seen(NOW - 120000)), null);
  assert.deepEqual(hit({ verdict: "dear", at: NOW - 60000 }, seen(NOW - 1000)), { unitCents: 3900, seen: true });
});

await test("the reader keeps these pages apart from the plan's, and notices a filter nobody asked for", async () => {
  const run = await readPages([world], () => ({ html: cavernPage }));
  assert.deepEqual(Object.keys(run.stored), [WATCH_PAGES_KEY]);
  assert.equal(run.stored[WATCH_PAGES_KEY][world.key].filterApplied, false, "the page was filtered to two countries");
  const open = await readPages([world], () => ({ html: cavernPage.replace(/&quot;idCountries&quot;:\[[^\]]*\]\\+,/, "") }));
  assert.equal(open.stored[WATCH_PAGES_KEY][world.key].filterApplied, true);
  const check = watchCheck({ ...entry, targetCents: 4100 }, { readings: Object.values(open.stored[WATCH_PAGES_KEY]), records, home, now: Date.now() });
  assert.deepEqual([check.home.price, check.home.country, check.verdict], [42, "Germany", "dear"]);
});

await test("Cardmarket's short names of the Chinese languages are the same languages", async () => {
  const chinese = nextPage({ ...entry, filters: { condition: "EX", language: "Simplified Chinese" } }, { readings: [], records, now: NOW });
  assert.match(chinese.url, /language=6&/);
  const run = await readPages([chinese], () => ({ html: cavernPage.replaceAll('"English"', '"S-Chinese"') }));
  assert.ok(run.stored[WATCH_PAGES_KEY][chinese.key].offers.length > 40);
});

finish("pages, delivered prices, proof, verdicts, storage");
