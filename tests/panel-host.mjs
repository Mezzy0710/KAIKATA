// The side panel's view of the extension host: surface marker, active page, reading the cart
// in place (backlog S1.1, S3.2). Uses a fake chrome; no browser.
import assert from "node:assert/strict";
import { createExtensionHost, createWebHost, detectSurface, READ_CART_MESSAGE, CHECK_CART_MESSAGE, CAPTURE_WANTS_STOCK_MESSAGE, SYNC_SELLER_STOCK_MESSAGE, CANCEL_SELLER_STOCK_SYNC_MESSAGE, SELLER_STOCK_SYNC_LOCK_KEY, sellerStockChannelError } from "../src/host.mjs";

assert.equal(detectSurface({ querySelector: () => ({ getAttribute: () => "panel" }) }), "panel");
assert.equal(detectSurface({ querySelector: () => null }), "tab");
assert.equal(detectSurface(undefined), "tab");
assert.equal(sellerStockChannelError(), "Reload this Cardmarket tab once so KAIKATA can run the sync.");
assert.match(sellerStockChannelError({ url: "https://www.cardmarket.com/en/Magic/Cards/Sol-Ring" }), /^Reload this Cardmarket tab once/);
assert.match(sellerStockChannelError({ url: "https://www.cardmarket.com/en/Pokemon" }), /^KAIKATA cannot read from this Cardmarket page\. Open a Magic page/, "a reload would change nothing there");
assert.equal(sellerStockChannelError({ reached: true, savedSellerCount: 3 }), "The Cardmarket tab was navigated or closed. 3 sellers were saved.");

function fakeChrome({ tabs = [], sendMessage } = {}) {
  const listeners = { activated: new Set(), updated: new Set() };
  return {
    listeners,
    storage: { local: {}, onChanged: { addListener() {}, removeListener() {} } },
    runtime: { sendMessage: sendMessage || (async () => ({ ok: true })) },
    tabs: {
      query: async (query) => {
        assert.deepEqual(query, { active: true, lastFocusedWindow: true });
        return tabs;
      },
      sendMessage: async (tabId, message) => sendMessage(tabId, message),
      onActivated: { addListener: (fn) => listeners.activated.add(fn), removeListener: (fn) => listeners.activated.delete(fn) },
      onUpdated: { addListener: (fn) => listeners.updated.add(fn), removeListener: (fn) => listeners.updated.delete(fn) }
    }
  };
}

// Active page: url only for permitted hosts; no tab → empty.
{
  const host = createExtensionHost({ chrome: fakeChrome({ tabs: [{ id: 7, url: "https://www.cardmarket.com/en/Magic/ShoppingCart" }] }), surface: "panel" });
  assert.equal(host.surface, "panel");
  assert.deepEqual(await host.getActivePage(), { tabId: 7, url: "https://www.cardmarket.com/en/Magic/ShoppingCart" });
  const none = createExtensionHost({ chrome: fakeChrome({ tabs: [] }) });
  assert.deepEqual(await none.getActivePage(), { tabId: null, url: "" });
  assert.equal((await none.readActiveCart()).code, "no-tab");
}

// Read cart: the content script's answer is passed through unchanged.
{
  const payload = { sellers: [{ sellerName: "Seller01", items: [{}] }] };
  const seen = [];
  const chrome = fakeChrome({
    tabs: [{ id: 3, url: "https://www.cardmarket.com/en/Magic/ShoppingCart" }],
    sendMessage: async (tabId, message) => { seen.push([tabId, message]); return { ok: true, payload }; }
  });
  const result = await createExtensionHost({ chrome }).readActiveCart();
  assert.deepEqual(result, { ok: true, payload });
  assert.deepEqual(seen, [[3, { type: READ_CART_MESSAGE }]]);
  assert.equal(READ_CART_MESSAGE, "KAIKATA_READ_CART", "same type as content-script.js");
}

// Check: the plan goes to the open cart page, which compares it with its own rows.
{
  const seen = [], plan = { optimizationSessionId: "s", rows: [] };
  const answer = { ok: true, progress: { sessionId: "s", rows: [] } };
  const chrome = fakeChrome({ tabs: [{ id: 3, url: "https://www.cardmarket.com/en/Magic/ShoppingCart" }], sendMessage: async (tabId, message) => { seen.push([tabId, message]); return answer; } });
  assert.deepEqual(await createExtensionHost({ chrome }).checkActiveCart(plan), answer);
  assert.deepEqual(seen, [[3, { type: CHECK_CART_MESSAGE, plan }]]);
  const silent = fakeChrome({ tabs: [{ id: 3, url: "u" }], sendMessage: async () => { throw new Error("Receiving end does not exist."); } });
  assert.equal((await createExtensionHost({ chrome: silent }).checkActiveCart(plan)).code, "no-script");
}

