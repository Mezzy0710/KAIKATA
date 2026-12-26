// The side panel sends this message only after the user clicks a capture button.
(() => {
  const Parser = globalThis.CartforgeWantsParser;
  const Capture = globalThis.CartforgeStockCapture;
  const Access = globalThis.CartforgeAccess;
  if (!Parser || !Capture || !Access) return;
  const LOCK_KEY = "cartforgeSellerStockSyncLockV1";
  const LOCK_STALE_MS = 60_000;

  async function hasLiveStockSyncLock() {
    const stored = await chrome.storage.local.get(LOCK_KEY);
    const lock = stored?.[LOCK_KEY];
    const heartbeat = Number(lock?.heartbeatAt);
    const now = Date.now();
    return Boolean(lock && Number.isFinite(heartbeat) && now >= heartbeat && now - heartbeat <= LOCK_STALE_MS);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "KAIKATA_CAPTURE_WANTS_STOCK") return false;
    const refused = globalThis.CartforgeLanguage.refusal(location.href, document.documentElement.lang);
    if (refused) { sendResponse(refused); return false; }
    (async () => {
      if (await hasLiveStockSyncLock()) return { ok: false, code: "busy", error: "Stock check running in another Cardmarket tab." };
      if (!Capture.tryBegin()) return { ok: false, code: "busy", error: "Stock capture is already running." };
      try {
        const reader = Access.createReader({ storage: chrome.storage.local, fetchPage: (url) => fetch(url, { credentials: "include", redirect: "follow" }) });
        const tooEarly = message.mode === "full" ? await reader.blocked() : null;
        return tooEarly || reader.finish(await Capture.capture({
          parser: Parser,
          mode: message.mode,
          pageUrl: location.href,
          html: document.documentElement.outerHTML,
          fetchPage: (url) => reader.read(url),
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          storage: chrome.storage.local
        }));
      } finally { Capture.end(); }
    })().then(sendResponse, (error) => sendResponse({ ok: false, error: error?.message || "Stock capture failed." }));
    return true;
  });
})();
