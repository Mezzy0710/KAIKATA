import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const extension = new URL("../extension/", import.meta.url);
const fixture = await readFile(new URL("./fixtures/wants-page-sample.html", import.meta.url), "utf8");
const sandbox = { URL };
for (const file of ["cartforge-wants-parser.js", "cartforge-stock-capture.js", "cartforge-stock-sync.js", "cartforge-access.js"]) {
  vm.runInNewContext(await readFile(new URL(file, extension), "utf8"), sandbox);
}
const parser = sandbox.CartforgeWantsParser;
const capture = sandbox.CartforgeStockCapture;
const sync = sandbox.CartforgeStockSync;
const access = sandbox.CartforgeAccess;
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
    set: async value => Object.assign(data, value),
    remove: async key => { delete data[key]; }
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

  const partialRetry = await sync.run({ parser, capture, targets: [target("Seller01")], maxPages: 40,
    fetchPage: site({ totalPages: 2, hits: 60 }).fetchPage, sleep: async () => {}, storage: store, now: now + 1000 });
  assert.equal(partialRetry.cachedSellers, 0, "budget-truncated capture is not reused");
  assert.equal(partialRetry.pagesFetched, 2, "partial capture is fetched again");
  store.data.cartforgeCandidatesV1.seller01 = { ...store.data.cartforgeCandidatesV1.seller01, complete: true };
  const completeCached = await sync.run({ parser, capture, targets: [target("Seller01")], maxPages: 40,
    fetchPage: () => { throw new Error("complete capture should be reused"); }, sleep: async () => {}, storage: store, now: now + 2000 });
  assert.equal(completeCached.cachedSellers, 1);
  store.data.cartforgeCandidatesV1.seller01 = { ...store.data.cartforgeCandidatesV1.seller01, complete: false, hits: 0 };
  const zeroHitsCached = await sync.run({ parser, capture, targets: [target("Seller01")], maxPages: 40,
    fetchPage: () => { throw new Error("zero-hit capture should be reused"); }, sleep: async () => {}, storage: store, now: now + 3000 });
  assert.equal(zeroHitsCached.cachedSellers, 1);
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
  const fake = site({ totalPages: 80, hits: 500 });
  const result = await sync.run({ parser, capture, targets: [target("Seller01"), target("Seller02")], maxPages: 199,
    fetchPage: fake.fetchPage, sleep: async () => {}, random: () => 0, storage: store, now });
  assert.equal(result.pageBudget, 100, "caller cannot raise the fixed 100-page maximum");
  assert.equal(result.pagesFetched, 100);
  assert.equal(fake.requests.length, 100);
  assert.equal(fake.maxInFlight(), 1);
  assert.equal(result.stoppedReason, "One check reads at most 100 pages. 2 sellers are not finished, with 60 more pages.");
}

// A page that announces 5 offers of which 4 can be read is partial for that reason, not for the budget.
{
  const store = storageWith();
  const sellerPage = ids => async url => ({ status: 200, url, text: async () => makeHtml(1, 1, ids, 5) });
  const result = await sync.run({ parser, capture, targets: [target("Seller01")], maxPages: 40,
    fetchPage: sellerPage([11, 12, 13, 14]), sleep: async () => {}, storage: store, now });
  assert.equal(result.pagesFetched, 1);
  assert.equal(result.partialSellers.length, 1);
  assert.equal(result.partialSellers[0].stoppedReason, "The page lists 5 offers, KAIKATA could read 4.");
  assert.equal(result.stoppedReason, null, "every page was read, so the check did not stop early");
  assert.doesNotMatch(JSON.stringify(result), /budget left|allowance/i);
  const saved = store.data.cartforgeCandidatesV1.seller01;
  assert.deepEqual([saved.complete, saved.stoppedReason, saved.offers.length], [false, "The page lists 5 offers, KAIKATA could read 4.", 4]);

  // Read again with all 5: complete, and the old reason is gone.
  await sync.run({ parser, capture, targets: [target("Seller01")], maxPages: 40,
    fetchPage: sellerPage([11, 12, 13, 14, 15]), sleep: async () => {}, storage: store, now });
  assert.deepEqual([store.data.cartforgeCandidatesV1.seller01.complete, store.data.cartforgeCandidatesV1.seller01.stoppedReason], [true, null]);
}

// The budget is named only for the sellers it really cut short.
{
  const store = storageWith();
  const result = await sync.run({ parser, capture, targets: [target("Seller01"), target("Seller02")], maxPages: 2,
    fetchPage: async url => ({ status: 200, url, text: async () => /Seller01/.test(url) ? makeHtml(1, 1, [11, 12], 3) : makeHtml(1, 4, [21, 22, 23], 12) }),
    sleep: async () => {}, storage: store, now });
  assert.equal(result.partialSellers.length, 2);
  assert.equal(result.stoppedReason, "One check reads at most 2 pages. 1 seller is not finished, with 3 more pages.");
  assert.match(store.data.cartforgeCandidatesV1.seller01.stoppedReason, /lists 3 offers, KAIKATA could read 2/);
  assert.match(store.data.cartforgeCandidatesV1.seller02.stoppedReason, /1-page limit \(4 pages\)/);
}

