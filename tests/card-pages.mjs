// The reader of single cards' pages: the real page of 25 Dec 2026 (anonymized), the addresses KAIKATA asks for,
// and a run over several cards with its pauses, its stops and a page that ignores the filter.
import assert from "node:assert/strict";
import { cavernPage, parsePage, readPages, box } from "./helpers/card-pages.mjs";
import { plain, suite, read, extension } from "./helpers/december.mjs";
import { cardPageTarget } from "../src/card-page-address.mjs?v=20261227c2";

const { test, finish } = suite("card-pages");
const page = parsePage(cavernPage, "https://www.cardmarket.com/en/Magic/Cards/Cavern-of-Souls", "2026-12-25T20:49:00.000Z");
const offer = (id) => page.offers.find((one) => one.idArticle === id);
const target = (name = "Cavern of Souls", countries = ["Germany", "France"], rule = {}) => cardPageTarget({ cardName: name, languages: ["English"], minCondition: "EX", ...rule }, countries);

await test("every offer of the real page is read", () => {
  assert.equal(page.isChallenge, false);
  assert.deepEqual(plain(page.meta), {
    cardName: "Cavern of Souls", pageUrl: "https://www.cardmarket.com/en/Magic/Cards/Cavern-of-Souls", filter: { countries: [12, 7], languages: [1], conditions: ["MT", "NM", "EX"] },
    shown: 50, more: true, lastPrice: 49.99, loggedOut: false
  });
  assert.equal(page.offers.length, 50);
  for (const one of page.offers) {
    assert.ok(box.CartforgeStockCapture.isReadableOffer(one), one.idArticle);
    assert.ok(one.sellerName && one.productId && one.expansion && ["Germany", "France"].includes(one.sellerCountry) && ["NM", "EX"].includes(one.conditionCode) && one.language === "English", one.idArticle);
  }
  const { comment, capturedAt, ...cheapest } = offer("2226320912");
  assert.deepEqual(cheapest, {
    idArticle: "2226320912", productId: "664069", idExpansion: "5070", cardName: "Cavern of Souls", sellerName: "Seller08", sellerCountry: "Germany", sellerType: "", sellerSales: 1220, sellerItems: 300,
    expansion: "Double Masters 2022", condition: "Excellent", conditionCode: "EX", language: "English", foil: false, extras: [], price: 42, available: 1
  });
  assert.equal(offer("2215973201").available, 3);
  assert.deepEqual([offer("2179903871").foil, offer("2179903871").extras], [true, ["Foil"]]);
});

await test("signs about shipping are read, also the one that stands before the price", () => {
  assert.deepEqual(page.offers.filter((one) => one.trackedOnly).map((one) => [one.idArticle, one.price]), [["1530673828", 45], ["1444974374", 46.99], ["1982177064", 49.9]]);
  assert.deepEqual(page.offers.filter((one) => one.unavailable).map((one) => one.idArticle), ["2180931781", "2152237703"]);
});

await test("nothing personal is left in the test page", () => {
  assert.doesNotMatch(cavernPage, /mezzy|sula|__cmtkn"\s+value="(?!TOKEN)|shipping-address/i);
  assert.ok(page.offers.every((one) => /^Seller\d\d$/.test(one.sellerName) && ["", "comment"].includes(one.comment)));
});

await test("check pages, empty results and logged-out pages", () => {
  assert.equal(parsePage("<html><body>Just a moment… Checking your browser</body></html>").isChallenge, true);
  assert.equal(parsePage("").isChallenge, true);
  const empty = parsePage('<main><h1>Sol Ring<span> 9 versions</span></h1><form id="FilterForm"></form></main>');
  assert.deepEqual([empty.isChallenge, empty.offers.length, empty.meta.cardName, empty.meta.filter], [false, 0, "Sol Ring", null]);
  assert.equal(parsePage(cavernPage.replaceAll("Put in shopping cart", "You have to be logged in to be able to buy items.")).meta.loggedOut, true);
});

