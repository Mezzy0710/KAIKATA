import { wantsPageUrl, normalizeSellerName } from "./candidates.mjs?v=20261227c1";

export const DEFAULT_SELLER_STOCK_PAGE_BUDGET = 100;
// For the time estimate only: a page holds 20 offers, and a seller of one list seldom has more than 60.
const LIKELY_PAGES_PER_SELLER = 3;
export const SELLER_STOCK_CAPTURE_TTL_MS = 24 * 60 * 60 * 1000;

function usableSellerName(value) {
  const name = String(value || "").trim();
  return Boolean(name && !/^wizard seller\s+\d+$/i.test(name) && !/^seller\s+\d+$/i.test(name));
}

export function deriveSellerStockSource({ parsedSellers = [], parsedSource = "", wizardCapture = null, now = Date.now() } = {}) {
  const cartNames = uniqueSellerRows(parsedSellers);
  if (cartNames.length) {
    return {
      source: /wizard/i.test(String(parsedSource)) ? "Wizard result" : "cart",
      sellers: cartNames,
      staleWizard: false,
      missingSellerCount: countUnavailableSellerNames(parsedSellers)
    };
  }
  const wizardTime = Date.parse(wizardCapture?.capturedAt || "");
  const wizardFresh = Number.isFinite(wizardTime) && wizardTime <= now && now - wizardTime <= SELLER_STOCK_CAPTURE_TTL_MS;
  if (!wizardFresh) {
    return { source: "", sellers: [], staleWizard: Boolean(wizardCapture), missingSellerCount: 0 };
  }
  const wizardNames = uniqueSellerRows(wizardCapture?.data?.sellers || []);
  return {
    source: wizardNames.length ? "Wizard result" : "",
    sellers: wizardNames,
    staleWizard: false,
    missingSellerCount: countUnavailableSellerNames(wizardCapture?.data?.sellers || [])
  };
}

export function buildSellerStockPlan({ sellers = [], source = "cart", wantsListId = "", captures = [], now = Date.now(), pageBudget = DEFAULT_SELLER_STOCK_PAGE_BUDGET, missingSellerCount = 0 } = {}) {
  const rawId = String(wantsListId || "");
  const id = /^\d+$/.test(rawId) ? rawId : "";
  const budgetNumber = Number(pageBudget);
  const budget = Number.isFinite(budgetNumber)
    ? Math.max(1, Math.min(Math.floor(budgetNumber), DEFAULT_SELLER_STOCK_PAGE_BUDGET))
    : DEFAULT_SELLER_STOCK_PAGE_BUDGET;
  const names = uniqueSellerRows(sellers);
  const byName = new Map((Array.isArray(captures) ? captures : []).map(capture => [normalizeSellerName(capture?.sellerName), capture]));
  const reused = [];
  const targets = [];
  const settled = [];
  for (const seller of names) {
    const capture = byName.get(normalizeSellerName(seller.sellerName));
    if (reusableCapture(capture, id, now)) {
      reused.push({ sellerName: seller.sellerName, offerCount: capture.offers.length, capturedAt: capture.capturedAt });
      continue;
    }
    if (readToTheEnd(capture, id, now)) { settled.push(seller.sellerName); continue; }
    if (!id) continue;
    const url = new URL(wantsPageUrl(seller.sellerName, id));
    url.searchParams.set("sortBy", "name_asc");
    targets.push({ sellerName: seller.sellerName, wantsListId: id, url: url.toString() });
  }
  const minPages = targets.length ? Math.min(targets.length, budget) : 0;
  const maxPages = Math.min(budget, targets.length * LIKELY_PAGES_PER_SELLER);
  const minWaitSeconds = minPages > 1 ? (minPages - 1) * 2 : 0;
  const maxWaitSeconds = maxPages > 1 ? (maxPages - 1) * 4 : 0;
  return {
    source,
    wantsListId: id,
    sellerCount: names.length,
    cachedCount: reused.length,
    cachedOffers: reused.reduce((sum, entry) => sum + entry.offerCount, 0),
    reused,
    settled,
    targets,
    pageBudget: budget,
    minPages,
    maxPages,
    minWaitSeconds,
    maxWaitSeconds,
    estimatedDuration: formatDurationRange(minWaitSeconds, maxWaitSeconds),
    missingSellerNames: Math.max(0, Number(missingSellerCount) || 0),
    canRun: Boolean(id && names.length && targets.length)
  };
}

