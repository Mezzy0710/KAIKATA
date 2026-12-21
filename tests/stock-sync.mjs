import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const extension = new URL("../extension/", import.meta.url);
const fixture = await readFile(new URL("./fixtures/wants-page-sample.html", import.meta.url), "utf8");
const sandbox = { URL };
for (const file of ["cartforge-wants-parser.js", "cartforge-stock-capture.js", "cartforge-stock-sync.js"]) {
  vm.runInNewContext(await readFile(new URL(file, extension), "utf8"), sandbox);
}
const parser = sandbox.CartforgeWantsParser;
const capture = sandbox.CartforgeStockCapture;
const sync = sandbox.CartforgeStockSync;
const now = Date.parse("2026-12-21T18:00:00Z");

function makeHtml(page, totalPages, ids, hits = 10) {
  const rows = ids.map(id => `<div class="article-row" id="stockRow${id}">
    <div class="col-sellerProductInfo"><a href="/en/Magic/Products/Singles/Test/Card-${id}">Card ${id}</a></div>
    <div class="col-offer"><span class="color-primary">1,00 €</span><span class="item-count">1</span></div>
  </div>`).join("");
  return `<html><body><h1>Seller's Articles on My Wants List</h1><span>${hits} Hits</span><span>Page ${page} of ${totalPages}</span>${rows}</body></html>`;
}

function storageWith(initial = {}) {
  const data = structuredClone(initial);
  return {
    data,
    get: async key => ({ [key]: data[key] }),
    set: async value => Object.assign(data, value)
  };
}

function target(sellerName, wantsListId = "90000001") {
  return {
    sellerName,
    wantsListId,
    url: `https://www.cardmarket.com/en/Magic/Users/${encodeURIComponent(sellerName)}/Offers/Singles?sortBy=name_asc&idWantslist=${wantsListId}`
  };
}

function site({ totalPages = 2, fail = null, hits = totalPages * 3 }) {
  const requests = [];
  const waits = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fetchPage = async url => {
    requests.push(url);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      const page = Number(new URL(url).searchParams.get("site"));
      if (fail?.(url, page)) return { status: fail(url, page), url, text: async () => "blocked" };
      const offset = /Users\/Seller02\//.test(url) ? 100 : 0;
      const ids = page <= totalPages ? [offset + page * 10 + 1, offset + page * 10 + 2, offset + page * 10 + 3] : [];
      return { status: 200, url, text: async () => makeHtml(page, totalPages, ids, hits) };
    } finally { inFlight -= 1; }
  };
  return { requests, waits, maxInFlight: () => maxInFlight, fetchPage, sleep: async ms => waits.push(ms) };
}

// Two sellers share one three-page budget. Both receive a request; pages stay sequential,
// and the inter-seller plus intra-seller waits are each within 2–4 seconds.
{
  const store = storageWith();
  const fake = site({ totalPages: 2, hits: 60 });
  const progress = [];
  const result = await sync.run({
    parser, capture, targets: [target("Seller01"), target("Seller02")], maxPages: 3,
    fetchPage: fake.fetchPage, sleep: fake.sleep, random: () => 0.99999, storage: store, now,
    onProgress: item => progress.push(item)
  });
  assert.equal(result.ok, true);
  assert.equal(result.pagesFetched, 3);
  assert.equal(result.completedSellers, 2);
  assert.equal(result.offersSaved, 9);
  assert.equal(result.partialSellers.length, 2, "budget-limited seller captures are marked partial");
  assert.equal(fake.requests.length, 3);
  assert.equal(fake.maxInFlight(), 1, "requests never overlap");
  assert.equal(fake.waits.length, 2, "two pauses cover the seller boundary and second page");
  assert.ok(fake.waits.every(ms => ms >= 2000 && ms <= 4000));
  assert.ok(progress.some(item => item.phase === "page"));
  assert.ok(progress.some(item => item.phase === "finished"));
  assert.equal(store.data.cartforgeCandidatesV1.seller01.offers.length, 3);
  assert.equal(store.data.cartforgeCandidatesV1.seller02.offers.length, 6);
  assert.equal(store.data.cartforgeCandidatesV1.seller01.wantsListId, "90000001");

  const cached = await sync.run({ parser, capture, targets: [target("Seller01")], maxPages: 40,
    fetchPage: () => { throw new Error("fresh capture should be reused"); }, sleep: async () => {}, storage: store, now: now + 1000 });
  assert.equal(cached.cachedSellers, 1);
  assert.equal(cached.pagesFetched, 0);
}

// Rate limits stop the whole run immediately, while already parsed offers remain stored.
{
  const store = storageWith();
  const fake = site({ totalPages: 3, fail: (_url, page) => page === 2 ? 429 : null });
  const result = await sync.run({ parser, capture, targets: [target("Seller01"), target("Seller02")], maxPages: 40,
    fetchPage: fake.fetchPage, sleep: async () => {}, storage: store, now });
  assert.match(result.stoppedReason, /429/);
  assert.equal(fake.requests.length, 2, "no seller request follows the 429");
  assert.equal(result.pagesFetched, 1);
  assert.equal(store.data.cartforgeCandidatesV1.seller01.offers.length, 3, "partial results survive the stop");
  assert.equal(store.data.cartforgeCandidatesV1.seller02, undefined);
}