await test("the address is the one that was seen to work", () => {
  assert.equal(target().url, "https://www.cardmarket.com/en/Magic/Cards/Cavern-of-Souls?sellerCountry=7,12&language=1&minCondition=3");
  assert.equal(target("Minamo, School at Water's Edge", ["Germany"], { languages: [], minCondition: "" }).url, "https://www.cardmarket.com/en/Magic/Cards/Minamo-School-at-Waters-Edge?sellerCountry=7");
  assert.match(target("Fire // Ice").url, /\/Cards\/Fire-Ice\?/);
  // The list's own link wins over a name turned into an address.
  assert.match(target("Akroma's Vengeance", ["Germany"], { pagePath: "Cards/Akroma-s-Vengeance" }).url, /\/Cards\/Akroma-s-Vengeance\?/);
  assert.match(target("Sol Ring", ["Germany"], { version: "77" }).url, /\/Products\?idProduct=77&sellerCountry=7&/);
  assert.match(target("Sol Ring", ["Germany"], { version: "77", pagePath: "Products/Singles/Commander/Sol-Ring" }).url, /\/Products\/Singles\/Commander\/Sol-Ring\?sellerCountry=7&/);
  // A link of the other kind, a language without a number and no country at all.
  assert.match(target("Sol Ring", ["Germany"], { pagePath: "Products/Singles/Commander/Sol-Ring" }).url, /\/Cards\/Sol-Ring\?/);
  assert.deepEqual(target("Sol Ring", ["Germany"], { languages: ["Elvish"] }).languages, []);
  assert.equal(target("Sol Ring", ["Atlantis"]), null);
  // Other countries are the same page for the memory of what was read.
  assert.equal(target().key, target("Cavern of Souls", ["Germany"]).key);
  assert.notEqual(target().key, target("Cavern of Souls", ["Germany"], { minCondition: "NM" }).key);
});

await test("the wants list's own address of a card is kept", async () => {
  const { wants } = plain(extension.CartforgeWantsListParser.parseWantsList(await read("fixtures/pages-2026-12/wants-list.html"), "https://www.cardmarket.com/en/Magic/Wants/90000001"));
  assert.ok(wants.length && wants.every((one) => (one.productPath === "any" ? /^Cards\/[^/?]+$/ : /^Products\/Singles\/[^/?]+\/[^/?]+$/).test(one.pagePath)));
});

await test("a run reads one page after the other, with pauses, and stores them by card", async () => {
  const other = cavernPage.replaceAll("Cavern of Souls", "Sol Ring");
  const run = await readPages([target(), target("Sol Ring")], (url) => ({ html: /Sol-Ring/.test(url) ? other : cavernPage }));
  assert.deepEqual([run.result.ok, run.result.read, run.result.pagesFetched, run.result.stoppedReason], [true, 2, 2, null]);
  assert.deepEqual(run.waits, [3000]);
  const stored = run.stored.kaikataCardPagesV1, record = stored[target().key];
  assert.deepEqual(Object.keys(stored), [target().key, target("Sol Ring").key]);
  assert.deepEqual([record.filterApplied, record.shown, record.more, record.lastPrice, record.otherOffers, record.countries], [true, 50, true, 49.99, 0, ["Germany", "France"]]);
  // The two sellers that do not ship to the user never reach a plan.
  assert.equal(record.offers.length, 48);
  assert.ok(!record.offers.some((one) => one.unavailable));
  assert.deepEqual(run.progress.map(({ phase }) => phase), ["started", "page", "card-complete", "waiting", "page", "card-complete", "finished"]);
});

await test("a page that ignores the filter is noticed: only offers that were asked for count, and no more pages like it are read", async () => {
  // Asked for Germany; the page shows Germany and France.
  const run = await readPages([target("Cavern of Souls", ["Germany"]), target("Sol Ring", ["Germany"])], () => ({ html: cavernPage }));
  const record = run.stored.kaikataCardPagesV1[target().key];
  assert.equal(record.filterApplied, false);
  assert.ok(record.offers.length && record.offers.every((one) => one.sellerCountry === "Germany"));
  assert.equal(record.otherOffers, 20);
  assert.deepEqual(run.result.cards.map(({ state }) => state), ["filter-ignored", "skipped"]);
  assert.equal(run.asked.length, 1);
  // Without any word about its filter, a page is not trusted either.
  const silent = await readPages([target()], () => ({ html: cavernPage.replace('name="filterSettings"', 'name="x"').replace('id="FilterForm"', 'id="x"') }));
  assert.equal(silent.result.cards[0].state, "filter-ignored");
});

