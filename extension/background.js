const PLAN_STORAGE_KEY = "cartforgeConfirmedPlanV3";
const CHECK_PROGRESS_KEY = "cartforgeCheckProgressV1";
// Toolbar icon: open the KAIKATA side panel (app/panel.html, declared as side_panel.default_path).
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

  // "Transfer to KAIKATA" on the cart page and "Watch with KAIKATA" on product and wants pages.
  // The page has stored what it hands over (cartforgeIncomingCartV1, kaikataWatchIntentV1).
  if (message.type === "CARTFORGE_V3_OPEN_APP" || message.type === "KAIKATA_OPEN_WATCHLIST") {
    return openPanel(sender, sendResponse);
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

// Chrome opens a side panel only as the direct answer to a press: nothing is awaited before open().
function openPanel(sender, sendResponse) {
  const windowId = sender?.tab?.windowId;
  if (!chrome.sidePanel?.open || windowId === undefined) {
    sendResponse({ ok: false, error: "Could not open the side panel." });
    return false;
  }
  chrome.sidePanel.open({ windowId })
    .then(() => sendResponse({ ok: true }))
    .catch((error) => sendResponse({ ok: false, error: error.message || "Could not open the side panel." }));
  return true;
}
