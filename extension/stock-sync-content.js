// The panel starts one bounded run through this content script on an already-open
// Cardmarket tab. All seller-page GET requests stay in the page context with its cookies.
(() => {
  const Parser = globalThis.CartforgeWantsParser;
  const Capture = globalThis.CartforgeStockCapture;
  const Sync = globalThis.CartforgeStockSync;
  if (!Parser || !Capture || !Sync) return;

  let active = null;

  function emit(runId, progress) {
    try {
      const sent = chrome.runtime.sendMessage({ type: "KAIKATA_SELLER_STOCK_SYNC_PROGRESS", runId, progress });
      sent?.catch?.(() => {});
    } catch { /* The panel may have closed; capture and caching continue. */ }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "KAIKATA_CANCEL_SELLER_STOCK_SYNC") {
      if (active && active.runId === message.runId) {
        active.cancel();
        sendResponse({ ok: true, cancelled: true });
      } else {
        sendResponse({ ok: false, cancelled: false });
      }
      return false;
    }
    if (message?.type !== "KAIKATA_SYNC_SELLER_STOCK") return false;
    if (active || !Capture.tryBegin()) {
      sendResponse({ ok: false, code: "busy", error: "A seller stock capture is already running in this tab." });
      return false;
    }

    const run = {
      runId: String(message.runId || ""),
      cancelled: false,
      abortController: null,
      waiters: new Set(),
      cancel() {
        this.cancelled = true;
        this.abortController?.abort();
        for (const wake of [...this.waiters]) wake();
      }
    };
    active = run;
    const sleep = (ms) => new Promise((resolve) => {
      if (run.cancelled) { resolve(); return; }
      const finish = () => {
        clearTimeout(timer);
        run.waiters.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      run.waiters.add(finish);
    });
    const fetchPage = async (url) => {
      const controller = new AbortController();
      run.abortController = controller;
      try {
        return await fetch(url, { credentials: "include", redirect: "follow", signal: controller.signal });
      } finally {
        if (run.abortController === controller) run.abortController = null;
      }
    };

    Sync.run({
      parser: Parser,
      capture: Capture,
      targets: message.targets,
      maxPages: message.maxPages,
      fetchPage,
      sleep,
      storage: chrome.storage.local,
      isCancelled: () => run.cancelled,
      onProgress: (progress) => emit(run.runId, progress)
    }).then(sendResponse, (error) => sendResponse({ ok: false, error: error?.message || "Seller stock sync failed." }))
      .finally(() => {
        if (active === run) active = null;
        Capture.end();
      });
    return true;
  });
})();