// Stock capture is a panel click sent to the active seller tab, never a panel fetch.
{
  const seen = [];
  const url = "https://www.cardmarket.com/en/Magic/Users/Seller01/Offers/Singles?idWantslist=90000001";
  const chrome = fakeChrome({ tabs: [{ id: 8, url }], sendMessage: async (tabId, message) => {
    seen.push([tabId, message]);
    return { ok: true, offerCount: 3 };
  } });
  assert.deepEqual(await createExtensionHost({ chrome }).captureActiveSellerStock("page"), { ok: true, offerCount: 3 });
  assert.deepEqual(seen, [[8, { type: CAPTURE_WANTS_STOCK_MESSAGE, mode: "page" }]]);
  assert.equal(CAPTURE_WANTS_STOCK_MESSAGE, "KAIKATA_CAPTURE_WANTS_STOCK");
  const wrong = fakeChrome({ tabs: [{ id: 8, url: "https://www.cardmarket.com/en/Magic/ShoppingCart" }], sendMessage: () => { throw new Error("must not send"); } });
  assert.equal((await createExtensionHost({ chrome: wrong }).captureActiveSellerStock()).code, "wrong-page");
}

// Automated sync sends the plan to an open Cardmarket tab's content script; the panel does no fetch.
{
  const seen = [];
  const page = { tabId: 11, url: "https://www.cardmarket.com/en/Magic/ShoppingCart" };
  const chrome = fakeChrome({ tabs: [page], sendMessage: async (tabId, message) => {
    seen.push([tabId, message]);
    return { ok: true, pagesFetched: 4, offersSaved: 8 };
  } });
  const host = createExtensionHost({ chrome });
  const targets = [{ sellerName: "Seller01", wantsListId: "90000001", url: "https://www.cardmarket.com/en/Magic/Users/Seller01/Offers/Singles?sortBy=name_asc&idWantslist=90000001" }];
  assert.deepEqual(await host.runSellerStockSync({ page, runId: "sync-1", targets, maxPages: 40 }), { ok: true, pagesFetched: 4, offersSaved: 8 });
  assert.deepEqual(seen, [[11, { type: SYNC_SELLER_STOCK_MESSAGE, tabId: 11, runId: "sync-1", targets, maxPages: 40 }]]);
  assert.deepEqual(await host.cancelSellerStockSync({ tabId: 11, runId: "sync-1" }), { ok: true, pagesFetched: 4, offersSaved: 8 });
  assert.deepEqual(seen[1], [11, { type: CANCEL_SELLER_STOCK_SYNC_MESSAGE, runId: "sync-1" }]);
  const wrong = fakeChrome({ tabs: [{ id: 12, url: "https://example.com" }], sendMessage: () => { throw new Error("must not send"); } });
  assert.equal((await createExtensionHost({ chrome: wrong }).runSellerStockSync({ targets })).code, "wrong-page");
}
{
  const chrome = fakeChrome({ tabs: [{ id: 8, url: "https://www.cardmarket.com/en/Magic/ShoppingCart" }], sendMessage: async () => { throw new Error("message channel closed"); } });
  chrome.storage.local.get = async key => ({ [key]: { runId: "active", tabId: 8, startedAt: 1000, heartbeatAt: Date.now() } });
  const host = createExtensionHost({ chrome });
  const lock = await host.getSellerStockSyncLock();
  assert.equal(lock.runId, "active");
  assert.equal(SELLER_STOCK_SYNC_LOCK_KEY, "cartforgeSellerStockSyncLockV1");
  const result = await host.runSellerStockSync({ page: { tabId: 8, url: "https://www.cardmarket.com/en/Magic/ShoppingCart" }, runId: "next" });
  assert.equal(result.code, "no-script", "host identifies an unreachable content-script channel for the panel to map");
  chrome.storage.local.get = async key => ({ [key]: { runId: "expired", tabId: 8, startedAt: Date.now() - 70_000, heartbeatAt: Date.now() - 61_000 } });
  assert.equal(await host.getSellerStockSyncLock(), null, "panel ignores stale lock records");
}
{
  const changed = { ok: false, code: "page-changed", error: "Cardmarket page changed: …" };
  const chrome = fakeChrome({ tabs: [{ id: 3, url: "u" }], sendMessage: async () => changed });
  assert.deepEqual(await createExtensionHost({ chrome }).readActiveCart(), changed, "page-changed is passed through");
}
// No content script on the tab: a clear instruction, not an exception.
{
  const chrome = fakeChrome({ tabs: [{ id: 3, url: "https://www.cardmarket.com/en/Magic/Wants" }], sendMessage: async () => { throw new Error("Receiving end does not exist."); } });
  const result = await createExtensionHost({ chrome }).readActiveCart();
  assert.equal(result.ok, false);
  assert.equal(result.code, "no-script");
  assert.match(result.error, /Open your Cardmarket cart/);
}
// Page changes: tab switches and navigations notify; unrelated updates do not; unsubscribe works.
{
  const chrome = fakeChrome();
  const host = createExtensionHost({ chrome });
  let calls = 0;
  const off = host.onActivePageChanged(() => { calls += 1; });
  [...chrome.listeners.activated].forEach((fn) => fn({ tabId: 1 }));
  [...chrome.listeners.updated].forEach((fn) => fn(1, { title: "x" }));
  assert.equal(calls, 1);
  [...chrome.listeners.updated].forEach((fn) => fn(1, { url: "https://www.cardmarket.com/en" }));
  [...chrome.listeners.updated].forEach((fn) => fn(1, { status: "complete" }));
  assert.equal(calls, 3);
  off();
  assert.equal(chrome.listeners.activated.size + chrome.listeners.updated.size, 0);
}
// Without the extension: no panel features, and it says so.
{
  const web = createWebHost();
  assert.equal(web.surface, "web");
  assert.equal((await web.readActiveCart()).code, "unsupported");
  assert.equal((await web.captureActiveSellerStock()).code, "unsupported");
  assert.deepEqual(await web.getActivePage(), { tabId: null, url: "" });
}

