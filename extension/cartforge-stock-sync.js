// Bounded, sequential multi-seller stock synchronization. Network access is injected by
// stock-sync-content.js, so this module is deterministic under simulated requests in Node.
(() => {
  const DEFAULT_PAGE_BUDGET = 40;
  const MAX_PAGE_BUDGET = 40;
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
      && (capture.complete === true || capture.hits === 0));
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
    let rejected = 0;
    for (const offer of Array.isArray(offers) ? offers : []) {
      const idArticle = String(offer?.idArticle || "");
      const available = offer?.available;
      const price = offer?.price;
      const valid = sellerKey(offer?.sellerName) === sellerKey(target.sellerName)
        && String(offer?.wantsListId || "") === target.wantsListId
        && /^\d+$/.test(idArticle)
        && Number(idArticle) > 0
        && String(offer?.cardName || "").trim()
        && offer?.stockUnknown !== true
        && Number.isInteger(available) && available > 0
        && Number.isFinite(price) && price >= 0;
      if (!valid) {
        rejected += 1;
        continue;
      }
      accepted.push({ ...offer, idArticle, sellerName: target.sellerName, wantsListId: target.wantsListId });
    }
    return { offers: accepted, rejected };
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
    let rejectedOffers = 0;
    let stoppedReason = "";
    let cancelled = false;
    let previousSellerFetched = false;
    const savedSellers = [];
    const partialSellers = [];
    let budgetLimited = 0;

    onProgress({ phase: "started", sellerCount: allTargets.length, cachedSellers: cached.length, pagesFetched, pageBudget, offersSaved });
    for (let index = 0; index < pending.length; index += 1) {
      const target = pending[index];
      if (isCancelled()) {
        cancelled = true;
        stoppedReason = "Stopped by you.";
        break;
      }
      if (pagesFetched >= pageBudget) {
        stoppedReason = `Stopped at the ${pageBudget}-page run budget.`;
        break;
      }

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

      const sellersLeft = pending.length - index;
      const allowance = Math.max(1, Math.floor((pageBudget - pagesFetched) / sellersLeft));
      const beforePages = pagesFetched;
      const result = await parser.walkWantsPages({
        startUrl: target.originalUrl,
        fetchPage,
        sleep,
        random,
        maxPages: allowance,
        isCancelled,
        capturedAt: new Date(now).toISOString(),
        onProgress: (progress) => onProgress({
          phase: progress.waitingMs ? "waiting-page" : "page",
          sellerName: target.sellerName,
          sellerIndex: index + 1,
          sellerCount: pending.length,
          page: progress.page,
          sellerPages: progress.totalPages,
          pagesFetched: beforePages + (progress.page || 0),
          pageBudget,
          waitingMs: progress.waitingMs || 0,
          offersSaved: offersSaved + (progress.offers || 0)
        })
      });
      pagesFetched += result.pagesFetched;
      previousSellerFetched ||= result.pagesFetched > 0;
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
      rejectedOffers += validation.rejected;
      const noValidatedRows = result.meta?.hits > 0 && validation.offers.length === 0;
      const saveResult = {
        ...result,
        offers: validation.offers,
        stoppedReason: result.stoppedReason || (noValidatedRows ? "No parsed offer passed validation." : null),
        complete: !result.stoppedReason && !noValidatedRows && (result.meta?.hits == null || validation.offers.length >= result.meta.hits)
      };
      if (result.meta && result.pagesFetched > 0) {
        const entry = await capture.storeResult({ meta: result.meta, result: saveResult, storage, now });
        offersSaved += validation.offers.length;
        savedSellers.push({ sellerName: entry.sellerName, offerCount: validation.offers.length, complete: entry.complete, pagesFetched: entry.pagesFetched });
        // Only a seller with more pages than its share was cut short by the budget.
        if (result.pagesFetched >= allowance && result.totalPages > allowance) budgetLimited += 1;
        if (!entry.complete) partialSellers.push({ sellerName: entry.sellerName, stoppedReason: entry.stoppedReason || "Some of its pages were not read." });
        completedSellers += 1;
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
        rejectedOffers,
        stoppedReason: result.stoppedReason || stoppedReason
      });
      if (cancelled || isRateOrAccessStop(result.stoppedReason) || isRateOrAccessStop(stoppedReason)) {
        stoppedReason ||= result.stoppedReason || "The run stopped because Cardmarket access was interrupted.";
        break;
      }
    }

    if (!stoppedReason && pagesFetched >= pageBudget && completedSellers < pending.length) {
      stoppedReason = `Stopped at the ${pageBudget}-page run budget; some sellers were skipped.`;
    } else if (!stoppedReason && budgetLimited) {
      stoppedReason = `The ${pageBudget}-page budget left partial captures for ${budgetLimited} seller(s).`;
    }
    const response = {
      ok: savedSellers.length > 0 || cached.length > 0 || (allTargets.length === 0 && rejectedTargets.length === 0),
      sellerCount: allTargets.length,
      cachedSellers: cached.length,
      completedSellers,
      skippedSellers: Math.max(0, pending.length - completedSellers),
      pagesFetched,
      pageBudget,
      offersSaved,
      rejectedOffers,
      savedSellers,
      partialSellers,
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
