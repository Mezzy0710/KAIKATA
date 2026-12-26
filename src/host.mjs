// The one way app code talks to the extension. KAIKATA runs as an extension page
// (chrome-extension://…/app/, packaged by scripts/package-extension.mjs): the extension host reads
// and writes chrome.storage.local directly and, on the side panel, also reads the active Cardmarket
// tab (cart in place) and reports its URL.
//
// The same page opened without the extension (Node tests, local browser checks) gets an inert host.
//
// createHost() takes its transports as arguments so tests can pass a fake chrome.storage.
import { CAPTURES_KEY } from "./page-captures.mjs?v=20261230a1";

import { englishUrl, readsFrom } from "./page-type.mjs?v=20261230a1";

export const INCOMING_CART_KEY = "cartforgeIncomingCartV1";
export const WATCH_INTENT_KEY = "kaikataWatchIntentV1";
export const CANDIDATES_KEY = "cartforgeCandidatesV1";
export const CONFIRMED_PLAN_KEY = "cartforgeConfirmedPlanV3";
// Written by seller pages (extension/wants-page.js): copies that reached the cart.
export const ADD_PROGRESS_KEY = "cartforgeAddProgressV1";
// Written by the cart page's content script, read by the panel (src/plan-progress.mjs).
export const CHECK_PROGRESS_KEY = "cartforgeCheckProgressV1";
// Plans expire after a day; extension/background.js reads these envelopes.
export const PLAN_TTL_MS = 24 * 60 * 60 * 1000;
export const SUPPORTED_PLAN_SCHEMA_VERSIONS = [1, 2];

