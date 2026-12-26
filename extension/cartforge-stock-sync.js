// Bounded, sequential multi-seller stock synchronization. Network access is injected by
// stock-sync-content.js, so this module is deterministic under simulated requests in Node.
(() => {
  const DEFAULT_PAGE_BUDGET = 100;
  const MAX_PAGE_BUDGET = 100;
  const FRESH_MS = 24 * 60 * 60 * 1000;
  const STOCK_SYNC_LOCK_KEY = "cartforgeSellerStockSyncLockV1";
  const BASE_URL = "https://www.cardmarket.com";
  const CANDIDATES_KEY = "cartforgeCandidatesV1";

  function sellerKey(name) {
    return String(name || "").trim().toLowerCase();
  }

  function fresh(capture, now) {
    const time = Date.parse(capture?.capturedAt || "");
    return Number.isFinite(time) && time <= now && now - time <= FRESH_MS;
  }

  function reusable(capture, wantsListId, now) {
    return Boolean(capture && fresh(capture, now)
      && String(capture.wantsListId || "") === String(wantsListId || "")
      && (capture.complete === true || (capture.hits === 0 && capture.filtered !== true)));
  }

  function validTarget(target) {
    try {
      const url = new URL(String(target?.url || ""), BASE_URL);
      const seller = url.pathname.match(/\/Users\/([^/]+)\/Offers\/Singles\/?$/i)?.[1];
      const name = decodeURIComponent(seller || "");
      const wantsListId = url.searchParams.get("idWantslist") || "";
      return url.protocol === "https:"
        && /(^|\.)cardmarket\.com$/i.test(url.hostname)
        && sellerKey(name) === sellerKey(target?.sellerName)
        && /^\d+$/.test(wantsListId)
        && wantsListId === String(target?.wantsListId || "")
        && url.searchParams.get("sortBy") === "name_asc"
        ? { ok: true, url: url.toString(), sellerName: name, wantsListId }
        : { ok: false };
    } catch {
      return { ok: false };
    }
  }

  function validatedOffers(offers, target) {
    const accepted = [];
    const notes = [];
    for (const offer of Array.isArray(offers) ? offers : []) {
      const idArticle = String(offer?.idArticle || "");
      const valid = sellerKey(offer?.sellerName) === sellerKey(target.sellerName)
        && String(offer?.wantsListId || "") === target.wantsListId
        && globalThis.CartforgeStockCapture.isReadableOffer(offer);
      if (!valid) {
        notes.push(globalThis.CartforgeStockCapture.unreadNote(offer));
        continue;
      }
      accepted.push({ ...offer, idArticle, sellerName: target.sellerName, wantsListId: target.wantsListId });
    }
    return { offers: accepted, rejected: notes.length, notes };
  }

  function isRateOrAccessStop(reason) {
    return /HTTP 429|login page|check or error page|different seller or wants list|HTTP [45]\d\d|Network error/i.test(String(reason || ""));
  }

  async function run({
    parser,
    capture,
    targets = [],
    maxPages = DEFAULT_PAGE_BUDGET,
    fetchPage,
    sleep,
    random = Math.random,
    storage,
    now = Date.now(),
    isCancelled = () => false,
    onProgress = () => {}
  }) {
    const requestedBudget = Number.isFinite(Number(maxPages)) ? Math.floor(Number(maxPages)) : DEFAULT_PAGE_BUDGET;
    const pageBudget = Math.max(1, Math.min(requestedBudget, MAX_PAGE_BUDGET));
    const stored = await storage.get(CANDIDATES_KEY);
    const captures = { ...(stored?.[CANDIDATES_KEY] || {}) };
    const unique = new Map();
    const rejectedTargets = [];
    for (const target of targets) {
      const checked = validTarget(target);
      if (!checked.ok) {
        rejectedTargets.push(String(target?.sellerName || "Unknown seller"));
        continue;
      }
      const key = sellerKey(checked.sellerName);
      if (!unique.has(key)) unique.set(key, { ...checked, originalUrl: checked.url });
    }
    const allTargets = [...unique.values()];
    const cached = [];
    const pending = [];
    for (const target of allTargets) {
      const entry = captures[sellerKey(target.sellerName)];
      if (reusable(entry, target.wantsListId, now)) cached.push(target.sellerName);
      else pending.push(target);
    }

    let pagesFetched = 0;
    let offersSaved = 0;
    let completedSellers = 0;
    let stoppedReason = "";
    let cancelled = false;
    let previousSellerFetched = false;
    const savedSellers = [];
    const cutShort = []; // sellers with more pages than their share: { target, result }

    onProgress({ phase: "started", sellerCount: allTargets.length, cachedSellers: cached.length, pagesFetched, pageBudget, offersSaved });

    // Reads up to `allowance` pages of one seller and stores what was read. resume: the seller's earlier
    // result in this run. Returns false when the whole run has to stop.
    async function readSeller(target, index, allowance, resume = null) {
      const beforePages = pagesFetched, alreadyRead = resume?.pagesFetched || 0;
      const known = resume ? savedSellers.find((entry) => entry.key === sellerKey(target.sellerName)) : null;
      const beforeOffers = offersSaved - (known?.offerCount || 0);
      const result = await parser.walkWantsPages({
        startUrl: target.originalUrl,
        fetchPage,
        sleep,
        random,
        maxPages: allowance,
        resume,
        isCancelled,
        capturedAt: new Date(now).toISOString(),
        onProgress: (progress) => onProgress({
          phase: progress.waitingMs ? "waiting-page" : "page",
          sellerName: target.sellerName,
          sellerIndex: index + 1,
          sellerCount: pending.length,
          page: progress.page,
          sellerPages: progress.totalPages,
          pagesFetched: beforePages + (progress.page || 0) - alreadyRead,
          pageBudget,
          waitingMs: progress.waitingMs || 0,
          offersSaved: beforeOffers + (progress.offers || 0)
        })
      });
      const pagesNow = result.pagesFetched - alreadyRead;
      pagesFetched += pagesNow;
      previousSellerFetched ||= pagesNow > 0;
      if (isCancelled()) {
        cancelled = true;
        stoppedReason = "Stopped by you.";
      }

      const actualSeller = sellerKey(result.meta?.sellerName);
      const actualList = String(result.meta?.wantsListId || "");
      if (result.pagesFetched && (actualSeller !== sellerKey(target.sellerName) || actualList !== target.wantsListId)) {
        stoppedReason = "Cardmarket returned a different seller or wants list. The run stopped.";
      }
      const validation = validatedOffers(result.offers, target);
      const noValidatedRows = result.meta?.hits > 0 && validation.offers.length === 0;
      const saveResult = {
        ...result,
        offers: validation.offers,
        rejectedOffers: validation.rejected,
        rejectedNotes: validation.notes,
        stoppedReason: result.stoppedReason || (noValidatedRows ? "No parsed offer passed validation." : null),
        complete: !result.stoppedReason && !noValidatedRows && validation.offers.length >= (result.meta?.hits ?? Infinity)
      };
      if (result.meta && result.pagesFetched > 0) {
        const entry = await capture.storeResult({ meta: result.meta, result: saveResult, storage, now });
        offersSaved = beforeOffers + validation.offers.length;
        const saved = known || { key: sellerKey(target.sellerName) };
        Object.assign(saved, { sellerName: entry.sellerName, offerCount: validation.offers.length, rejected: validation.rejected, complete: entry.complete, pagesFetched: entry.pagesFetched,
          pagesLeft: Math.max(0, (result.totalPages || 0) - result.pagesFetched), stoppedReason: entry.complete ? null : entry.stoppedReason || "Some of its pages were not read." });
        if (!known) {
          savedSellers.push(saved);
          completedSellers += 1;
        }
        if (pagesNow >= allowance && saved.pagesLeft > 0) cutShort.push({ target, index, result, pagesLeft: saved.pagesLeft });
      }

      onProgress({
        phase: "seller-complete",
        sellerName: target.sellerName,
        sellerIndex: index + 1,
        sellerCount: pending.length,
        pagesFetched,
        pageBudget,
        offersSaved,
        savedSellerCount: savedSellers.length,
        cachedSellers: cached.length,
        rejectedOffers: rejectedCount(),
        stoppedReason: result.stoppedReason || stoppedReason
      });
      if (cancelled || isRateOrAccessStop(result.stoppedReason) || isRateOrAccessStop(stoppedReason)) {
        stoppedReason ||= result.stoppedReason || "The run stopped because Cardmarket access was interrupted.";
        return false;
      }
      return true;
    }
    const rejectedCount = () => savedSellers.reduce((sum, seller) => sum + seller.rejected, 0);

    // First every seller gets an equal share of the pages that are left, so none goes without.
    let going = true;
    for (let index = 0; going && index < pending.length; index += 1) {
      const target = pending[index];
      if (isCancelled()) {
        cancelled = true;
        stoppedReason = "Stopped by you.";
        break;
      }
      if (pagesFetched >= pageBudget) break;

      if (previousSellerFetched) {
        const waitingMs = 2000 + Math.floor(Math.max(0, Math.min(0.999999, Number(random()) || 0)) * 2001);
        onProgress({ phase: "waiting", sellerName: target.sellerName, sellerIndex: index + 1, sellerCount: pending.length, pagesFetched, pageBudget, waitingMs, offersSaved });
        await sleep(waitingMs);
        if (isCancelled()) {
          cancelled = true;
          stoppedReason = "Stopped by you.";
          break;
        }
      }
      going = await readSeller(target, index, Math.max(1, Math.floor((pageBudget - pagesFetched) / (pending.length - index))));
    }
    // Then the pages others did not need finish the sellers that were cut short, the nearly finished first.
    for (const { target, index, result, pagesLeft } of cutShort.splice(0).sort((a, b) => a.pagesLeft - b.pagesLeft)) {
      if (!going || pagesFetched >= pageBudget) break;
      going = await readSeller(target, index, Math.min(pagesLeft, pageBudget - pagesFetched), result);
    }

    // What the budget left over. A seller nobody opened has at least one page.
    const skippedSellers = Math.max(0, pending.length - completedSellers);
    const unfinished = savedSellers.filter((seller) => seller.pagesLeft > 0);
    const sellersLeft = unfinished.length + skippedSellers;
    const pagesLeft = unfinished.reduce((sum, seller) => sum + seller.pagesLeft, 0) + skippedSellers;
    if (!stoppedReason && sellersLeft && pagesFetched >= pageBudget) {
      stoppedReason = `One check reads at most ${pageBudget} pages. ${sellersLeft === 1 ? "1 seller is" : `${sellersLeft} sellers are`} not finished, with ${skippedSellers ? "at least " : ""}${pagesLeft} more ${pagesLeft === 1 ? "page" : "pages"}.`;
    }
    const response = {
      ok: savedSellers.length > 0 || cached.length > 0 || (allTargets.length === 0 && rejectedTargets.length === 0),
      sellerCount: allTargets.length,
      cachedSellers: cached.length,
      completedSellers,
      skippedSellers,
      sellersLeft,
      pagesLeft,
      pagesFetched,
      pageBudget,
      offersSaved,
      rejectedOffers: rejectedCount(),
      savedSellers: savedSellers.map(({ sellerName, offerCount, complete, pagesFetched: pages }) => ({ sellerName, offerCount, complete, pagesFetched: pages })),
      partialSellers: savedSellers.filter((seller) => !seller.complete).map((seller) => ({ sellerName: seller.sellerName, stoppedReason: seller.stoppedReason })),
      rejectedTargets,
      cancelled,
      stoppedReason: stoppedReason || null
    };
    onProgress({ phase: "finished", ...response });
    return response;
  }

  globalThis.CartforgeStockSync = {
    DEFAULT_PAGE_BUDGET,
    MAX_PAGE_BUDGET,
    STOCK_SYNC_LOCK_KEY,
    validTarget,
    reusable,
    validatedOffers,
    run
  };
  if (typeof module !== "undefined") module.exports = globalThis.CartforgeStockSync;
})();
