// The panel starts one bounded run through this content script on an already-open
// Cardmarket tab: sellers' pages, or the pages of single cards. Both share one lock, so only one of them
// runs at a time. All GET requests stay in the page context with its cookies.
(() => {
  const Parser = globalThis.CartforgeWantsParser;
  const Capture = globalThis.CartforgeStockCapture;
  const Sync = globalThis.CartforgeStockSync;
  const Cards = globalThis.CartforgeCardSync;
  const Access = globalThis.CartforgeAccess;
  if (!Parser || !Capture || !Sync || !Access) return;
  // After a refusal: a page of Cardmarket that opened normally in a tab lets the next press ask again.
  // On a page in another language KAIKATA does nothing at all.
  if (!globalThis.CartforgeLanguage?.refusal(location.href, document.documentElement.lang)) {
    void Access.pageOpened({ storage: chrome.storage.local, document }).catch(() => {});
  }
  const JOBS = {
    KAIKATA_SYNC_SELLER_STOCK: { kind: "sellers", progress: "KAIKATA_SELLER_STOCK_SYNC_PROGRESS", start: (options) => Sync.run({ parser: Parser, capture: Capture, ...options }) },
    ...(Cards ? { KAIKATA_READ_CARD_PAGES: { kind: "cards", progress: "KAIKATA_CARD_PAGES_PROGRESS",
      start: (options) => Cards.run({ parser: globalThis.CartforgeCardParser, isReadableOffer: Capture.isReadableOffer, ...options }) } } : {})
  };

  let active = null;
  const LOCK_KEY = Sync.STOCK_SYNC_LOCK_KEY;
  const LOCK_STALE_MS = 60_000;

  async function readLiveLock(now = Date.now()) {
    const stored = await chrome.storage.local.get(LOCK_KEY);
    const lock = stored?.[LOCK_KEY];
    const heartbeat = Number(lock?.heartbeatAt);
    return lock && Number.isFinite(heartbeat) && now - heartbeat <= LOCK_STALE_MS && now >= heartbeat ? lock : null;
  }

  async function ownsLock(runId, tabId) {
    const lock = await readLiveLock();
    return lock?.runId === runId && lock?.tabId === tabId;
  }

  async function releaseLock(runId, tabId) {
    const lock = await readLiveLock();
    if (lock?.runId === runId && lock?.tabId === tabId) await chrome.storage.local.remove(LOCK_KEY);
  }

  function emit({ runId, tabId, job }, progress) {
    try {
      const sent = chrome.runtime.sendMessage({ type: job.progress, runId, tabId, progress });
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
    const job = Object.hasOwn(JOBS, message?.type) ? JOBS[message.type] : null;
    if (!job) return false;
    const run = {
      runId: String(message.runId || ""),
      tabId: message.tabId,
      job,
      captureBusyAcquired: false,
      cancelled: false,
      abortController: null,
      waiters: new Set(),
      cancel() {
        this.cancelled = true;
        this.abortController?.abort();
        for (const wake of [...this.waiters]) wake();
      }
    };
    const tabId = message.tabId;
    if (!Number.isInteger(tabId) || tabId < 0) {
      sendResponse({ ok: false, code: "no-tab", error: "Could not identify the Cardmarket tab." });
      return false;
    }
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
    run.reader = Access.createReader({ storage: chrome.storage.local,
      fetchPage: (url) => fetch(url, { credentials: "include", redirect: "follow", signal: run.abortController?.signal }) });
    const fetchPage = async (url) => {
      if (!await ownsLock(run.runId, tabId)) throw new Error("Seller stock run lock was lost.");
      await chrome.storage.local.set({ [LOCK_KEY]: { runId: run.runId, kind: job.kind, tabId, startedAt: run.startedAt, heartbeatAt: Date.now() } });
      const controller = new AbortController();
      run.abortController = controller;
      try {
        return await run.reader.read(url);
      } finally {
        if (run.abortController === controller) run.abortController = null;
      }
    };

    (async () => {
      if (active || !Capture.tryBegin()) throw Object.assign(new Error("A seller stock capture is already running."), { code: "busy" });
      run.captureBusyAcquired = true;
      const live = await readLiveLock();
      if (live) throw Object.assign(new Error("Stock check running in another Cardmarket tab."), { code: "busy" });
      const tooEarly = await run.reader.blocked();
      if (tooEarly) return tooEarly;
      run.startedAt = Date.now();
      await chrome.storage.local.set({ [LOCK_KEY]: { runId: run.runId, kind: job.kind, tabId, startedAt: run.startedAt, heartbeatAt: run.startedAt } });
      if (!await ownsLock(run.runId, tabId)) throw Object.assign(new Error("A seller stock capture is already running in another tab."), { code: "busy" });
      active = run;
      if (job.kind === "sellers") emit(run, { phase: "started", sellerCount: (message.targets || []).length });
      return job.start({
        targets: message.targets,
        maxPages: message.maxPages,
        fetchPage,
        sleep,
        storage: chrome.storage.local,
        isCancelled: () => run.cancelled,
        onProgress: (progress) => emit(run, progress)
      });
    })().then((result) => sendResponse(run.reader.finish(result)), (error) => sendResponse({ ok: false, code: error?.code || "failed", error: error?.message || "Seller stock sync failed." }))
      .finally(async () => {
        if (active === run) active = null;
        if (run.startedAt) {
          try { await releaseLock(run.runId, tabId); } catch { /* Leave a stale lock if storage is unavailable. */ }
        }
        if (run.captureBusyAcquired) Capture.end();
      });
    return true;
  });
})();
