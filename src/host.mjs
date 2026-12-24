// Where KAIKATA runs: as an extension page (chrome-extension://…/app/index.html, packaged by
// scripts/package-extension.mjs) or as the website (GitHub Pages, localhost, Node tests).
// app.mjs talks to the extension only through this module.
//
//   extension host → reads and writes chrome.storage.local directly; on the side panel it also
//                    reads the active Cardmarket tab (cart in place) and reports its URL
//   web host       → URL hash (cart) + postMessage bridge (src/extension-bridge.mjs)
//
// createHost() takes its transports as arguments so tests can pass a fake chrome.storage.
import { decodeCartForgeHash } from "./importer.mjs?v=20261224f";
import { requestCandidatesFromExtension, sendConfirmedPlanToExtension } from "./extension-bridge.mjs?v=20261224f";
import { CAPTURES_KEY } from "./page-captures.mjs?v=20261224f";

export const INCOMING_CART_KEY = "cartforgeIncomingCartV1";
export const CANDIDATES_KEY = "cartforgeCandidatesV1";
export const CONFIRMED_PLAN_KEY = "cartforgeConfirmedPlanV3";
// Written by the cart page's content script, read by the panel (src/plan-progress.mjs).
export const CHECK_PROGRESS_KEY = "cartforgeCheckProgressV1";
// Same values as extension/background.js.
export const PLAN_TTL_MS = 24 * 60 * 60 * 1000;
export const SUPPORTED_PLAN_SCHEMA_VERSIONS = [1, 2];

export const READ_CART_MESSAGE = "KAIKATA_READ_CART";
export const CHECK_CART_MESSAGE = "KAIKATA_CHECK_CART";
export const CAPTURE_WANTS_STOCK_MESSAGE = "KAIKATA_CAPTURE_WANTS_STOCK";
export const SYNC_SELLER_STOCK_MESSAGE = "KAIKATA_SYNC_SELLER_STOCK";
export const CANCEL_SELLER_STOCK_SYNC_MESSAGE = "KAIKATA_CANCEL_SELLER_STOCK_SYNC";
export const SELLER_STOCK_SYNC_PROGRESS_MESSAGE = "KAIKATA_SELLER_STOCK_SYNC_PROGRESS";
export const SELLER_STOCK_SYNC_LOCK_KEY = "cartforgeSellerStockSyncLockV1";
export const SELLER_STOCK_SYNC_LOCK_STALE_MS = 60_000;

