const PLAN_STORAGE_KEY = "cartforgeConfirmedPlanV3";
const CHECK_PROGRESS_KEY = "cartforgeCheckProgressV1";
// KAIKATA itself, packaged into app/ by scripts/package-extension.mjs.
const APP_PATH = "app/index.html";

// Toolbar icon: open the KAIKATA side panel (app/panel.html, declared as side_panel.default_path).
// With openPanelOnActionClick the click never reaches action.onClicked, so "open in a tab"
// is a button inside the panel (CARTFORGE_V3_OPEN_APP below).
chrome.runtime.onInstalled?.addListener(configureSidePanel);
chrome.runtime.onStartup?.addListener(configureSidePanel);
configureSidePanel();

function configureSidePanel() {
  if (!chrome.sidePanel?.setPanelBehavior) return;
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => console.warn("[KAIKATA] Could not set the side panel behavior.", error));
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") {
    return false;
  }

  if (message.type === "CARTFORGE_V3_GET_CONFIRMED_PLAN") {
    getConfirmedPlan()
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ ok: false, error: error.message || "Could not read confirmed plan." }));
    return true;
  }

  // Cart page "Transfer to KAIKATA": the cart is already in cartforgeIncomingCartV1.
  if (message.type === "KAIKATA_OPEN_WATCHLIST") {
    openOrFocusApp()
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ ok: false, error: error.message || "Could not open KAIKATA." }));
    return true;
  }

  if (message.type === "CARTFORGE_V3_OPEN_APP") {
    openOrFocusApp()
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ ok: false, error: error.message || "Could not open KAIKATA." }));
    return true;
  }

  if (message.type === "CARTFORGE_V3_CLEAR_CONFIRMED_PLAN") {
    chrome.storage.local.remove([PLAN_STORAGE_KEY, CHECK_PROGRESS_KEY])
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message || "Could not clear confirmed plan." }));
    return true;
  }

  return false;
});

async function getConfirmedPlan() {
  const stored = await chrome.storage.local.get(PLAN_STORAGE_KEY);
  const envelope = stored[PLAN_STORAGE_KEY];
  if (!envelope?.plan) {
    return { ok: true, plan: null };
  }

  if (Date.parse(envelope.expiresAt) <= Date.now()) {
    await chrome.storage.local.remove(PLAN_STORAGE_KEY);
    return { ok: true, plan: null, expired: true };
  }

  return {
    ok: true,
    plan: envelope.plan,
    storedAt: envelope.storedAt,
    expiresAt: envelope.expiresAt
  };
}

// Reuses an open KAIKATA tab (it picks up a new cart from storage) or opens one.
async function openOrFocusApp() {
  const appUrl = chrome.runtime.getURL(APP_PATH);
  const existing = await findAppTab(appUrl);
  if (existing) {
    await chrome.tabs.update(existing.tabId, { active: true });
    if (existing.windowId !== undefined && existing.windowId >= 0) {
      await chrome.windows.update(existing.windowId, { focused: true });
    }
    return { ok: true, tabId: existing.tabId, reused: true };
  }
  const tab = await chrome.tabs.create({ url: appUrl });
  return { ok: true, tabId: tab.id, reused: false };
}

// runtime.getContexts lists this extension's own pages without the "tabs" permission.
async function findAppTab(appUrl) {
  if (!chrome.runtime.getContexts) return null;
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["TAB"] });
  const match = contexts.find((context) => context.tabId >= 0 && String(context.documentUrl || "").startsWith(appUrl));
  return match ? { tabId: match.tabId, windowId: match.windowId } : null;
}
