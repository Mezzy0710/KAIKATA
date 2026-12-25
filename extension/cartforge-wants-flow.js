// KAIKATA wants-stock flow helpers. Pure: no DOM, no chrome.* access.
// Loaded before content-script.js (cart page) and by the panel page (src/host.mjs);
// exposes globalThis.CartforgeWantsFlow.
//
//   cart page  → the seller's wants link
//   panel      → which captures count (fresh + same wants list)
(() => {
  const STALE_MS = 24 * 60 * 60 * 1000;
  const BASE_URL = "https://www.cardmarket.com";

  // Same key as KAIKATA's normalizeOfferKey(cardName) in src/app.mjs: drop a trailing
  // "(…)" such as "(V.3)", lowercase, everything else non-alphanumeric → one space.
  function normalizeCardKey(name) {
    return String(name || "")
      .replace(/\s+\([^)]+\)$/i, "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function wantsListIdFromUrl(url) {
    if (!url) return "";
    try {
      const parsed = new URL(url, BASE_URL);
      for (const [key, value] of parsed.searchParams) {
        if (key.toLowerCase() === "idwantslist" && value) return value;
      }
    } catch {
      // Not a URL.
    }
    return "";
  }

  // links: [{ text, href }] from one cart seller block. The wants link is
  // /<lang>/<game>/Users/<seller>/Offers/Singles?…&idWantslist=<id>; its text is
  // "Seller's Articles on My Wants List" in English (the href test is language-independent).
  function findWantsLink(links = [], baseUrl = BASE_URL) {
    const found = [];
    for (const link of links) {
      let url;
      try {
        url = new URL(String(link?.href || ""), baseUrl);
      } catch {
        continue;
      }
      if (!/\/Users\/[^/]+\/Offers\/Singles\/?$/i.test(url.pathname)) continue;
      const wantsListId = wantsListIdFromUrl(url.toString());
      if (!wantsListId) continue;
      found.push({ wantsUrl: url.toString(), wantsListId, byText: /wants\s*list/i.test(String(link?.text || "")) });
    }
    const best = found.find((entry) => entry.byText) || found[0];
    return best ? { wantsUrl: best.wantsUrl, wantsListId: best.wantsListId } : { wantsUrl: "", wantsListId: "" };
  }

  function uniqueIds(values) {
    return [...new Set(values.map((value) => String(value || "")).filter(Boolean))];
  }

  function isFresh(capture, now = Date.now()) {
    const time = Date.parse(capture?.capturedAt || "");
    return Number.isFinite(time) && now - time <= STALE_MS;
  }

  function captureList(captures) {
    if (Array.isArray(captures)) return captures.filter(Boolean);
    return Object.values(captures || {}).filter(Boolean);
  }

  // What goes to KAIKATA: captures < 24 h old whose wants list is one of the cart's.
  // Without wantsListIds (older extension, pasted cart) only the age rule applies.
  function filterCapturesForTransfer(captures, wantsListIds, now = Date.now()) {
    const ids = new Set(uniqueIds(Array.isArray(wantsListIds) ? wantsListIds : []));
    const fallback = ids.size === 0;
    const excluded = { stale: 0, otherWantsList: 0 };
    const sellers = [];
    for (const capture of captureList(captures)) {
      if (!Array.isArray(capture.offers)) continue;
      if (!isFresh(capture, now)) {
        excluded.stale += 1;
        continue;
      }
      if (!fallback && !ids.has(String(capture.wantsListId || ""))) {
        excluded.otherWantsList += 1;
        continue;
      }
      sellers.push(capture);
    }
    return { sellers, excluded, fallback };
  }

  globalThis.CartforgeWantsFlow = { STALE_MS, normalizeCardKey, wantsListIdFromUrl, findWantsLink, isFresh, filterCapturesForTransfer };
})();
