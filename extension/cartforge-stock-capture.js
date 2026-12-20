// User-triggered seller wants-stock capture. No DOM or network work happens at load.
// The injected parser's walker enforces sequential requests, pauses and the page limit.
(() => {
  const KEY = "cartforgeCandidatesV1";
  const FRESH_MS = 24 * 60 * 60 * 1000;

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
    if (!result.offers.length) {
      return { ok: false, error: result.stoppedReason || "No offers found on this page.", stoppedReason: result.stoppedReason || null };
    }
    const stored = await storage.get(KEY);
    const captures = { ...(stored?.[KEY] || {}) };
    const sellerKey = meta.sellerName.toLowerCase();
    const previous = captures[sellerKey];
    const merge = mode === "page" && previous?.wantsListId === meta.wantsListId
      && now - Date.parse(previous.capturedAt) <= FRESH_MS;
    const byId = new Map((merge ? previous.offers || [] : []).map((offer) => [offer.idArticle, offer]));
    for (const offer of result.offers) byId.set(offer.idArticle, offer);
    const entry = {
      sellerName: meta.sellerName,
      sellerCountry: meta.sellerCountry || previous?.sellerCountry || "",
      wantsListId: meta.wantsListId,
      capturedAt: new Date(now).toISOString(),
      hits: meta.hits,
      totalPages: result.totalPages ?? meta.pages,
      pagesFetched: result.pagesFetched,
      stoppedReason: result.stoppedReason || null,
      offers: [...byId.values()]
    };
    captures[sellerKey] = entry;
    await storage.set({ [KEY]: captures });
    return { ok: true, sellerName: meta.sellerName, offerCount: entry.offers.length,
      pagesFetched: result.pagesFetched, stoppedReason: result.stoppedReason || null };
  }

  globalThis.CartforgeStockCapture = { capture, KEY };
  if (typeof module !== "undefined") module.exports = globalThis.CartforgeStockCapture;
})();
