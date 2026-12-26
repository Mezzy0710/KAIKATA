// "Check in Germany" on the Watchlist (src/panel-watch-check.mjs): what the rows and Home say before and after,
// the one press that reads the pages, and every way it can end. What a page proves: tests/watch-check.mjs.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fakeDocument } from "./helpers/fake-dom.mjs";
import { suite } from "./helpers/december.mjs";
import { cavernPage, readPages } from "./helpers/card-pages.mjs";
import { buildShippingIndex } from "../src/parser.mjs?v=20261227c2";
import { loadHomeData, HOME_STORAGE_KEYS } from "../src/panel-home.mjs?v=20261227c2";
import { initPanelWatchlist, watchlistModel } from "../src/panel-watchlist.mjs?v=20261227c2";
import { HOME_KEY, nextPage, WATCH_PAGES_KEY } from "../src/watch-check.mjs?v=20261227c2";

const { Node } = fakeDocument();
const { test, finish } = suite("panel-watch-check");
const NOW = Date.now(), records = buildShippingIndex(JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8")));
const guide = { schemaVersion: 1, savedAt: NOW, priceGuideCreatedAt: new Date(NOW - 3600000).toISOString(), productListCreatedAt: new Date(NOW).toISOString(),
  products: [{ idProduct: 1, idMetacard: 500, idExpansion: 1, name: "Cavern of Souls", low: 38, trend: 45 }, { idProduct: 2, idMetacard: 501, idExpansion: 1, name: "Sol Ring", low: 1, trend: 1.2 }, { idProduct: 3, idMetacard: 502, idExpansion: 1, name: "Mox", low: 90, trend: 95 }] };
const watch = (id, cardName, metacardId, targetCents, changes = {}) => ({ id, cardName, printing: { metacardId, name: cardName }, finish: "nonfoil", quantity: 1, targetCents, targetBasis: "unit",
  filters: { condition: "EX", language: "English" }, paused: false, createdAt: new Date(NOW - 1000).toISOString(), updatedAt: new Date(NOW - 1000).toISOString(), ...changes });
const cavern = watch("a", "Cavern of Souls", "500", 4000), ring = watch("b", "Sol Ring", "501", 200), mox = watch("c", "Mox", "502", 5000);
const offer = (sellerCountry, price, id) => ({ idArticle: String(id), productId: "1", idExpansion: "1", sellerName: `Seller${id}`, sellerCountry, sellerSales: 500, price, available: 1, foil: false, extras: [] });
const page = (entry, offers, changes = {}) => ({ key: nextPage(entry, { readings: [], records }).key, cardName: entry.cardName, capturedAt: new Date(NOW - 60000).toISOString(), countries: [], filterApplied: true, shown: offers.length, more: false, lastPrice: 60, offers, ...changes });
const modelOf = (entries, readings = [], changes = {}) => watchlistModel({ guide, entries, readings, records, now: NOW, ...changes });
const spain = page(cavern, [offer("Spain", 38, 1), offer("Germany", 42, 2)]);

await test("before the press: how many hits, what is read, and nothing without a hit", () => {
  const { box, watches } = modelOf([cavern, ring, mox]);
  assert.deepEqual([box.button, box.disabled, box.home], ["Check in Germany", false, "Germany"]);
  assert.match(box.text, /^2 price hits may be in countries with dear shipping\. Reads 1 to 3 pages per card, about .* min\.$/);
  assert.equal(watches.find(({ id }) => id === "a").costs, null);
  assert.equal(modelOf([mox]).box, null);
  assert.equal(modelOf([{ ...cavern, paused: true }]).box, null);
  assert.equal(modelOf([cavern], [], { records: null }).box, null, "without the shipping table nothing can be compared");
});

await test("a hit that is not worth it delivered says so, with both copies and their costs", () => {
  const { watches: [row], box } = modelOf([cavern], [spain]);
  assert.deepEqual([row.state, row.tone, row.status, row.shown], ["dear", "", "Not worth it: €46.37 delivered", "€42.00"]);
  assert.deepEqual(row.costs.rows.map(({ country, price, delivery, total }) => [country, price, delivery, total]), [["Germany", "€42.00", "€4.37", "€46.37"], ["Spain", "€38.00", "€16.42", "€54.42"]]);
  assert.equal(row.costs.text, "At your price, a copy from Germany would cost €44.35 delivered. No offer costs that little.");
  assert.match(row.costs.rows[0].url, /\/Cards\/Cavern-of-Souls\?sellerCountry=7&language=1&minCondition=3$/);
  assert.match(row.costs.hint, /estimate/i);
  assert.deepEqual([box.text, box.button], ["Your price hit is not worth it delivered.", "Check again"]);
});

await test("a hit that is worth it stays one, with its delivered price", () => {
  const { watches: [row], box } = modelOf([cavern], [page(cavern, [offer("Spain", 38, 1), offer("Germany", 39.5, 2)])]);
  assert.deepEqual([row.state, row.tone, row.status, row.shown], ["hit", "good", "€43.85 delivered from Germany", "€39.50"]);
  assert.equal(box.text, "Your price hit is worth it delivered.");
  assert.match(modelOf([cavern, ring], [spain]).box.text, /^1 price hit may be/, "only what is not checked yet is offered");
  const both = modelOf([cavern, ring], [spain, page(ring, [offer("Germany", 1.5, 7)])]);
  assert.equal(both.box.text, "1 of 2 price hits is worth it delivered.");
});

await test("what the pages do not prove is not claimed", () => {
  const open = modelOf([cavern], [page(cavern, [offer("Spain", 35, 1), offer("Germany", 41, 2)], { more: true, lastPrice: 36, shown: 50 })]).watches[0];
  assert.deepEqual([open.state, open.tone], ["hit", "good"]);
  assert.match(open.costs.text, /None of the 50 offers read costs that little, but Cardmarket has more\.$/);
  assert.match(modelOf([cavern, ring], [page(cavern, [offer("Germany", 42, 2)], { filterApplied: false }), page(ring, [offer("Germany", 1, 3)])]).box.text, /^1 of 2 price hits is worth it delivered, 1 could not be settled\.$/);
  assert.match(modelOf([cavern], [page(cavern, [offer("Germany", 42, 2)], { filterApplied: false })]).box.text, /did not show enough offers/);
  const ignored = modelOf([cavern], [page(cavern, [offer("Germany", 42, 2)], { filterApplied: false })]).watches[0];
  assert.match(ignored.costs.text, /Cardmarket did not use the filter, so a better copy can be missing\.$/);
  // The page is full of a printing the user left out: that is the reason, not Cardmarket's other offers.
  const picky = { ...cavern, printing: { ...cavern.printing, excluded: ["9"] } };
  const filled = [1, 2, 3].map(id => ({ ...offer("Germany", 30 + id, id), productId: "9" }));
  const crowded = modelOf([picky], [page(picky, [...filled, offer("Spain", 35, 4)], { more: true, lastPrice: 36 })]).watches[0];
  assert.match(crowded.costs.text, /3 of the 4 offers read are printings you left out, so Cardmarket did not show enough of the others\.$/);
  const none = modelOf([cavern], [page(cavern, [])]).watches[0];
  assert.deepEqual([none.state, none.status, none.costs.text], ["dear", "No copy in your condition and language", "Cardmarket shows no copy in your condition and language."]);
  const abroad = modelOf([cavern], [page(cavern, [offer("Spain", 38, 1)])]).watches[0];
  assert.match(abroad.costs.text, /There is no copy from Germany\./);
  const uk = modelOf([cavern], [page(cavern, [offer("United Kingdom", 20, 1), offer("Germany", 42, 2)])]).watches[0];
  assert.deepEqual(uk.costs.rows.map(({ country, importTax }) => [country, importTax]), [["Germany", false], ["United Kingdom", true]]);
});

await test("Home counts the same hits as the list", async () => {
  const data = { kaikataWatchlistV1: { schemaVersion: 1, entries: [cavern, ring] }, [WATCH_PAGES_KEY]: { [spain.key]: spain } };
  const storage = { get: async (keys) => Object.fromEntries([keys].flat().map((key) => [key, data[key]])), set: async () => {} };
  const loaded = await loadHomeData(storage, guide, NOW, records);
  assert.deepEqual([loaded.watchSummary.hits, loaded.home, loaded.readings.length], [1, "Germany", 1]);
  data[HOME_KEY] = "Atlantis";
  assert.equal((await loadHomeData(storage, guide, NOW, records)).home, "Germany");
  assert.ok([WATCH_PAGES_KEY, HOME_KEY].every((key) => HOME_STORAGE_KEYS.includes(key)));
});

// The list with the extension's own reader behind the host. The page shows what the address asks for.
const obedient = (url) => {
  const asked = new URL(url).searchParams.get("sellerCountry"), countries = asked ? `&quot;idCountries&quot;:[${asked}]\\\\,` : "";
  return { html: cavernPage.replace(/&quot;idCountries&quot;:\[[^\]]*\]\\+,/, countries) };
};
async function screen({ entries = [cavern], answer = obedient, url = "https://www.cardmarket.com/en/Magic", run } = {}) {
  const stored = { kaikataWatchlistV1: { schemaVersion: 1, entries } }, sent = [], root = new Node("main"), state = { cancelled: false };
  let listener, view;
  const storage = { get: async (keys) => Object.fromEntries([keys].flat().map((key) => [key, stored[key]])), set: async (values) => { Object.assign(stored, values); } };
  const refresh = async () => { const data = await loadHomeData(storage, guide, Date.now(), records); view.update({ guide, ...data }); };
  const host = { storage, getActivePage: async () => ({ tabId: 7, url }), cancelSellerStockSync: async (request) => { sent.push({ cancel: request }); state.cancelled = true; return { ok: true }; },
    runCardPages: async (request) => {
      sent.push(request);
      if (run) return run(request);
      return (await readPages(request.targets, answer, { stored, maxPages: request.maxPages, isCancelled: () => state.cancelled, onProgress: (progress) => listener({ type: "KAIKATA_CARD_PAGES_PROGRESS", runId: request.runId, tabId: 7, progress }) })).result;
    } };
  view = initPanelWatchlist({ host, view: root, toast() {}, refresh, records: () => records, onProgress: (callback) => { listener = callback; }, wait: async () => {} });
  await refresh();
  const press = async (text) => { const node = root.all().find((one) => one.tagName === "BUTTON" && one.text === text); assert.ok(node, `button "${text}" in: ${root.text}`); await node.fire("click"); };
  return { root, sent, stored, press, state, progress: (message) => listener({ type: "KAIKATA_CARD_PAGES_PROGRESS", ...message }) };
}

