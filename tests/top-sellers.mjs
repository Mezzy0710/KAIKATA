// "Sellers with the Most Cards" on a wants list: read the table, keep it, suggest whom to check.
// The table is a real one (24 Dec 2026, 20 sellers, a list of 29 cards), put into the December page.
import assert from "node:assert/strict";
import { capture, extension, LIST, listData, plain, read, suite } from "./helpers/december.mjs";
import { emptyCaptures, mergeCapture, restoreCaptures } from "../src/page-captures.mjs?v=20261225m7";
import { buildSellerStockPlan, suggestSellers } from "../src/seller-stock-sync.mjs?v=20261225m7";

const { test, finish } = suite("top-sellers");
const page = await read("fixtures/pages-2026-12/wants-list.html");
const table = (await read("fixtures/pages-2026-12/top-sellers.html")).match(/<div id="SellersWithMostWantsWrapper"[\s\S]*<\/table><\/div>/)[0];
const url = `https://www.cardmarket.com/en/Magic/Wants/${LIST}`;
const parse = (html) => plain(extension.CartforgeWantsListParser.parseWantsList(html, url));
const withTable = (html) => page.replace(/<div id="SellersWithMostWantsWrapper"[\s\S]*?<\/table>(?:<\/div>)?/, html);
const loaded = parse(withTable(table)).topSellers;
const now = Date.now();
const at = (hours) => new Date(now - hours * 3600000).toISOString();
const listCapture = (topSellers, hours) => ({ schemaVersion: 1, kind: "wants-list", capturedAt: at(hours), sourceUrl: url, data: { ...listData, id: LIST, topSellers } });

await test("the loaded table: name, country, type, copies", () => {
  assert.equal(loaded.loaded, true);
  assert.equal(loaded.unreadRows, 0);
  assert.equal(loaded.sellers.length, 20);
  assert.deepEqual(loaded.sellers.slice(0, 3), [
    { sellerName: "Seller01", country: "Spain", sellerType: "Powerseller", copies: 29, percent: 100 },
    { ...loaded.sellers[1], sellerName: "Seller02", country: "Netherlands", copies: 29, percent: 100 },
    { ...loaded.sellers[2], sellerName: "Seller03", country: "Italy", copies: 29, percent: 100 }
  ]);
  assert.ok(loaded.sellers.every((seller) => seller.country && seller.sellerType && seller.copies >= 23 && seller.percent > 70));
});

await test("the placeholder before the click, a missing table and a broken row are never sellers", () => {
  assert.deepEqual(parse(page).topSellers, { loaded: false, sellers: [], unreadRows: 0 });
  assert.deepEqual(parse(withTable("")).topSellers, { loaded: false, sellers: [], unreadRows: 0 });
  assert.deepEqual(parse(page).wants, parse(withTable(table)).wants, "the wants themselves read the same");
  const broken = parse(withTable(table.replace(">29</a>", ">?</a>"))).topSellers;
  assert.deepEqual([broken.sellers.length, broken.unreadRows], [19, 1]);
});

await test("reading the page again without the table keeps the last one for 24 hours", () => {
  const first = mergeCapture(emptyCaptures(), listCapture(loaded, 20));
  const kept = (store) => store.lists[LIST].capture.data.topSellers;
  assert.equal(kept(first).readAt, at(20));
  const again = mergeCapture(first, listCapture({ loaded: false, sellers: [], unreadRows: 0 }, 1));
  assert.deepEqual([kept(again).sellers.length, kept(again).readAt], [20, at(20)]);
  assert.equal(kept(restoreCaptures(plain(again))).sellers.length, 20);
  const old = mergeCapture(mergeCapture(emptyCaptures(), listCapture(loaded, 30)), listCapture({ loaded: false, sellers: [], unreadRows: 0 }, 1));
  assert.equal(kept(old).loaded, false);
  assert.equal(kept(mergeCapture(emptyCaptures(), listCapture(undefined, 1))), undefined, "captures of older versions");
});

await test("suggestions: most copies, then the cheapest parcel, without sellers already known", () => {
  const topSellers = { ...loaded, readAt: at(1) };
  const shippingFrom = (country) => ({ Italy: 1, Spain: 2, Netherlands: 3 })[country];
  const names = (options) => suggestSellers({ topSellers, wantsListId: LIST, shippingFrom, now, limit: 3, ...options }).map(({ sellerName }) => sellerName);
  assert.deepEqual(names(), ["Seller03", "Seller01", "Seller02"]);
  assert.deepEqual(names({ sellers: [{ sellerName: "seller03" }] }).slice(0, 2), ["Seller01", "Seller02"]);
  assert.ok(!names({ captures: [capture("Seller01", [], { hits: 0, capturedAt: at(2) })] }).includes("Seller01"), "already checked for this list");
  assert.ok(names({ captures: [capture("Seller01", [], { hits: 0, capturedAt: at(2), wantsListId: "1" })] }).includes("Seller01"), "checked for another list");
  assert.deepEqual(suggestSellers({ topSellers: { ...loaded, readAt: at(25) }, now }), []);
  assert.deepEqual(suggestSellers({ topSellers: parse(page).topSellers, now }), []);
  assert.deepEqual(suggestSellers({ now }), []);
});

await test("they fit the existing check: one filtered stock page per seller, same page limit", () => {
  const plan = buildSellerStockPlan({ sellers: suggestSellers({ topSellers: { ...loaded, readAt: at(1) }, now }), wantsListId: LIST, now });
  assert.equal(plan.targets.length, 20);
  assert.equal(plan.pageBudget, 100);
  assert.ok(plan.targets.every(({ url: target }) => target.includes(`idWantslist=${LIST}`)));
});

finish("20 real rows, placeholder, kept for 24 hours, order of suggestions, existing check");