// The table is on the wants list page only after its button was pressed, and counts for 24 hours.
export function topSellersState(topSellers, now = Date.now()) {
  const age = now - Date.parse(topSellers?.readAt || "");
  return !topSellers?.loaded ? "missing" : age >= 0 && age <= SELLER_STOCK_CAPTURE_TTL_MS ? "loaded" : "old";
}

// Which sellers of the wants list's "Sellers with the Most Cards" table (topSellers of a wants-list
// capture) to check next: those the order does not have yet and whose stock for this list is not
// already loaded. The table has no prices, so this is an order to look in, not a promise to save: most
// copies first, then the cheapest parcel. shippingFrom(country) → € or null.
// The result goes into buildSellerStockPlan as `sellers`; only the user's click starts that check.
export function suggestSellers({ topSellers = null, sellers = [], captures = [], wantsListId = "", shippingFrom = () => null, now = Date.now(), limit = Infinity } = {}) {
  if (topSellersState(topSellers, now) !== "loaded") return [];
  const known = new Set([
    ...sellers.map(({ sellerName }) => normalizeSellerName(sellerName)),
    ...captures.filter((capture) => reusableCapture(capture, wantsListId, now) || readToTheEnd(capture, wantsListId, now)).map(({ sellerName }) => normalizeSellerName(sellerName))
  ]);
  return topSellers.sellers
    .filter(({ sellerName }) => usableSellerName(sellerName) && !known.has(normalizeSellerName(sellerName)))
    .map((seller) => ({ ...seller, shipping: shippingFrom(seller.country) ?? null }))
    .sort((a, b) => b.copies - a.copies || (a.shipping ?? Infinity) - (b.shipping ?? Infinity) || a.sellerName.localeCompare(b.sellerName))
    .slice(0, limit);
}

// Which run the panel follows after reading the cross-tab lock. A live lock wins. Without one,
// the panel keeps its own run while it is still waiting for the tab's answer: the content script
// writes the lock only after it receives the start message, so a missing lock then is normal.
export function adoptedSellerStockRun({ lock = null, busy = false, runId = "", tabId = null } = {}) {
  if (lock?.runId) return { runId: String(lock.runId), tabId: lock.tabId ?? null };
  return busy ? { runId, tabId } : { runId: "", tabId: null };
}

export function reusableCapture(capture, wantsListId, now = Date.now()) {
  const time = Date.parse(capture?.capturedAt || "");
  const age = now - time;
  return Boolean(capture
    && Number.isFinite(time)
    && age >= 0
    && age <= SELLER_STOCK_CAPTURE_TTL_MS
    && String(capture.wantsListId || "") === String(wantsListId || "")
    && Array.isArray(capture.offers)
    && (capture.complete === true || (capture.hits === 0 && capture.filtered !== true)));
}

// Every page was read, and still not every offer the seller has (an unreadable row, a count that does not
// fit). Reading the same pages again leads to the same, so no button offers it while the reading is fresh.
export function readToTheEnd(capture, wantsListId, now = Date.now()) {
  const age = now - Date.parse(capture?.capturedAt || "");
  return Boolean(age >= 0 && age <= SELLER_STOCK_CAPTURE_TTL_MS && String(capture.wantsListId || "") === String(wantsListId || "")
    && capture.complete !== true && capture.filtered !== true && !capture.pagesRead && capture.offers?.length > 0
    && Number(capture.totalPages) > 0 && Number(capture.pagesFetched) >= Number(capture.totalPages));
}

function uniqueSellerRows(sellers) {
  const byName = new Map();
  for (const seller of Array.isArray(sellers) ? sellers : []) {
    const sellerName = String(seller?.sellerName || "").trim();
    const key = normalizeSellerName(sellerName);
    if (usableSellerName(sellerName) && key && !byName.has(key)) byName.set(key, { sellerName });
  }
  return [...byName.values()];
}

function countUnavailableSellerNames(sellers) {
  return (Array.isArray(sellers) ? sellers : []).filter(seller => !usableSellerName(seller?.sellerName)).length;
}

function formatDurationRange(minSeconds, maxSeconds) {
  if (!maxSeconds) return "0 seconds of spacing";
  if (maxSeconds < 60) return `about ${minSeconds}–${maxSeconds} seconds of spacing`;
  if (minSeconds < 60) return `about ${minSeconds} sec–${Math.ceil(maxSeconds / 60)} min of spacing`;
  const minMinutes = Math.floor(minSeconds / 60);
  const maxMinutes = Math.ceil(maxSeconds / 60);
  return `about ${minMinutes}–${maxMinutes} min of spacing`;
}