console.log("✓ panel-host: surface, active page, read cart, page-change events, web host");

// Step 6B transports enumerate existing tabs and only message supported detail pages.
{
  const messages = [];
  const tabs = [
    { id: 1, url: 'https://www.cardmarket.com/en/Magic/Wants/90000001' },
    { id: 2, url: 'https://www.cardmarket.com/en/Magic/Wants' },
    { id: 3, url: 'https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard/Result' }
  ];
  const chrome = fakeChrome();
  tabs.push({ id: 5, url: 'https://www.cardmarket.com/en/Magic/Wants/90000002', discarded: true }); // asleep: read once it is loaded
  chrome.tabs.query = async query => query.active ? [tabs[0]] : tabs;
  chrome.tabs.sendMessage = async (id, message) => { messages.push([id, message]); return { ok: true, capture: {} }; };
  const host = createExtensionHost({ chrome, surface: 'panel' });
  assert.deepEqual(await host.getOpenCapturePages(), [{ tabId: 1, url: tabs[0].url }]);
  assert.equal((await host.readCapturePage('wants-list')).ok, true);
  assert.deepEqual(messages, [[1, { type: 'KAIKATA_READ_PAGE', kind: 'wants-list' }]]);
  assert.equal((await host.readCapturePage('wizard', { tabId: 3, url: tabs[2].url })).ok, true);
  for (const url of ['https://evilcardmarket.com/en/Magic/Wants/1', 'https://www.cardmarket.com/en/Magic/Wants', 'http://www.cardmarket.com/en/Magic/Wants/1']) {
    assert.equal((await host.readCapturePage('wants-list', { tabId: 4, url })).code, 'wrong-page');
  }
  assert.equal(messages.length, 2);
  chrome.tabs.sendMessage = async () => { throw new Error('closed'); };
  assert.equal((await host.readCapturePage('wants-list')).code, 'no-script');
  chrome.tabs.sendMessage = async () => null;
  assert.equal((await host.readCapturePage('wants-list')).code, 'no-script');
  chrome.tabs.query = async () => [];
  assert.equal((await host.readCapturePage('wants-list')).code, 'no-tab');
  const web = createWebHost();
  assert.equal((await web.readCapturePage('wizard')).code, 'unsupported');
  assert.deepEqual(await web.getOpenCapturePages(), []);
}