export const READ_CART_MESSAGE = "KAIKATA_READ_CART";
export const CHECK_CART_MESSAGE = "KAIKATA_CHECK_CART";
export const FIND_OFFER_MESSAGE = "KAIKATA_FIND_OFFER";
export const PRESS_CART_MESSAGE = "KAIKATA_PRESS_CART";
// The user's consent to one run of presses, and its lock (extension/cartforge-cart-press.js).
export const CART_PRESS_KEY = "kaikataCartPressV1";
export const CART_PRESS_STALE_MS = 30_000;
export const OWN_TAB_KEY = "kaikataCardmarketTabV1";
export const CAPTURE_WANTS_STOCK_MESSAGE = "KAIKATA_CAPTURE_WANTS_STOCK";
export const SYNC_SELLER_STOCK_MESSAGE = "KAIKATA_SYNC_SELLER_STOCK";
export const CANCEL_SELLER_STOCK_SYNC_MESSAGE = "KAIKATA_CANCEL_SELLER_STOCK_SYNC";
export const SELLER_STOCK_SYNC_PROGRESS_MESSAGE = "KAIKATA_SELLER_STOCK_SYNC_PROGRESS";
export const READ_CARD_PAGES_MESSAGE = "KAIKATA_READ_CARD_PAGES";
export const CARD_PAGES_PROGRESS_MESSAGE = "KAIKATA_CARD_PAGES_PROGRESS";
export const SELLER_STOCK_SYNC_LOCK_KEY = "cartforgeSellerStockSyncLockV1";
// The pages KAIKATA opens by itself: a seller's offers, the cart, the Wizard. Never a checkout page.
const OPENS = /^\/[a-z]{2}\/[A-Za-z]+\/(Users\/[^/]+\/Offers\/Singles|ShoppingCart|Wants\/ShoppingWizard(\/(?!.*checkout)[^?#]*)?)\/?$/i;
const isCardmarket = (url) => url.protocol === "https:" && /(^|\.)cardmarket\.com$/i.test(url.hostname);
export function mayOpen(address) {
  try {
    const url = new URL(address);
    return isCardmarket(url) && !url.username && !url.port && OPENS.test(url.pathname);
  } catch {
    return false;
  }
}
// A tab where the user went on by themselves (another site, checkout, payment, orders) is theirs now.
function isOwnPage(address) {
  try {
    const url = new URL(address);
    return isCardmarket(url) && !/checkout|payment|\/orders?(\/|$)/i.test(url.pathname);
  } catch {
    return false;
  }
}

export const SELLER_STOCK_SYNC_LOCK_STALE_MS = 60_000;

export function sellerStockChannelError({ reached = false, savedSellerCount = 0, url = "" } = {}) {
  if (!reached && url && !readsFrom(url)) return "KAIKATA cannot read from this Cardmarket page. Open a Magic page in this tab, such as a card or your wants list, then press again.";
  if (!reached) return "Reload this Cardmarket tab once so KAIKATA can run the sync.";
  const count = Math.max(0, Number(savedSellerCount) || 0);
  return `The Cardmarket tab was navigated or closed. ${count} sellers were saved.`;
}

// "panel" when the page was opened as the side panel (app/panel.html carries
// <meta name="kaikata-surface" content="panel">), else "tab".
export function detectSurface(doc = globalThis.document) {
  return doc?.querySelector?.('meta[name="kaikata-surface"]')?.getAttribute("content") === "panel" ? "panel" : "tab";
}

export function detectExtensionHost(scope = globalThis) {
  return scope.location?.protocol === "chrome-extension:" && !!scope.chrome?.storage;
}

export function validateConfirmedPlan(plan) {
  if (!plan || typeof plan !== "object") {
    return { ok: false, error: "Confirmed plan is missing." };
  }
  if (!SUPPORTED_PLAN_SCHEMA_VERSIONS.includes(plan.schemaVersion)) {
    return { ok: false, error: "Unsupported confirmed-plan schema version." };
  }
  if (!plan.optimizationSessionId || typeof plan.optimizationSessionId !== "string") {
    return { ok: false, error: "Confirmed plan is missing an optimization session ID." };
  }
  if (!plan.cartFingerprint || typeof plan.cartFingerprint !== "string") {
    return { ok: false, error: "Confirmed plan is missing a cart fingerprint." };
  }
  if (!Array.isArray(plan.sellers) || !Array.isArray(plan.rows)) {
    return { ok: false, error: "Confirmed plan seller or row data is invalid." };
  }
  return { ok: true };
}

// flow: globalThis.CartforgeWantsFlow (extension/cartforge-wants-flow.js). The packaged
// index.html loads it as a classic script before app.mjs, so the filter has one implementation.
export function createExtensionHost({ chrome, flow, now = () => Date.now(), surface = "tab", pageTimeoutMs = 20_000, answerPauseMs = 300 }) {
  const storage = chrome.storage.local;

  async function loadIncomingCart() {
    const stored = await storage.get(INCOMING_CART_KEY);
    const entry = stored?.[INCOMING_CART_KEY];
    if (!entry) return null;
    await storage.remove(INCOMING_CART_KEY);
    return entry.payload && typeof entry.payload === "object" ? entry.payload : null;
  }

  // "Watch with KAIKATA" on a product or wants page: read once, then removed.
  async function loadWatchIntent() {
    const stored = await storage.get(WATCH_INTENT_KEY);
    const intent = stored?.[WATCH_INTENT_KEY];
    if (!intent) return null;
    await storage.remove(WATCH_INTENT_KEY);
    return intent;
  }

  // Captured wants-page offers that pass the 24 h / wants-list rule.
  async function getCandidates({ wantsListIds } = {}) {
    if (!flow?.filterCapturesForTransfer) {
      return { ok: false, error: "Wants-stock helpers are not loaded." };
    }
    const stored = await storage.get([CANDIDATES_KEY, CAPTURES_KEY]);
    const selectedListId = String(stored?.[CAPTURES_KEY]?.selectedListId || "");
    const ids = [...new Set([
      ...(Array.isArray(wantsListIds) ? wantsListIds.map(String) : []),
      ...(selectedListId ? [selectedListId] : [])
    ])];
    const transfer = flow.filterCapturesForTransfer(
      stored?.[CANDIDATES_KEY] || {},
      ids,
      now()
    );
    const sellers = transfer.sellers.map((entry) => ({
      sellerName: entry.sellerName,
      sellerCountry: entry.sellerCountry || "",
      wantsListId: entry.wantsListId || "",
      capturedAt: entry.capturedAt,
      stale: false,
      hits: Number.isFinite(entry.hits) ? entry.hits : null,
      complete: entry.complete === true,
      filtered: entry.filtered ?? null,
      cartEmpty: entry.cartEmpty ?? null,
      stoppedReason: entry.stoppedReason || null,
      offers: entry.offers
    }));
    return { ok: true, sellers, excluded: transfer.excluded, fallback: transfer.fallback };
  }

  // carried: what the new plan already has in the cart (carryProgress in plan-hold.mjs), written together
  // with it, so no page ever sees the plan without its progress.
  async function storeConfirmedPlan(plan, carried = null) {
    const validation = validateConfirmedPlan(plan);
    if (!validation.ok) return validation;
    const time = now();
    const storedAt = new Date(time).toISOString();
    const expiresAt = new Date(time + PLAN_TTL_MS).toISOString();
    try {
      // Before the plan is written: the cart page answers the new plan with its own progress.
      await storage.remove(CHECK_PROGRESS_KEY);
      await storage.set({
        [CONFIRMED_PLAN_KEY]: { plan, storedAt, expiresAt },
        ...(carried ? { [ADD_PROGRESS_KEY]: carried.added, [CHECK_PROGRESS_KEY]: carried.check } : {})
      });
    } catch (error) {
      return { ok: false, error: error?.message || "Could not store confirmed plan." };
    }
    return { ok: true, optimizationSessionId: plan.optimizationSessionId, storedAt, expiresAt };
  }

  function onStorageKey(key, callback) {
    const listener = (changes, areaName) => {
      if (areaName === "local" && changes?.[key]) callback(changes[key]);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  // Wants pages write captures in another tab; this tab hears it without a focus change.
  // A page walk writes several times in a row, so wait until the writes settle.
  function onCandidatesChanged(callback, settleMs = 250) {
    let timer = null;
    return onStorageKey(CANDIDATES_KEY, () => {
      clearTimeout(timer);
      timer = setTimeout(callback, settleMs);
    });
  }

  // "Transfer to KAIKATA" while the panel is already open. Our own remove() also fires a
  // change (without newValue); that one is ignored.
  function onIncomingCart(callback) {
    return onStorageKey(INCOMING_CART_KEY, (change) => {
      if (change.newValue) callback();
    });
  }

  function onWatchIntent(callback) {
    return onStorageKey(WATCH_INTENT_KEY, (change) => {
      if (change.newValue) callback();
    });
  }

  // ── Side panel: the active Cardmarket tab ─────────────────────────────────────────────────
  // tabs.query returns a tab's url only for hosts the extension has permission for (cardmarket.com),
  // which is also all the panel needs. Reading happens in the page's content script; the panel
  // never fetches Cardmarket itself.
  async function getActivePage() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return tab ? { tabId: tab.id, url: tab.url || "" } : { tabId: null, url: "" };
    } catch {
      return { tabId: null, url: "" };
    }
  }

  // Cart in place (S3.2): ask the cart tab's content script. Codes: "no-tab", "no-script"
  // (tab not a cart page, or opened before the extension was loaded), "empty", "page-changed".
  const readActiveCart = () => askCartPage({ type: READ_CART_MESSAGE });
  // Check: the page compares its rows with the plan. Nothing is imported or changed.
  const checkActiveCart = (plan) => askCartPage({ type: CHECK_CART_MESSAGE, plan });

  async function askCartPage(message) {
    const { tabId } = await getActivePage();
    if (tabId === null || tabId === undefined) return { ok: false, code: "no-tab", error: "No active tab." };
    try {
      const response = await chrome.tabs.sendMessage(tabId, message);
      if (response && typeof response === "object") return response;
      return { ok: false, code: "no-script", error: "The page did not answer." };
    } catch {
      return {
        ok: false,
        code: "no-script",
        error: "Open your Cardmarket cart in this tab (reload it if it was open before the extension was installed)."
      };
    }
  }

  // ── KAIKATA's one Cardmarket tab ─────────────────────────────────────────────────────────
  // Created once, then its address changes. The id outlives the panel but not the browser session.
  let ownTab = null;
  const session = chrome.storage.session;
  async function findOwnTab() {
    try { ownTab ??= (await session?.get(OWN_TAB_KEY))?.[OWN_TAB_KEY] ?? null; } catch { /* memory only */ }
    if (ownTab === null) return null;
    try {
      const tab = await chrome.tabs.get(ownTab);
      const here = await chrome.windows?.getCurrent?.();
      // In another window it would open where the panel is not.
      if (isOwnPage(tab.pendingUrl || tab.url || "") && (!here || here.id === tab.windowId)) return tab;
    } catch { /* closed by the user */ }
    return null;
  }

  // Resolves once the page has loaded: { ok, tabId } or { ok: false, code, error }.
  async function openPage(address) {
    if (!mayOpen(address)) return { ok: false, code: "wrong-page", error: "KAIKATA does not open this page." };
    let tabId = null, started = false, finish = () => {};
    const loaded = new Promise((resolve) => { finish = resolve; });
    // Listening starts before the tab moves, and only a load that began after that counts.
    const onUpdated = (id, change) => {
      if (tabId === null || id !== tabId) return;
      if (change?.status === "loading") started = true;
      else if (change?.status === "complete" && started) finish(true);
    };
    const onRemoved = (id) => { if (id === tabId) finish(false); };
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved?.addListener(onRemoved);
    let timer = null;
    try {
      const own = await findOwnTab();
      if (own) {
        tabId = own.id;
        await chrome.tabs.update(tabId, { url: address, active: true });
      } else {
        started = true; // a new tab has no older page that could still finish loading
        tabId = (await chrome.tabs.create({ url: address, active: true })).id;
        ownTab = tabId;
        try { await session?.set({ [OWN_TAB_KEY]: tabId }); } catch { /* memory only */ }
        if ((await chrome.tabs.get(tabId)).status === "complete") finish(true);
      }
      timer = setTimeout(() => finish(true), pageTimeoutMs); // slow page: ask it anyway
      return await loaded ? { ok: true, tabId } : { ok: false, code: "closed", error: "The Cardmarket tab was closed. Press again to open it." };
    } catch {
      return { ok: false, code: "no-tab", error: "The Cardmarket page could not be opened. Try again." };
    } finally {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved?.removeListener(onRemoved);
    }
  }

  // The language banner's button, on the user's press: the active tab's page in English.
  async function openInEnglish() {
    const { tabId, url } = await getActivePage();
    const english = englishUrl(url);
    if (tabId === null || tabId === undefined || !english) return { ok: false, code: "wrong-page", error: "This tab has no page to open in English." };
    try { await chrome.tabs.update(tabId, { url: english }); return { ok: true }; }
    catch { return { ok: false, code: "no-tab", error: "The page could not be opened. Change /de/ to /en/ in the address." }; }
  }

  // Is the article on the seller page in that tab? The page marks and shows it; it presses nothing.
  async function findOffer(tabId, message) {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const answer = await chrome.tabs.sendMessage(tabId, { type: FIND_OFFER_MESSAGE, ...message });
        if (answer && typeof answer.ok === "boolean") return answer;
      } catch { /* The page's script starts a moment after the page. */ }
      await new Promise((resolve) => setTimeout(resolve, answerPauseMs));
    }
    return { ok: false, code: "no-script", error: "The seller's page did not answer. Check that tab, then press again." };
  }

  // The cart page in that tab, compared with the plan, as "Check my cart" does for the active tab.
  async function checkCartIn(tabId, plan) {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const answer = await chrome.tabs.sendMessage(tabId, { type: CHECK_CART_MESSAGE, plan });
        if (answer && typeof answer.ok === "boolean") return answer;
      } catch { /* The page's script starts a moment after the page. */ }
      await new Promise((resolve) => setTimeout(resolve, answerPauseMs));
    }
    return { ok: false, code: "no-script", error: "The cart page did not answer. Check that tab, then press again." };
  }

  // ── Changing the cart: one press of Cardmarket's own button per message ──────────────────
  // Sent once and never again: without an answer the press may have happened, and only the cart can tell.
  async function pressCart(tabId, message) {
    const unknown = { ok: true, pressed: true, proven: false };
    let timer = null;
    try {
      const answer = await Promise.race([
        chrome.tabs.sendMessage(tabId, { type: PRESS_CART_MESSAGE, ...message }),
        new Promise((resolve) => { timer = setTimeout(() => resolve(unknown), pageTimeoutMs); })
      ]);
      return typeof answer?.ok === "boolean" ? answer : unknown;
    } catch {
      return unknown;
    } finally { clearTimeout(timer); }
  }

  // What the user confirmed, stored for the page's script, which presses nothing without it. It is the lock as
  // well: false when another panel is at work.
  async function claimCartPress({ runId, sessionId, kind, rows }) {
    const held = (await storage.get(CART_PRESS_KEY))?.[CART_PRESS_KEY];
    if (held && now() - Number(held.heartbeatAt) < CART_PRESS_STALE_MS) return false;
    await storage.set({ [CART_PRESS_KEY]: { runId, sessionId, kind, rows, startedAt: now(), heartbeatAt: now() } });
    // Two panels at the same moment: the later write wins, the other one sees it here.
    await new Promise((resolve) => setTimeout(resolve, answerPauseMs));
    return ownsCartPress(runId);
  }
  const ownsCartPress = async (runId) => (await storage.get(CART_PRESS_KEY))?.[CART_PRESS_KEY]?.runId === runId;
  async function beatCartPress(runId) {
    const held = (await storage.get(CART_PRESS_KEY))?.[CART_PRESS_KEY];
    if (held?.runId !== runId) return false;
    await storage.set({ [CART_PRESS_KEY]: { ...held, heartbeatAt: now() } });
    return true;
  }
  async function releaseCartPress(runId) {
    if (await ownsCartPress(runId)) await storage.remove(CART_PRESS_KEY);
  }

  // Read only already-open pages; never creates, reloads or fetches a tab.
  async function getOpenCapturePages() {
    const tabs = await chrome.tabs.query({ url: ["https://*.cardmarket.com/*"] });
    // Chrome puts long unused tabs to sleep: nobody answers there. They are read once they are loaded again.
    // A page in another language is not read either; the panel says so when its tab is the active one.
    return tabs.filter(tab => !tab.discarded && !englishUrl(tab.url || "") && /\/Wants\/\d+(?:[/?#]|$)/i.test(tab.url || ""))
      .map(tab => ({ tabId: tab.id, url: tab.url }));
  }

  async function readCapturePage(kind, page) {
    const target = page || await getActivePage();
    if (target.tabId == null) return { ok: false, code: "no-tab", error: "No active tab." };
    try {
      const url = new URL(target.url);
      const path = kind === "wants-list" ? /\/Wants\/\d+(?:\/|$)/i : /\/Wants\/ShoppingWizard(?:\/|$)/i;
      if (!["wants-list", "wizard"].includes(kind) || url.protocol !== "https:" || !/(^|\.)cardmarket\.com$/i.test(url.hostname) || !path.test(url.pathname)) {
        return { ok: false, code: "wrong-page", error: "Open the matching wants-list detail page or Wizard results first." };
      }
      const result = await chrome.tabs.sendMessage(target.tabId, { type: "KAIKATA_READ_PAGE", kind });
      if (result && typeof result.ok === "boolean") return result;
    } catch { /* Missing content script, closed tab, or navigation during the read. */ }
    return { ok: false, code: "no-script", error: "The page could not be read. Reload that Cardmarket tab, then retry." };
  }

  // Capture is initiated by a panel button. The seller tab's content script owns the
  // sequential page walk; the side panel never requests Cardmarket pages itself.
  async function captureActiveSellerStock(mode = "full") {
    const { tabId, url } = await getActivePage();
    if (tabId === null || tabId === undefined) return { ok: false, code: "no-tab", error: "No active tab." };
    try {
      const page = new URL(url);
      if (!/(^|\.)cardmarket\.com$/i.test(page.hostname)
        || !/\/Users\/[^/]+\/Offers\/Singles(?:\/|$)/i.test(page.pathname)
        || !page.searchParams.get("idWantslist")) {
        return { ok: false, code: "wrong-page", error: "Open a seller's Articles on My Wants List page first." };
      }
      return await chrome.tabs.sendMessage(tabId, { type: CAPTURE_WANTS_STOCK_MESSAGE, mode });
    } catch {
      return { ok: false, code: "no-script", error: "Reload this seller page so KAIKATA can read it." };
    }
  }

  // The panel sends a bounded plan to an already-open Cardmarket tab. That tab's content
  // script performs the credentialed GET requests and reports progress back to the panel.
  const runSellerStockSync = (options) => runInTab(SYNC_SELLER_STOCK_MESSAGE, options);
  // The same for the pages of single cards (cartforge-card-sync.js). Cancelled with cancelSellerStockSync.
  const runCardPages = (options) => runInTab(READ_CARD_PAGES_MESSAGE, options);
  async function runInTab(type, { page = null, runId, targets = [], maxPages = 100 } = {}) {
    const { tabId, url } = page || await getActivePage();
    if (tabId === null || tabId === undefined) return { ok: false, code: "no-tab", error: "No active tab." };
    try {
      const page = new URL(url);
      if (page.protocol !== "https:" || !/(^|\.)cardmarket\.com$/i.test(page.hostname)) {
        return { ok: false, code: "wrong-page", error: "Open any Cardmarket tab, then check seller stock." };
      }
      const result = await chrome.tabs.sendMessage(tabId, {
        type,
        tabId,
        runId: String(runId || ""),
        targets,
        maxPages
      });
      return result || { ok: false, code: "no-response", error: "Cardmarket did not return a sync result." };
    } catch {
      return { ok: false, code: "no-script", error: sellerStockChannelError() };
    }
  }

  async function getSellerStockSyncLock() {
    try {
      const stored = await storage.get(SELLER_STOCK_SYNC_LOCK_KEY);
      const lock = stored?.[SELLER_STOCK_SYNC_LOCK_KEY];
      const heartbeatAt = Number(lock?.heartbeatAt);
      const age = now() - heartbeatAt;
      return lock && Number.isFinite(heartbeatAt) && age >= 0 && age <= SELLER_STOCK_SYNC_LOCK_STALE_MS
        ? lock
        : null;
    } catch { return null; }
  }

  async function cancelSellerStockSync({ tabId, runId } = {}) {
    if (tabId === null || tabId === undefined) return { ok: false, code: "no-tab" };
    try {
      return await chrome.tabs.sendMessage(tabId, { type: CANCEL_SELLER_STOCK_SYNC_MESSAGE, runId: String(runId || "") });
    } catch {
      return { ok: false, code: "no-script" };
    }
  }

  // The panel follows tab switches and navigation. onUpdated fires for every tab; filter to
  // the active one in the callback.
  function onActivePageChanged(callback) {
    const fire = (event) => callback(event);
    const onUpdated = (_tabId, changeInfo) => {
      if (changeInfo?.url || changeInfo?.status === "complete") fire({ tabId: _tabId, reload: true });
    };
    chrome.tabs.onActivated.addListener(fire);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(fire);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }

  return {
    kind: "extension",
    surface,
    storage,
    loadIncomingCart,
    loadWatchIntent,
    getCandidates,
    storeConfirmedPlan,
    onCandidatesChanged,
    onIncomingCart,
    onWatchIntent,
    getActivePage,
    readActiveCart,
    checkActiveCart,
    openPage,
    openInEnglish,
    findOffer,
    checkCartIn,
    pressCart,
    claimCartPress,
    beatCartPress,
    releaseCartPress,
    readCapturePage,
    getOpenCapturePages,
    captureActiveSellerStock,
    runSellerStockSync,
    runCardPages,
    getSellerStockSyncLock,
    onSellerStockSyncLockChanged: (callback) => onStorageKey(SELLER_STOCK_SYNC_LOCK_KEY, callback),
    cancelSellerStockSync,
    onActivePageChanged
  };
}

// No extension around the page: nothing comes in, and extension features say so.
export function createWebHost() {
  const unsupported = { ok: false, code: "unsupported", error: "Only available in the KAIKATA extension." };
  return {
    kind: "web",
    surface: "web",
    storage: null,
    loadIncomingCart: async () => null,
    loadWatchIntent: async () => null,
    getCandidates: async () => unsupported,
    storeConfirmedPlan: async () => unsupported,
    onCandidatesChanged: () => () => {},
    onIncomingCart: () => () => {},
    onWatchIntent: () => () => {},
    getActivePage: async () => ({ tabId: null, url: "" }),
    readActiveCart: async () => unsupported,
    checkActiveCart: async () => unsupported,
    openPage: async () => unsupported,
    openInEnglish: async () => unsupported,
    findOffer: async () => unsupported,
    checkCartIn: async () => unsupported,
    pressCart: async () => unsupported,
    claimCartPress: async () => false,
    beatCartPress: async () => false,
    releaseCartPress: async () => {},
    readCapturePage: async () => unsupported,
    getOpenCapturePages: async () => [],
    captureActiveSellerStock: async () => unsupported,
    runSellerStockSync: async () => unsupported,
    runCardPages: async () => unsupported,
    getSellerStockSyncLock: async () => null,
    onSellerStockSyncLockChanged: () => () => {},
    cancelSellerStockSync: async () => unsupported,
    onActivePageChanged: () => () => {}
  };
}

export function createHost(scope = globalThis) {
  return detectExtensionHost(scope)
    ? createExtensionHost({ chrome: scope.chrome, flow: scope.CartforgeWantsFlow, surface: detectSurface(scope.document) })
    : createWebHost();
}

export const host = createHost();
