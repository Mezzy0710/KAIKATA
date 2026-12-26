// User-triggered seller wants-stock capture. No DOM or network work happens at load.
// The injected parser's walker enforces sequential requests, pauses and the page limit.
(() => {
  const KEY = "cartforgeCandidatesV1";
  const FRESH_MS = 24 * 60 * 60 * 1000;
  // Offers count for 24 hours. Until this age a capture still says when a seller was read and from which
  // country they ship; after it the capture is deleted. A confirmed plan holds its own copy of every offer.
  const KEEP_MS = 7 * FRESH_MS;
  let busy = false;

  function tryBegin() {
    if (busy) return false;
    busy = true;
    return true;
  }

  function end() {
    busy = false;
  }

  // Only what was really read is stock. Same check as src/offer-check.mjs (a test keeps both equal):
  // the app applies it again, because older captures are already stored.
  const isReadableOffer = (offer) => unreadPart(offer) === "";
  // What of an offer could not be read; "" when all of it was.
  function unreadPart(offer) {
    if (!(/^\d+$/.test(String(offer?.idArticle ?? "")) && Number(offer.idArticle) > 0)) return "article number";
    if (String(offer.cardName ?? "").trim() === "") return "name";
    if (!(offer.stockUnknown !== true && Number.isInteger(offer.available) && offer.available > 0)) return "quantity";
    return Number.isFinite(offer.price) && offer.price >= 0 ? "" : "price";
  }
  const unreadNote = (offer) => `${String(offer?.cardName || "").trim() || "Unnamed card"}: ${unreadPart(offer) || "another seller or list"}`;

  // Why a capture is not the seller's whole stock; null when it is.
  function partialReason({ result, rejected, allPagesRead, pagesTogether, hits, moreThan, offerCount, repeated, filtered, notes }) {
    const reasons = [];
    if (filtered) reasons.push("A filter was set on the seller's page, so other offers may be missing. Clear it and read the stock again.");
    if (result?.stoppedReason) reasons.push(result.stoppedReason);
    else if (!allPagesRead && pagesTogether) reasons.push("Its pages were read one at a time, so KAIKATA cannot tell whether every offer is still there.");
    if (rejected) reasons.push(`${rejected} ${rejected === 1 ? "offer was" : "offers were"} left out: the price, quantity or article number could not be read${notes.length ? ` (${notes.slice(0, 3).join(", ")}${notes.length > 3 ? ", …" : ""})` : ""}.`);
    else if (!reasons.length && allPagesRead && hits === null && moreThan) reasons.push(`Cardmarket only says that there are more than ${moreThan} offers, so KAIKATA cannot tell whether it saw them all.`);
    else if (!reasons.length && allPagesRead && hits === null) reasons.push("KAIKATA could not read how many offers the seller has. Set Cardmarket to English and read the stock again.");
    // Every page was read, but not every announced offer: say that, not that pages are missing.
    else if (!reasons.length && allPagesRead && hits !== null && offerCount < hits) {
      reasons.push(`The page lists ${hits} ${hits === 1 ? "offer" : "offers"}, KAIKATA could read ${offerCount}.${repeated > 0 ? ` ${repeated === 1 ? "1 offer was" : `${repeated} offers were`} on two pages, so others were on none.` : ""}`);
    }
    return reasons.join(" ") || null;
  }

  // Only when stock is stored, so that no page is told about a change while nobody reads anything.
  function withoutOld(captures, now) {
    return Object.fromEntries(Object.entries(captures).filter(([, entry]) => now - Date.parse(entry?.capturedAt) <= KEEP_MS));
  }

  // mergeRecent: a single page of a seller. It adds to an earlier capture only while the pages
  // together are not the whole stock; otherwise what was read now replaces the old offers.
  async function storeResult({ meta, result, storage, now = Date.now(), mergeRecent = false }) {
    if (!meta?.sellerName || !meta?.wantsListId) throw new Error("Seller or wants list is missing from the capture.");
    const stored = await storage.get(KEY);
    const captures = { ...(stored?.[KEY] || {}) };
    const sellerKey = meta.sellerName.toLowerCase();
    const previous = captures[sellerKey];
    const hits = Number.isFinite(meta.hits) ? meta.hits : null;
    const totalPages = result?.totalPages ?? meta.pages ?? 1;
    const pagesFetched = Number(result?.pagesFetched) || 0;
    // Of all pages that were read (a walk), or of the one page.
    const { filtered = null, cartEmpty = null } = result?.meta || meta;
    const allPagesRead = !result?.stoppedReason && pagesFetched > 0 && pagesFetched >= totalPages;

    const readNow = new Map();
    let rejected = Number(result?.rejectedOffers) || 0;
    const notes = [...(result?.rejectedNotes || [])];
    for (const offer of result?.offers || []) {
      if (isReadableOffer(offer)) readNow.set(offer.idArticle, mergeRecent ? { ...offer, page: meta.page } : offer);
      else { rejected += 1; notes.push(unreadNote(offer)); }
    }
    // Which pages the capture consists of; a walk always reads them from the first one on.
    const pagesOf = (entry) => entry.pagesRead || Array.from({ length: Number(entry.pagesFetched) || 0 }, (_, index) => index + 1);
    const merge = mergeRecent && !allPagesRead && previous?.wantsListId === meta.wantsListId
      && now - Date.parse(previous.capturedAt) <= FRESH_MS
      && Boolean(previous.filtered) === Boolean(filtered)
      && previous.complete !== true && previous.totalPages === totalPages && pagesOf(previous).length < totalPages;
    const pagesRead = mergeRecent ? [...new Set([...(merge ? pagesOf(previous) : []), meta.page])].sort((a, b) => a - b) : null;
    const kept = merge ? (previous.offers || []).filter((offer) => isReadableOffer(offer) && offer.page !== meta.page) : [];
    const byId = new Map([...kept.map((offer) => [offer.idArticle, offer]), ...readNow]);

    // Judged by the offers read now, never by older ones that were kept.
    const complete = rejected === 0 && hits !== null && filtered !== true
      && (result?.complete === true || (allPagesRead && readNow.size >= hits));
    const entry = {
      sellerName: meta.sellerName,
      sellerCountry: meta.sellerCountry || previous?.sellerCountry || "",
      wantsListId: meta.wantsListId,
      capturedAt: new Date(now).toISOString(),
      hits,
      totalPages,
      pagesFetched,
      ...(pagesRead ? { pagesRead } : {}),
      rejectedOffers: rejected,
      stoppedReason: complete ? null : partialReason({ result, rejected, allPagesRead, pagesTogether: pagesRead?.length >= totalPages, hits, moreThan: meta.moreThan, offerCount: readNow.size,
        repeated: (Number(result?.rowsRead) || 0) - readNow.size - rejected, filtered: filtered === true, notes }),
      complete,
      // What a missing article proves: see replay in src/wizard-results.mjs.
      filtered,
      cartEmpty: merge && previous.cartEmpty !== true ? previous.cartEmpty ?? null : cartEmpty,
      offers: [...byId.values()]
    };
    await storage.set({ [KEY]: { ...withoutOld(captures, now), [sellerKey]: entry } });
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
    return { ok: true, sellerName: meta.sellerName, offerCount: entry.offers.length, rejectedOffers: entry.rejectedOffers,
      pagesFetched: result.pagesFetched, stoppedReason: entry.stoppedReason };
  }

  globalThis.CartforgeStockCapture = { capture, storeResult, isReadableOffer, unreadNote, tryBegin, end, KEY };
  if (typeof module !== "undefined") module.exports = globalThis.CartforgeStockCapture;
})();