export function sellerStockChannelError({ reached = false, savedSellerCount = 0 } = {}) {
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

// Mirror of validateConfirmedPlan in extension/background.js (tests/host.mjs keeps them in step).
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
export function createExtensionHost({ chrome, flow, now = () => Date.now(), surface = "tab" }) {
  const storage = chrome.storage.local;

  async function loadIncomingCart() {
    const stored = await storage.get(INCOMING_CART_KEY);
    const entry = stored?.[INCOMING_CART_KEY];
    if (!entry) return null;
    await storage.remove(INCOMING_CART_KEY);
    return entry.payload && typeof entry.payload === "object" ? entry.payload : null;
  }

  // Same filter and response shape as CARTFORGE_V3_GET_CANDIDATES in background.js.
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

  // Same envelope and result as storeConfirmedPlan in background.js.
  async function storeConfirmedPlan(plan) {
    const validation = validateConfirmedPlan(plan);
    if (!validation.ok) return validation;
    const time = now();
    const storedAt = new Date(time).toISOString();
    const expiresAt = new Date(time + PLAN_TTL_MS).toISOString();
    try {
      // Before the plan is written: the cart page answers the new plan with its own progress.
      await storage.remove(CHECK_PROGRESS_KEY);
      await storage.set({ [CONFIRMED_PLAN_KEY]: { plan, storedAt, expiresAt } });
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

  // "Transfer to KAIKATA" while this tab is already open. Our own remove() also fires a
  // change (without newValue); that one is ignored.
  function onIncomingCart(callback) {
    return onStorageKey(INCOMING_CART_KEY, (change) => {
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

  // Read only already-open pages; never creates, reloads or fetches a tab.
  async function getOpenCapturePages() {
    const tabs = await chrome.tabs.query({ url: ["https://*.cardmarket.com/*"] });
    return tabs.filter(tab => /\/Wants\/\d+(?:[/?#]|$)/i.test(tab.url || ""))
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
  async function runSellerStockSync({ page = null, runId, targets = [], maxPages = 40 } = {}) {
    const { tabId, url } = page || await getActivePage();
    if (tabId === null || tabId === undefined) return { ok: false, code: "no-tab", error: "No active tab." };
    try {
      const page = new URL(url);
      if (page.protocol !== "https:" || !/(^|\.)cardmarket\.com$/i.test(page.hostname)) {
        return { ok: false, code: "wrong-page", error: "Open any Cardmarket tab, then check seller stock." };
      }
      const result = await chrome.tabs.sendMessage(tabId, {
        type: SYNC_SELLER_STOCK_MESSAGE,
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

  async function openInTab() {
    try {
      return (await chrome.runtime.sendMessage({ type: "CARTFORGE_V3_OPEN_APP" })) || { ok: false, error: "no answer" };
    } catch (error) {
      return { ok: false, error: error?.message || "extension unavailable" };
    }
  }

  return {
    kind: "extension",
    surface,
    storage,
    loadIncomingCart,
    getCandidates,
    storeConfirmedPlan,
    onCandidatesChanged,
    onIncomingCart,
    getActivePage,
    readActiveCart,
    checkActiveCart,
    readCapturePage,
    getOpenCapturePages,
    captureActiveSellerStock,
    runSellerStockSync,
    getSellerStockSyncLock,
    onSellerStockSyncLockChanged: (callback) => onStorageKey(SELLER_STOCK_SYNC_LOCK_KEY, callback),
    cancelSellerStockSync,
    onActivePageChanged,
    openInTab
  };
}

export function createWebHost({ window: win = globalThis.window, document: doc = globalThis.document } = {}) {
  async function loadIncomingCart() {
    if (!win?.location) return null;
    const decoded = decodeCartForgeHash(win.location.hash);
    if (!decoded.ok) return null;
    win.history?.replaceState(null, "", win.location.pathname + win.location.search);
    return decoded.payload;
  }

  function getCandidates({ wantsListIds } = {}) {
    return requestCandidatesFromExtension({ wantsListIds: wantsListIds || [] });
  }

  function storeConfirmedPlan(plan) {
    return sendConfirmedPlanToExtension(plan);
  }

  // Captures happen in another tab, so re-check when the user comes back to this one.
  function onCandidatesChanged(callback) {
    if (!doc?.addEventListener) return () => {};
    const listener = () => {
      if (doc.visibilityState === "visible") callback();
    };
    doc.addEventListener("visibilitychange", listener);
    return () => doc.removeEventListener("visibilitychange", listener);
  }

  // A new cart on the website arrives as a new tab with a URL hash.
  function onIncomingCart() {
    return () => {};
  }

  // The website cannot see tabs: no panel features.
  const unsupported = { ok: false, code: "unsupported", error: "Only available in the KAIKATA extension." };
  return {
    kind: "web",
    surface: "web",
    storage: null,
    loadIncomingCart,
    getCandidates,
    storeConfirmedPlan,
    onCandidatesChanged,
    onIncomingCart,
    getActivePage: async () => ({ tabId: null, url: "" }),
    readActiveCart: async () => unsupported,
    checkActiveCart: async () => unsupported,
    readCapturePage: async () => unsupported,
    getOpenCapturePages: async () => [],
    captureActiveSellerStock: async () => unsupported,
    runSellerStockSync: async () => unsupported,
    getSellerStockSyncLock: async () => null,
    onSellerStockSyncLockChanged: () => () => {},
    cancelSellerStockSync: async () => unsupported,
    onActivePageChanged: () => () => {},
    openInTab: async () => unsupported
  };
}

export function createHost(scope = globalThis) {
  return detectExtensionHost(scope)
    ? createExtensionHost({ chrome: scope.chrome, flow: scope.CartforgeWantsFlow, surface: detectSurface(scope.document) })
    : createWebHost({ window: scope.window, document: scope.document });
}

export const host = createHost();
