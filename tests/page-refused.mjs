// Cardmarket refuses a page: KAIKATA names the reason, asks nothing again before a page opened normally, and rests
// for an hour when it is refused once more.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const read = (name) => readFile(new URL(`../extension/${name}`, import.meta.url), "utf8");
const box = { URL };
for (const name of ["cartforge-access.js", "cartforge-wants-parser.js", "cartforge-stock-capture.js", "cartforge-stock-sync.js"]) vm.runInNewContext(await read(name), box);
const access = box.CartforgeAccess, plain = (value) => JSON.parse(JSON.stringify(value));
const answer = (status, { header = "", body = "" } = {}) => ({ status, url: "", headers: { get: (name) => (name === "cf-mitigated" ? header || null : null) }, clone() { return this; }, text: async () => body });

assert.equal(await access.refusalOf(answer(403, { header: "challenge" })), "check");
assert.equal(await access.refusalOf(answer(200, { header: "challenge" })), "check", "the header decides, whatever the status");
assert.equal(await access.refusalOf(answer(403, { body: "<title>Just a moment...</title>" })), "check");
assert.equal(await access.refusalOf(answer(403, { body: "Sorry, you have been blocked. challenge-platform" })), "blocked");
assert.equal(await access.refusalOf(answer(403)), "unknown");
for (const status of [200, 404, 429]) assert.equal(await access.refusalOf(answer(status, { body: "captcha" })), "", String(status));

const store = { data: {}, get: async (key) => ({ [key]: store.data[key] }), set: async (value) => { Object.assign(store.data, value); }, remove: async (key) => { delete store.data[key]; } };
const seller = "https://www.cardmarket.com/en/Magic/Users/Seller01/Offers/Singles?sortBy=name_asc&idWantslist=90000001";
const stockPage = `<html><body><h1>Seller's Articles on My Wants List</h1><span>1 Hits</span><span>Page 1 of 1</span><div class="article-row" id="stockRow1">
  <div class="col-sellerProductInfo"><a href="/en/Magic/Products/Singles/Test/Card-1">Card 1</a></div><div class="col-offer"><span class="color-primary">1,00 €</span><span class="item-count">1</span></div></div></body></html>`;
let requests = 0, next = answer(403, { header: "challenge" }), clock = Date.now();
class Clock extends Date { constructor(...args) { super(...(args.length ? args : [clock])); } static now() { return clock; } }

// A Cardmarket tab is loaded: real = its header has the link to the cart, a check page has none.
async function openTab(real) {
  let listener;
  vm.runInNewContext(await read("stock-sync-content.js"), {
    ...box, AbortController, setTimeout, clearTimeout, Date: Clock, CartforgeAccess: { ...access, createReader: (options) => access.createReader({ ...options, now: () => clock }), pageOpened: (options) => access.pageOpened({ ...options, now: clock }) },
    document: { querySelector: (selector) => (real && selector.includes("ShoppingCart") ? {} : null) },
    chrome: { storage: { local: store }, runtime: { onMessage: { addListener: (fn) => { listener = fn; } }, sendMessage: async () => {} } },
    fetch: async (url) => { requests += 1; return { ...next, url }; }
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  return () => new Promise((resolve) => listener({ type: "KAIKATA_SYNC_SELLER_STOCK", tabId: 1, runId: `run-${requests}`, maxPages: 5,
    targets: ["Seller01", "Seller02"].map((sellerName) => ({ sellerName, wantsListId: "90000001", url: seller.replace("Seller01", sellerName) })) }, {}, resolve)).then(async (result) => {
    await new Promise((done) => setTimeout(done, 5)); // the lock is released after the answer
    return plain(result);
  });
}

let press = await openTab(true);
assert.equal(requests, 0, "opening a page sends nothing");
let result = await press();
assert.equal(requests, 1, "the run stops at the first refused page");
assert.match(result.stoppedReason, /^Cardmarket asked for a security check \(HTTP 403\)\. Open the page and finish a check if one appears\./);
assert.deepEqual([result.refused.kind, result.refused.url.startsWith("https://www.cardmarket.com/en/Magic/Users/Seller01/")], ["check", true]);

result = await press();
assert.deepEqual([requests, result.code, result.ok], [1, "refused", false], "pressed again at once: nothing is sent");
clock += 60_000;
press = await openTab(false);
assert.equal((await press()).code, "refused", "a check page is not a page that opened");
press = await openTab(true);
result = await press();
assert.equal(requests, 2, "after a page opened normally one request goes out");
assert.match(result.stoppedReason, /did so again although its pages open for you, so KAIKATA waits until \d\d:\d\d.*Capture this page only/);
clock += 60_000;
press = await openTab(true);
assert.equal((await press()).code, "refused", "refused twice: opening a page does not lift the rest");
clock += access.REST_MS;
next = answer(200, { body: stockPage });
result = await press();
assert.equal(result.refused, undefined);
assert.equal(result.completedSellers >= 1 && requests > 2, true);
assert.equal(store.data[access.KEY], undefined, "a page that came through ends it");
console.log("✓ page-refused: a refusal is named, never repeated, and ends with a page that opens");