await test("the real page of one printing: no hidden field, the ticked filter form says what was used", async () => {
  const html = await read("fixtures/pages-2026-12-25/card-hardened-scales.html");
  const scales = parsePage(html, "", "2026-12-26T21:46:00.000Z");
  assert.ok(!html.includes('name="filterSettings"') && !html.includes('id="loadMore"'));
  assert.deepEqual([scales.meta.cardName, scales.meta.shown, scales.meta.more, scales.meta.loggedOut], ["Hardened Scales", 11, false, false]);
  assert.deepEqual(scales.meta.filter, { countries: [7], languages: [1], conditions: ["MT", "NM", "EX"] });
  // Its rows name no product: without the page's own number a watch on this printing would find "no copy".
  assert.ok(scales.offers.every((one) => one.productId === "877388" && one.expansion === "Secret Lair Drop Series: Totally TubuLair Superdrop" && one.sellerCountry === "Germany"));
  const asked = cardPageTarget({ cardName: "Hardened Scales", version: "877388", languages: ["English"], minCondition: "EX" }, ["Germany"]);
  const run = await readPages([asked], () => ({ html }));
  assert.deepEqual([run.result.cards[0].state, run.stored.kaikataCardPagesV1[asked.key].offers.length], ["read", 11]);
  const filterOf = (from, to) => { assert.ok(html.includes(from), from); return parsePage(html.replace(from, to)).meta.filter; };
  // A filter KAIKATA did not ask for hides offers, so the page proves nothing.
  assert.equal(filterOf('<input type="checkbox" name="sellerType[1]"', '<input type="checkbox" checked="checked" name="sellerType[1]"'), null);
  const foils = html.replace(/(id="extra\[isFoil\]".*?<option value="Y")/, '$1 selected="selected"');
  assert.equal(parsePage(foils).meta.filter.foil, "Y");
  assert.equal((await readPages([asked], () => ({ html: foils }))).result.cards[0].state, "filter-ignored");
  assert.equal((await readPages([{ ...asked, url: `${asked.url}&isFoil=Y` }], () => ({ html: foils }))).result.cards[0].state, "read");
  assert.equal(filterOf('name="amount" value="0"', 'name="amount" value="4"'), null);
  assert.equal(filterOf('id="FilterForm"', 'id="x"'), null);
});

await test("language and condition are checked on every offer", async () => {
  const run = await readPages([target("Cavern of Souls", ["Germany", "France"], { minCondition: "NM" })], () => ({ html: cavernPage }));
  const [record] = Object.values(run.stored.kaikataCardPagesV1);
  assert.equal(record.filterApplied, false);
  assert.ok(record.offers.every((one) => one.conditionCode === "NM"));
});

await test("the run stops at the first sign of trouble and keeps what it has", async () => {
  const cards = [target(), target("Sol Ring"), target("Fire // Ice")], good = { html: cavernPage };
  const stops = [
    [{ status: 429 }, /slow down/], [{ status: 403 }, /HTTP 403/], [{ status: 503 }, /HTTP 503/], [{ url: "https://www.cardmarket.com/en/Magic/Login?redirectTo=x", html: "" }, /login page/],
    [{ html: "<html>Just a moment…</html>" }, /check or error page/], [{ html: cavernPage.replaceAll("Put in shopping cart", "You have to be logged in to be able to buy items.") }, /not logged in/]
  ];
  for (const [answer, reason] of stops) {
    const run = await readPages(cards, (_url, index) => (index === 1 ? good : answer));
    assert.match(run.result.stoppedReason, reason);
    assert.deepEqual([run.asked.length, run.result.read, Object.keys(run.stored.kaikataCardPagesV1).length], [2, 1, 1], String(reason));
  }
  const broken = await readPages(cards, () => { throw new Error("offline"); });
  assert.match(broken.result.stoppedReason, /Network error/);
  assert.deepEqual([broken.result.ok, broken.asked.length], [false, 1]);
});

await test("a missing page or another card's page only costs that card", async () => {
  const run = await readPages([target("Sol Ring"), target("Fire // Ice"), target()], (_url, index) => (index === 1 ? { status: 404 } : { html: cavernPage }));
  assert.deepEqual(run.result.cards.map(({ state }) => state), ["not-found", "other-card", "read"]);
  assert.equal(run.result.stoppedReason, null);
});

await test("Stop, the page budget and addresses that are not a card's page", async () => {
  let stop = false;
  const stopped = await readPages([target(), target("Sol Ring")], () => { stop = true; return { html: cavernPage }; }, { isCancelled: () => stop });
  assert.deepEqual([stopped.result.cancelled, stopped.asked.length, stopped.result.read], [true, 1, 1]);
  const bounded = await readPages([target(), target("Sol Ring")], () => ({ html: cavernPage }), { maxPages: 1 });
  assert.equal(bounded.asked.length, 1);
  assert.match(bounded.result.stoppedReason, /at most 1 pages/);
  const wrong = ["https://www.cardmarket.com/en/Magic/ShoppingCart", "https://example.com/en/Magic/Cards/Sol-Ring", "http://www.cardmarket.com/en/Magic/Cards/Sol-Ring", "https://www.cardmarket.com/en/Magic/Products"];
  const refused = await readPages(wrong.map((url) => ({ ...target(), url })), () => ({ html: cavernPage }));
  assert.equal(refused.asked.length, 0);
});

await test("a reading older than 24 hours is dropped when a new one is stored", async () => {
  const stored = { kaikataCardPagesV1: { old: { key: "old", capturedAt: new Date(Date.now() - 25 * 3600000).toISOString(), offers: [] }, today: { key: "today", capturedAt: new Date(Date.now() - 3600000).toISOString(), offers: [] } } };
  await readPages([target()], () => ({ html: cavernPage }), { stored });
  assert.deepEqual(Object.keys(stored.kaikataCardPagesV1), ["today", target().key]);
});

finish("real page, addresses, filter, pauses, stops, budget");
