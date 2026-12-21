// User-triggered seller wants-stock capture. No DOM or network work happens at load.
// The injected parser's walker enforces sequential requests, pauses and the page limit.
(() => {
  const KEY = "cartforgeCandidatesV1";
  const FRESH_MS = 24 * 60 * 60 * 1000;
  let busy = false;

  function tryBegin() {
    if (busy) return false;
    busy = true;
    return true;
  }

  function end() {
    busy = false;
  }

  async function storeResult({ meta, result, storage, now = Date.now(), mergeRecent = false }) {
    if (!meta?.sellerName || !meta?.wantsListId) throw new Error("Seller or wants list is missing from the capture.");
    const stored = await storage.get(KEY);
    const captures = { ...(stored?.[KEY] || {}) };
    const sellerKey = meta.sellerName.toLowerCase();
    const previous = captures[sellerKey];
    const merge = mergeRecent && previous?.wantsListId === meta.wantsListId
      && now - Date.parse(previous.capturedAt) <= FRESH_MS;
    const byId = new Map((merge ? previous.offers || [] : []).map((offer) => [offer.idArticle, offer]));
    for (const offer of result?.offers || []) byId.set(offer.idArticle, offer);
    const entry = {
      sellerName: meta.sellerName,
      sellerCountry: meta.sellerCountry || previous?.sellerCountry || "",
      wantsListId: meta.wantsListId,
      capturedAt: new Date(now).toISOString(),
      hits: Number.isFinite(meta.hits) ? meta.hits : null,
      totalPages: result?.totalPages ?? meta.pages ?? 1,
      pagesFetched: Number(result?.pagesFetched) || 0,
      stoppedReason: result?.stoppedReason || null,
      complete: result?.complete === true || (!result?.stoppedReason && meta.hits == null),
      offers: [...byId.values()]
    };
    captures[sellerKey] = entry;
    await storage.set({ [KEY]: captures });
    return entry;
  }

  async function capture({ parser, mode, pageUrl, html, fetchPage, sleep, storage, now = Date.now() }) {
    if (mode !== "full" && mode !== "page") return { ok: false, error: "Unknown stock capture mode." };
    const current = parser.parseWantsPage(html, pageUrl, new Date(now).toISOString());
    const meta = current.meta;
    if (current.isChallenge || !meta.sellerName || !meta.wantsListId) {
      return { ok: false, error: "This is not a readable seller wants page." };
    }
    const result = mode === "full"
      ? await parser.walkWantsPages({ startUrl: pageUrl, fetchPage, sleep, capturedAt: new Date(now).toISOString() })
      : { offers: current.offers, pagesFetched: 1, totalPages: meta.pages, stoppedReason: null };
    if (!result.offers.length && meta.hits !== 0) {
      return { ok: false, error: result.stoppedReason || "No offers found on this page.", stoppedReason: result.stoppedReason || null };
    }
    const entry = await storeResult({ meta, result, storage, now, mergeRecent: mode === "page" });
    return { ok: true, sellerName: meta.sellerName, offerCount: entry.offers.length,
      pagesFetched: result.pagesFetched, stoppedReason: result.stoppedReason || null };
  }

  globalThis.CartforgeStockCapture = { capture, storeResult, tryBegin, end, KEY };
  if (typeof module !== "undefined") module.exports = globalThis.CartforgeStockCapture;
})();