// ── KAIKATA's one Cardmarket tab (Apply screen) ────────────────────────────────────────────
{
  const { mayOpen, OWN_TAB_KEY, FIND_OFFER_MESSAGE } = await import("../src/host.mjs");
  const at = (path) => `https://www.cardmarket.com/en/Magic/${path}`;
  for (const path of ["ShoppingCart", "Wants/ShoppingWizard", "Wants/ShoppingWizard/Results/1", "Users/Seller%2002/Offers/Singles?name=Sol%20Ring"]) assert.equal(mayOpen(at(path)), true, path);
  for (const url of [at("ShoppingCart/Checkout"), at("Checkout"), at("Wants/ShoppingWizard/Checkout"), at("ShoppingCart/../Checkout"), at("Users/Seller02/Offers"), at("Orders/Purchases"), at(""),
    "http://www.cardmarket.com/en/Magic/ShoppingCart", "https://cardmarket.com.evil.example/en/Magic/ShoppingCart", "https://a@www.cardmarket.com/en/Magic/ShoppingCart", "javascript:alert(1)", ""]) assert.equal(mayOpen(url), false, url);

  const browser = () => {
    const tabs = new Map(), calls = [], session = {}, listeners = { updated: new Set(), removed: new Set() }, set = (name) => ({ addListener: (fn) => listeners[name].add(fn), removeListener: (fn) => listeners[name].delete(fn) });
    const load = (id) => setTimeout(() => { for (const status of ["loading", "complete"]) [...listeners.updated].forEach((fn) => fn(id, { status })); });
    const chrome = {
      storage: { local: {}, onChanged: { addListener() {}, removeListener() {} }, session: { get: async (key) => ({ [key]: session[key] }), set: async (values) => Object.assign(session, values) } }, runtime: {},
      windows: { getCurrent: async () => ({ id: 1 }) },
      tabs: {
        get: async (id) => tabs.get(id) || Promise.reject(new Error("No tab")),
        create: async ({ url }) => { const tab = { id: tabs.size + 10, url, windowId: 1, status: "loading" }; tabs.set(tab.id, tab); calls.push(["create", url]); load(tab.id); return tab; },
        update: async (id, { url }) => { tabs.get(id).url = url; calls.push(["update", url]); load(id); return tabs.get(id); },
        onUpdated: set("updated"), onRemoved: set("removed"), onActivated: { addListener() {}, removeListener() {} }
      }
    };
    return { chrome, tabs, calls, session, listeners };
  };
  const one = browser(), host = createExtensionHost({ chrome: one.chrome, answerPauseMs: 1 });
  for (let card = 0; card < 10; card += 1) assert.deepEqual(await host.openPage(at(`Users/Seller0${card % 4}/Offers/Singles?name=Card${card}`)), { ok: true, tabId: 10 });
  assert.deepEqual([one.calls.filter(([kind]) => kind === "create").length, one.calls.length], [1, 10], "ten cards at four sellers: one tab");
  assert.equal(one.listeners.updated.size + one.listeners.removed.size, 0);
  assert.equal((await host.openPage(at("Checkout"))).code, "wrong-page");
  assert.equal(one.calls.length, 10, "a checkout page is never opened");
  // A panel opened again finds the tab; the user's own pages are left alone.
  const reopened = createExtensionHost({ chrome: one.chrome });
  await reopened.openPage(at("ShoppingCart"));
  assert.deepEqual([one.session[OWN_TAB_KEY], one.calls.at(-1)], [10, ["update", at("ShoppingCart")]]);
  for (const url of ["https://example.com/", at("ShoppingCart/Checkout"), at("Orders/123")]) {
    one.tabs.get(one.session[OWN_TAB_KEY]).url = url;
    await reopened.openPage(at("ShoppingCart"));
    assert.equal(one.calls.at(-1)[0], "create", `${url} belongs to the user now`);
  }
  one.tabs.clear();
  await reopened.openPage(at("ShoppingCart"));
  assert.equal(one.calls.at(-1)[0], "create", "closed by the user");
  // Closed while it loads: an answer, not an endless wait.
  one.chrome.tabs.update = async (id) => { setTimeout(() => [...one.listeners.removed].forEach((fn) => fn(id))); };
  assert.equal((await reopened.openPage(at("ShoppingCart"))).code, "closed");

  let tries = 0;
  one.chrome.tabs.sendMessage = async (id, message) => { tries += 1; if (tries < 3) throw new Error("Receiving end does not exist."); return { ok: true, id, message }; };
  assert.deepEqual(await host.findOffer(10, { articleId: "1" }), { ok: true, id: 10, message: { type: FIND_OFFER_MESSAGE, articleId: "1" } });
  assert.equal(tries, 3, "the page's script starts a moment after the page");
  one.chrome.tabs.sendMessage = async () => { throw new Error("gone"); };
  assert.equal((await host.findOffer(10, {})).code, "no-script");
  assert.equal((await createWebHost().openPage(at("ShoppingCart"))).code, "unsupported");

  // A new plan and what it already has in the cart are written in one step.
  const writes = [];
  one.chrome.storage.local.set = async (values) => { writes.push(Object.keys(values).sort()); };
  one.chrome.storage.local.remove = async () => {};
  const plan = { schemaVersion: 2, confirmedAt: new Date().toISOString(), optimizationSessionId: "s2", cartFingerprint: "f", sellers: [{ sellerIndex: 0 }], rows: [{}] };
  const sent = await host.storeConfirmedPlan(plan, { added: { sessionId: "s2" }, check: { sessionId: "s2" } });
  assert.deepEqual([sent.ok, writes], [true, [["cartforgeAddProgressV1", "cartforgeCheckProgressV1", "cartforgeConfirmedPlanV3"]]], JSON.stringify(sent));
}
console.log("✓ panel-host: one Cardmarket tab, never a checkout page, carried progress");