await test("one press reads the card's page and the row has the answer; nothing is read before", async () => {
  const { root, sent, stored, press } = await screen({ entries: [cavern, mox] });
  assert.equal(sent.length, 0);
  await press("Check in Germany");
  assert.equal(sent.length, 1, "the page has a German copy and the 50 cheapest offers reach over the price");
  assert.deepEqual([sent[0].targets.map(({ cardName }) => cardName), sent[0].maxPages], [["Cavern of Souls"], 100]);
  assert.match(sent[0].runId, /^watch-/);
  assert.deepEqual(Object.keys(stored).filter((key) => /Pages/.test(key)), [WATCH_PAGES_KEY]);
  assert.match(root.text, /Not worth it: €46\.37 delivered/);
  // Again: every page is read anew.
  await press("Check again");
  assert.equal(sent.length, 2);
});

await test("a card without a German copy on its first page gets the German page after a pause", async () => {
  const { sent, press } = await screen({ answer: (url) => (/sellerCountry/.test(url) ? obedient(url) : { html: obedient(url).html.replaceAll("Item location: Germany", "Item location: Spain") }) });
  await press("Check in Germany");
  assert.deepEqual(sent.map(({ targets }) => targets.map(({ countries }) => countries.map(({ name }) => name).join()).join("|")), ["", "Germany"]);
  assert.equal(sent[1].maxPages, 99, "one press reads at most 100 pages");
});