// Pages that some sellers do not need finish the ones that were cut short, from where they stopped.
{
  const store = storageWith(), waits = [], requests = [], progress = [];
  const pagesOf = { Seller01: 6, Seller02: 1, Seller03: 1, Seller04: 9 };
  const nameOf = url => new URL(url).pathname.split("/")[4];
  const result = await sync.run({ parser, capture, targets: Object.keys(pagesOf).map(name => target(name)), maxPages: 14,
    fetchPage: async url => {
      const name = nameOf(url), page = Number(new URL(url).searchParams.get("site")), base = Number(name.slice(-1)) * 1000 + page * 10;
      requests.push(`${name}/${page}`);
      return { status: 200, url, text: async () => makeHtml(page, pagesOf[name], [base + 1, base + 2], pagesOf[name] * 2) };
    },
    sleep: async ms => waits.push(ms), storage: store, now, onProgress: item => progress.push(item) });
  const saved = store.data.cartforgeCandidatesV1;
  // Shares: 3 of 14, 1, 1, then the 9 that are left; so the last one is whole. Nobody is left out.
  assert.deepEqual(requests, ["Seller01/1", "Seller01/2", "Seller01/3", "Seller02/1", "Seller03/1", ...Array.from({ length: 9 }, (_, index) => `Seller04/${index + 1}`)]);
  assert.deepEqual([result.sellersLeft, result.pagesLeft, saved.seller04.complete], [1, 3, true]);
  assert.equal(waits.length, 13);
  requests.length = 0; waits.length = 0; progress.length = 0; pagesOf.Seller04 = 2;
  const store2 = storageWith();
  const second = await sync.run({ parser, capture, targets: Object.keys(pagesOf).map(name => target(name)), maxPages: 14,
    fetchPage: async url => {
      const name = nameOf(url), page = Number(new URL(url).searchParams.get("site")), base = Number(name.slice(-1)) * 1000 + page * 10;
      requests.push(`${name}/${page}`);
      return { status: 200, url, text: async () => makeHtml(page, pagesOf[name], [base + 1, base + 2], pagesOf[name] * 2) };
    },
    sleep: async ms => waits.push(ms), storage: store2, now, onProgress: item => progress.push(item) });
  assert.deepEqual(requests.slice(-3), ["Seller01/4", "Seller01/5", "Seller01/6"]);
  assert.deepEqual([second.pagesFetched, second.offersSaved, second.completedSellers, second.partialSellers.length, second.stoppedReason], [10, 20, 4, 0, null]);
  assert.deepEqual([store2.data.cartforgeCandidatesV1.seller01.complete, store2.data.cartforgeCandidatesV1.seller01.offers.length], [true, 12]);
  assert.equal(waits.length, 9, "one pause between any two requests");
  assert.deepEqual(progress.filter(item => item.phase === "page").map(item => item.pagesFetched), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
}

// More sellers than pages: the ones that got no page are counted.
{
  const store = storageWith(), fake = site({ totalPages: 1 });
  const result = await sync.run({ parser, capture, targets: ["Seller01", "Seller02", "Seller03"].map(name => target(name)), maxPages: 2,
    fetchPage: fake.fetchPage, sleep: async () => {}, storage: store, now });
  assert.deepEqual([result.sellersLeft, result.skippedSellers], [1, 1]);
  assert.match(result.stoppedReason, /1 seller is not finished, with at least 1 more page\.$/);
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
    CartforgeStockSync: sync, CartforgeAccess: access, document: { querySelector: () => null },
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
    assert.equal(listener({ type: "KAIKATA_SYNC_SELLER_STOCK", tabId: 99, runId: "content-1", targets: [target("Seller01")], maxPages: 40 }, { id: "extension-id" }, resolve), true);
  });
  assert.equal(response.ok, true);
  assert.equal(response.offersSaved, 3);
  assert.equal(fetches, 1);
  assert.ok(progress.some(message => message.type === "KAIKATA_SELLER_STOCK_SYNC_PROGRESS"));
}

// Panel messages identify their target tab explicitly; the extension-page sender has no tab.
{
  const store = storageWith();
  let listener;
  let fetches = 0;
  const content = {
    URL, AbortController, setTimeout, clearTimeout,
    CartforgeWantsParser: parser, CartforgeStockCapture: capture, CartforgeStockSync: sync, CartforgeAccess: access, document: { querySelector: () => null },
    chrome: {
      storage: { local: store },
      runtime: { onMessage: { addListener: fn => { listener = fn; } }, sendMessage: async () => {} }
    },
    fetch: async url => { fetches += 1; return { status: 200, url, text: async () => makeHtml(1, 1, [1, 2, 3], 3) }; }
  };
  vm.runInNewContext(await readFile(new URL("stock-sync-content.js", extension), "utf8"), content);
  const response = await new Promise(resolve => {
    assert.equal(listener({ type: "KAIKATA_SYNC_SELLER_STOCK", runId: "missing-tab", targets: [target("Seller01")], maxPages: 40 }, { id: "extension-id" }, resolve), false);
  });
  assert.equal(response.code, "no-tab");
  assert.equal(fetches, 0, "a missing tabId refuses the run before any request");
}

