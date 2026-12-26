import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const root = new URL("../extension/", import.meta.url);
const html = await readFile(new URL("./fixtures/wants-page-sample.html", import.meta.url), "utf8");
const url = "https://www.cardmarket.com/en/Magic/Users/SampleSeller/Offers/Singles?idWantslist=25431729";
const sandbox = { URL };
for (const file of ["cartforge-wants-parser.js", "cartforge-stock-capture.js"]) {
  vm.runInNewContext(await readFile(new URL(file, root), "utf8"), sandbox);
}
const parser = sandbox.CartforgeWantsParser;
const { capture, KEY } = sandbox.CartforgeStockCapture;
const data = {};
const storage = {
  get: async (key) => ({ [key]: data[key] }),
  set: async (value) => Object.assign(data, value)
};
const now = Date.parse("2026-12-20T12:00:00Z");
let fetches = 0;
const forbiddenFetch = () => { fetches += 1; throw new Error("Unexpected fetch"); };

const page = await capture({ parser, mode: "page", pageUrl: url, html, fetchPage: forbiddenFetch, storage, now });
assert.equal(page.ok, true);
assert.equal(page.offerCount, 3);
assert.equal(fetches, 0, "current-page capture makes no request");
assert.equal(data[KEY].sampleseller.wantsListId, "25431729");
assert.equal(data[KEY].sampleseller.offers.length, 3);

const secondHtml = html.replace("Page 1 of 12", "Page 2 of 12").replace(/stockRow(\d+)/g, "stockRow2$1");
const second = await capture({ parser, mode: "page", pageUrl: `${url}&site=2`, html: secondHtml, fetchPage: forbiddenFetch, storage, now: now + 1000 });
assert.equal(second.ok, true);
assert.equal(second.offerCount, 6, "current-page captures merge by article ID");
assert.equal(fetches, 0);

const requests = [];
const pauses = [];
const twoPages = (pageNo) => html.replace("Page 1 of 12", `Page ${pageNo} of 2`)
  .replace(/stockRow(\d+)/g, `stockRow${pageNo}$1`);
const full = await capture({ parser, mode: "full", pageUrl: url, html,
  fetchPage: async (requestUrl) => {
    requests.push(requestUrl);
    const pageNo = Number(new URL(requestUrl).searchParams.get("site"));
    return { status: 200, url: requestUrl, text: async () => twoPages(pageNo) };
  },
  sleep: async (ms) => pauses.push(ms), storage, now: now + 2000 });
assert.equal(full.ok, true);
assert.equal(full.pagesFetched, 2);
assert.equal(full.offerCount, 6);
assert.equal(requests.length, 2);
assert.equal(pauses.length, 1);
assert.ok(pauses[0] >= 2000 && pauses[0] <= 4000);
assert.equal(data[KEY].sampleseller.offers.length, 6, "full capture replaces the seller's old entry");

const partial = await capture({ parser, mode: "full", pageUrl: url, html,
  fetchPage: async (requestUrl) => {
    const pageNo = Number(new URL(requestUrl).searchParams.get("site"));
    return pageNo === 1
      ? { status: 200, url: requestUrl, text: async () => twoPages(1) }
      : { status: 429, url: requestUrl, text: async () => "Slow down" };
  },
  sleep: async () => {}, storage, now: now + 3000 });
assert.equal(partial.ok, true);
assert.equal(partial.pagesFetched, 1);
assert.match(partial.stoppedReason, /429/);
assert.equal(data[KEY].sampleseller.offers.length, 3, "partial capture survives a 429 stop");

// One page read by hand: the saved capture says whether all announced offers could be read, and why not.
const onePage = hits => html.replace("Page 1 of 12", "Page 1 of 1").replace(/\d+ Hits/, `${hits} Hits`);
const load = (hits, mode = "full") => capture({ parser, mode, pageUrl: url, html: onePage(hits),
  fetchPage: async requestUrl => ({ status: 200, url: requestUrl, text: async () => onePage(hits) }), sleep: async () => {}, storage, now: now + 4000 });
const unreadable = await load(4);
assert.equal(unreadable.stoppedReason, "The page lists 4 offers, KAIKATA could read 3.");
assert.deepEqual([data[KEY].sampleseller.complete, data[KEY].sampleseller.stoppedReason], [false, "The page lists 4 offers, KAIKATA could read 3."]);
assert.equal((await load(3)).stoppedReason, null);
assert.deepEqual([data[KEY].sampleseller.complete, data[KEY].sampleseller.stoppedReason], [true, null], "all announced offers read");

const rejected = await capture({ parser, mode: "page", pageUrl: url, html: "<h1>Challenge</h1>", fetchPage: forbiddenFetch, storage, now });
assert.equal(rejected.ok, false);
assert.equal(fetches, 0);

// The content script registers a handler on load. Requests start only after a panel message.
let listener = null;
let contentFetches = 0;
const content = {
  URL, location: { href: url }, document: { documentElement: { outerHTML: html } },
  CartforgeWantsParser: parser, CartforgeStockCapture: sandbox.CartforgeStockCapture,
  fetch: () => { contentFetches += 1; throw new Error("Unexpected request"); },
  chrome: { storage: { local: storage }, runtime: { onMessage: { addListener: (fn) => { listener = fn; } } } }
};
vm.createContext(content);
for (const file of ["cartforge-language.js", "cartforge-access.js", "stock-capture-content.js"]) vm.runInContext(await readFile(new URL(file, root), "utf8"), content);
assert.equal(typeof listener, "function");
assert.equal(contentFetches, 0, "loading the content script never starts a fetch");
assert.equal(listener({ type: "other" }, {}, () => {}), false);
const reply = await new Promise((resolve) => {
  assert.equal(listener({ type: "KAIKATA_CAPTURE_WANTS_STOCK", mode: "page" }, {}, resolve), true);
});
assert.equal(reply.ok, true);
assert.equal(contentFetches, 0);

{ // Stock of other sellers that nothing can use any more goes when new stock is stored.
  const day = 86400000, old = (ms) => ({ sellerName: "x", offers: [{}], capturedAt: new Date(now - ms).toISOString() });
  const memory = { [KEY]: { today: old(day / 2), yesterday: old(1.5 * day), week: old(7 * day), gone: old(7 * day + 1), later: old(-day), broken: { offers: [] }, sampleseller: old(400 * day) } };
  const before = structuredClone(memory[KEY]);
  const area = { get: async (key) => ({ [key]: structuredClone(memory[key]) }), set: async (value) => Object.assign(memory, value) };
  assert.equal((await capture({ parser, mode: "page", pageUrl: url, html, fetchPage: forbiddenFetch, storage: area, now })).ok, true);
  assert.deepEqual(Object.keys(memory[KEY]).sort(), ["later", "sampleseller", "today", "week", "yesterday"]);
  assert.deepEqual(memory[KEY].week, before.week, "what stays is not changed");
  assert.equal(memory[KEY].sampleseller.offers.length, 3);
  // A write that fails deletes nothing.
  const kept = JSON.stringify(memory[KEY]);
  await assert.rejects(capture({ parser, mode: "page", pageUrl: url, html, fetchPage: forbiddenFetch, now: now + 30 * day,
    storage: { ...area, set: async () => { throw new Error("quota"); } } }), /quota/);
  assert.equal(JSON.stringify(memory[KEY]), kept);
}

console.log("✓ stock-capture: manual page/full capture, merge, sequential walk, no automatic requests");