await test("another country is a setting that is kept", async () => {
  const { root, stored, press } = await screen();
  const choice = root.querySelectorAll("select")[0];
  assert.equal(choice.value, "Germany");
  choice.value = "France"; await choice.fire("change");
  assert.equal(stored[HOME_KEY], "France");
  await press("Check in France");
  assert.match(root.text, /At your price, a copy from France would cost/);
});

await test("every way it can end is said, and what was read stays", async () => {
  const closed = await screen({ url: "https://example.com" });
  await closed.press("Check in Germany");
  assert.match(closed.root.text, /Open any Cardmarket tab/);
  assert.equal(closed.sent.length, 0);
  const slow = await screen({ entries: [cavern, ring], answer: (url, index) => (index === 1 ? obedient(url) : { status: 429 }) });
  await slow.press("Check in Germany");
  assert.match(slow.root.text, /Reading stopped early\..*429/);
  assert.match(slow.root.text, /Not worth it/);
  assert.equal(slow.sent.length, 1, "nothing more is asked after a stop");
  const missing = await screen({ entries: [ring], answer: () => ({ status: 404 }) });
  await missing.press("Check in Germany");
  assert.match(missing.root.text, /Not checked: Sol Ring \(page not found\)/);
  const gone = await screen({ run: () => { throw new Error("tab closed"); } });
  await gone.press("Check in Germany");
  assert.match(gone.root.text, /Reload this Cardmarket tab/);
});

await test("Stop ends the check, and the plan's own card check is not taken for it", async () => {
  let release;
  const { root, sent, press, progress } = await screen({ run: () => new Promise((resolve) => { release = resolve; }) });
  progress({ runId: "cards-1", tabId: 7, progress: { phase: "page", cardName: "Other", cardIndex: 1, cardCount: 3 } });
  assert.doesNotMatch(root.text, /card 1 of 3/);
  const running = press("Check in Germany");
  await new Promise((resolve) => setTimeout(resolve, 5));
  progress({ runId: sent[0].runId, tabId: 7, progress: { phase: "page", cardName: "Cavern of Souls", cardIndex: 1, cardCount: 1 } });
  assert.match(root.text, /Cavern of Soulscard 1 of 1Stop/);
  await press("Stop");
  assert.equal(sent.at(-1).cancel.runId, sent[0].runId);
  release({ ok: false, cards: [], read: 0, pagesFetched: 1, cancelled: true, stoppedReason: "Stopped by you." });
  await running;
  assert.match(root.text, /You stopped\./);
});

await test("a page's text stays text", async () => {
  const { root } = await screen({ entries: [{ ...cavern, cardName: "<img src=x>" }] });
  assert.match(root.text, /<img src=x>/);
});

finish("rows, Home, run, stops, country");