for (const mode of ["login", "challenge"]) {
  const store = storageWith();
  const requests = [];
  const result = await sync.run({ parser, capture, targets: [target("Seller01"), target("Seller02")], maxPages: 40,
    fetchPage: async url => {
      requests.push(url);
      return mode === "login"
        ? { status: 200, url: "https://www.cardmarket.com/en/Login", text: async () => "<h1>Log in</h1>" }
        : { status: 200, url, text: async () => "<html><body><h1>Checking your browser...</h1></body></html>" };
    },
    sleep: async () => {}, storage: store, now });
  assert.equal(requests.length, 1, `${mode} stops before another seller page is requested`);
  assert.match(result.stoppedReason, mode === "login" ? /login/i : /check or error page/i);
}

// Cancellation during a delay prevents the next request and retains page one.
{
  const store = storageWith();
  const fake = site({ totalPages: 3 });
  let cancelled = false;
  const result = await sync.run({ parser, capture, targets: [target("Seller01")], maxPages: 40,
    fetchPage: fake.fetchPage, sleep: async () => { cancelled = true; }, storage: store, now,
    isCancelled: () => cancelled });
  assert.equal(result.cancelled, true);
  assert.match(result.stoppedReason, /Stopped by you/);
  assert.equal(fake.requests.length, 1);
  assert.equal(store.data.cartforgeCandidatesV1.seller01.offers.length, 3);
}

// The cap applies to the whole multi-seller run, not once per seller.
{
  const store = storageWith();
  const fake = site({ totalPages: 50, hits: 500 });
  const result = await sync.run({ parser, capture, targets: [target("Seller01"), target("Seller02")], maxPages: 99,
    fetchPage: fake.fetchPage, sleep: async () => {}, random: () => 0, storage: store, now });
  assert.equal(result.pageBudget, 40, "caller cannot raise the fixed 40-page maximum");
  assert.equal(result.pagesFetched, 40);
  assert.equal(fake.requests.length, 40);
  assert.equal(fake.maxInFlight(), 1);
  assert.match(result.stoppedReason, /partial captures/);
}

// Invalid domains, list mismatches and unvalidated stock rows never enter the candidate store.
assert.equal(sync.validTarget({ ...target("Seller01"), url: target("Seller01").url.replace("www.cardmarket.com", "evil-cardmarket.com") }).ok, false);
assert.equal(sync.validTarget({ ...target("Seller01"), wantsListId: "90000002" }).ok, false);
const validated = sync.validatedOffers([
  { idArticle: "1", sellerName: "Seller01", wantsListId: "90000001", cardName: "Island", price: 1, available: 2 },
  { idArticle: "2", sellerName: "Seller02", wantsListId: "90000001", cardName: "Island", price: 1, available: 2 },
  { idArticle: "3", sellerName: "Seller01", wantsListId: "90000001", cardName: "Island", price: null, available: 1 },
  { idArticle: "4", sellerName: "Seller01", wantsListId: "90000001", cardName: "Island", price: 1, available: 1, stockUnknown: true }
], target("Seller01"));
assert.equal(validated.offers.length, 1);
assert.equal(validated.rejected, 3);

// The content script performs no request at load and owns the explicit panel command.
{
  const store = storageWith();
  const progress = [];
  let listener = null;
  let fetches = 0;
  const content = {
    URL, AbortController, setTimeout, clearTimeout,
    CartforgeWantsParser: parser,
    CartforgeStockCapture: capture,
    CartforgeStockSync: sync,
    chrome: {
      storage: { local: store },
      runtime: {
        onMessage: { addListener: fn => { listener = fn; } },
        sendMessage: async message => { progress.push(message); }
      }
    },
    fetch: async url => {
      fetches += 1;
      return { status: 200, url, text: async () => makeHtml(1, 1, [1, 2, 3], 3) };
    }
  };
  vm.runInNewContext(await readFile(new URL("stock-sync-content.js", extension), "utf8"), content);
  assert.equal(fetches, 0, "loading the content script does not start requests");
  assert.equal(listener({ type: "other" }, {}, () => {}), false);
  const response = await new Promise(resolve => {
    assert.equal(listener({ type: "KAIKATA_SYNC_SELLER_STOCK", runId: "content-1", targets: [target("Seller01")], maxPages: 40 }, {}, resolve), true);
  });
  assert.equal(response.ok, true);
  assert.equal(response.offersSaved, 3);
  assert.equal(fetches, 1);
  assert.ok(progress.some(message => message.type === "KAIKATA_SELLER_STOCK_SYNC_PROGRESS"));
}

console.log("✓ stock-sync: simulated sequential requests, shared budget, cache, cancellation, 429 stop and validated partial results");