// Storage lock refuses another tab, stale locks can be taken over, and heartbeat writes
// accompany every requested page before the credentialed GET.
{
  async function runContentWith(initialLock, tabId = 501) {
    const store = storageWith(initialLock ? { cartforgeSellerStockSyncLockV1: initialLock } : {});
    const writes = [];
    const originalSet = store.set;
    store.set = async value => { writes.push(structuredClone(value)); await originalSet(value); };
    let listener;
    let fetches = 0;
    const content = {
      URL, AbortController, setTimeout, clearTimeout,
      CartforgeWantsParser: parser, CartforgeStockCapture: capture, CartforgeStockSync: sync, CartforgeAccess: access, document: { querySelector: () => null },
      chrome: {
        storage: { local: store },
        runtime: { onMessage: { addListener: fn => { listener = fn; } }, sendMessage: async () => {} }
      },
      fetch: async url => { fetches += 1; return { status: 200, url, text: async () => makeHtml(1, 1, [1, 2, 3], 3) }; }
    };
    vm.runInNewContext(await readFile(new URL("stock-sync-content.js", extension), "utf8"), content);
    const response = await new Promise(resolve => listener({ type: "KAIKATA_SYNC_SELLER_STOCK", tabId, runId: "lock-test", targets: [target("Seller01")], maxPages: 40 }, { id: "extension-id" }, resolve));
    return { response, writes, store, fetches };
  }
  const live = await runContentWith({ runId: "existing", tabId: 7, startedAt: Date.now(), heartbeatAt: Date.now() });
  assert.equal(live.response.code, "busy");
  assert.equal(live.fetches, 0, "live lock refuses all new page requests");
  const stale = await runContentWith({ runId: "stale", tabId: 7, startedAt: Date.now() - 70_000, heartbeatAt: Date.now() - 61_000 });
  assert.equal(stale.response.ok, true, "stale lock is taken over");
  assert.equal(stale.fetches, 1);
  const pageLockWrites = stale.writes.filter(value => value.cartforgeSellerStockSyncLockV1?.runId === "lock-test");
  assert.ok(pageLockWrites.length >= 2, "lock is written on start and heartbeated before the page request");
  assert.equal(pageLockWrites.at(-1).cartforgeSellerStockSyncLockV1.tabId, 501);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(stale.store.data.cartforgeSellerStockSyncLockV1, undefined, "completed owner releases its lock");
}

// Manual stock capture also refuses to overlap a live multi-seller run in another tab.
{
  const store = storageWith({ cartforgeSellerStockSyncLockV1: { runId: "active", tabId: 88, startedAt: Date.now(), heartbeatAt: Date.now() } });
  let listener;
  const content = {
    CartforgeWantsParser: parser, CartforgeStockCapture: capture, CartforgeAccess: access,
    chrome: { storage: { local: store }, runtime: { onMessage: { addListener: fn => { listener = fn; } } } },
    location: { href: "https://www.cardmarket.com/en/Magic/Users/Seller01/Offers/Singles?idWantslist=90000001" },
    document: { documentElement: { outerHTML: "" } },
    fetch: async () => { throw new Error("must not fetch while the sync lock is live"); },
    setTimeout
  };
  vm.createContext(content);
  for (const file of ["cartforge-language.js", "stock-capture-content.js"]) vm.runInContext(await readFile(new URL(file, extension), "utf8"), content);
  const response = await new Promise(resolve => listener({ type: "KAIKATA_CAPTURE_WANTS_STOCK", mode: "full" }, {}, resolve));
  assert.equal(response.code, "busy");
  assert.match(response.error, /Stock check running/);
}

// The all-pages injection is limited to Magic game paths, excludes checkout only, and
// the wants parser is declared only once to avoid duplicate initialization.
{
  const manifest = JSON.parse(await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  const allPages = manifest.content_scripts[0];
  assert.ok(allPages.matches.every(pattern => /\/\*\/Magic(\/\*|\?\*)?$/.test(pattern)));
  assert.ok(!allPages.exclude_matches.some(pattern => /ShoppingCart\*/.test(pattern) && !/ShoppingCart\/Checkout/.test(pattern)), "stock sync stays available on the cart page");
  assert.ok(allPages.exclude_matches.some(pattern => /ShoppingCart\/Checkout\*/.test(pattern)));
  assert.ok(allPages.exclude_matches.some(pattern => /Checkout\*/.test(pattern)));
  const cartScripts = manifest.content_scripts.find(entry => entry.js.includes("content-script.js"));
  assert.ok(cartScripts.exclude_matches.every(pattern => /ShoppingCart\/Checkout\*/.test(pattern)));
  assert.equal(manifest.content_scripts.flatMap(entry => entry.js).filter(file => file === "cartforge-wants-parser.js").length, 1);
}

console.log("✓ stock-sync: simulated sequential requests, shared budget, cache, cancellation, 429 stop and validated partial results");
