// User-initiated download of Cardmarket's public price guide, stored under kaikataPriceGuideV1.
// The download never runs by itself: the caller invokes downloadPriceGuide() from a button click.
// Between downloads the public price files keep the prices current (withPublicDay).
//
// Why two files: price_guide_1.json holds prices per idProduct but no idMetacard. The metacard
// id (what an "Any expansion" watch is identified by) is only in products_singles_1.json on the
// same public host. Both are joined and reduced to the columns below, stored as compact rows so
// roughly 125,000 printings stay a few MB (chrome.storage.local allows 10 MB).
import {
  PRICE_GUIDE_STORAGE_KEY, PRICE_GUIDE_URL, PRODUCT_LIST_URL, PRICE_GUIDE_MAX_AGE_MS
} from "./price-guide.mjs";
import { FIELDS } from "./price-files.mjs";

export const PRICE_GUIDE_COLUMNS = Object.freeze(["idProduct", "idMetacard", "idExpansion", "low", "trend", "low-foil", "trend-foil"]);

function guideDateMs(value) {
  // Cardmarket writes offsets as +0100, which not every engine parses.
  const normalized = String(value ?? "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function priceOrNull(value) {
  const number = Number(value);
  return value != null && Number.isFinite(number) ? number : null;
}

/** Validate both source files and keep only the fields the app reads. Throws a readable Error. */
export function compactPriceGuide({ priceGuide, productList, savedAt = Date.now() }) {
  if (!Array.isArray(priceGuide?.priceGuides)) throw new Error("The price guide file has no priceGuides list.");
  if (guideDateMs(priceGuide.createdAt) === null) throw new Error("The price guide file has no valid createdAt date.");
  if (!Array.isArray(productList?.products)) throw new Error("The product list file has no products list.");
  if (guideDateMs(productList.createdAt) === null) throw new Error("The product list file has no valid createdAt date.");

  const prices = new Map();
  for (const entry of priceGuide.priceGuides) {
    const id = Number(entry?.idProduct);
    if (Number.isInteger(id)) prices.set(id, entry);
  }
  const rows = [];
  const names = {}; // idMetacard -> card name, once per card, for the watchlist's card search
  for (const product of productList.products) {
    const id = Number(product?.idProduct);
    const metacard = Number(product?.idMetacard);
    if (!Number.isInteger(id) || !Number.isInteger(metacard)) continue;
    const price = prices.get(id) || {};
    if (!names[metacard] && product.name) names[metacard] = String(product.name).replace(/\s+\(V\.\d+\)\s*$/i, "");
    rows.push([id, metacard, Number.isInteger(Number(product.idExpansion)) ? Number(product.idExpansion) : null,
      priceOrNull(price.low), priceOrNull(price.trend), priceOrNull(price["low-foil"]), priceOrNull(price["trend-foil"])]);
  }
  if (!rows.length) throw new Error("The price guide and product list did not match any products.");
  return {
    schemaVersion: 1,
    savedAt: Number(savedAt),
    priceGuideCreatedAt: priceGuide.createdAt,
    productListCreatedAt: productList.createdAt,
    columns: [...PRICE_GUIDE_COLUMNS],
    rows,
    names
  };
}

/**
 * The stored guide with the prices of a newer day from the public price files ({ createdAt, ids, prices }
 * in cents, 0 = no price), or null if that day is not newer. Card names and the product list stay.
 */
export function withPublicDay(guide, day, savedAt = Date.now()) {
  const created = guideDateMs(day?.createdAt), known = guideDateMs(guide?.priceGuideCreatedAt);
  if (created === null || known === null || created <= known || !Array.isArray(guide.rows) || String(guide.columns) !== String(PRICE_GUIDE_COLUMNS)) return null;
  const at = new Map(Array.from(day.ids, (id, i) => [id, i]));
  const columns = PRICE_GUIDE_COLUMNS.slice(3).map((name) => day.prices[FIELDS.indexOf(name)]);
  const rows = guide.rows.map((row) => {
    const i = at.get(row[0]);
    return [row[0], row[1], row[2], ...columns.map((cents) => (i === undefined || !cents[i] ? null : cents[i] / 100))];
  });
  return { ...guide, savedAt: Number(savedAt), priceGuideCreatedAt: day.createdAt, rows };
}

// The stored guide has two writers: this download and the public price files.
export const withGuideLock = (run) => (globalThis.navigator?.locks ? navigator.locks.request("kaikata-price-guide", run) : run());

/** Adapt the chrome.storage.local shape ({get(key) -> {key: value}, set({key: value})}) to get/set by key. */
export function createRawStorageAdapter(area) {
  return {
    async get(key) { return (await area.get(key))?.[key] ?? null; },
    async set(key, value) { await area.set({ [key]: value }); }
  };
}

async function fetchJson(fetchImpl, url, label) {
  let response;
  try { response = await fetchImpl(url); }
  catch (error) { throw new Error(`Could not download the ${label}: check your connection and try again (${error?.message || "network error"}).`); }
  if (!response?.ok) throw new Error(`Could not download the ${label} (HTTP ${response?.status ?? "no response"}).`);
  try { return await response.json(); }
  catch { throw new Error(`The ${label} is not valid JSON.`); }
}

/**
 * Download, validate and store the guide. Never throws; on any failure nothing is written
 * and a previously stored guide stays as it was. `storage` is `{ get(key), set(key, value) }`.
 */
export async function downloadPriceGuide({ storage, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  if (typeof fetchImpl !== "function") return { ok: false, error: "Downloads are not available here." };
  let cache;
  try {
    const priceGuide = await fetchJson(fetchImpl, PRICE_GUIDE_URL, "price guide");
    const productList = await fetchJson(fetchImpl, PRODUCT_LIST_URL, "product list");
    cache = compactPriceGuide({ priceGuide, productList, savedAt: now });
  } catch (error) {
    return { ok: false, error: error?.message || "The price guide could not be loaded." };
  }
  try {
    await withGuideLock(() => storage.set(PRICE_GUIDE_STORAGE_KEY, cache));
  } catch (error) {
    return { ok: false, error: `The price guide could not be saved to extension storage (${error?.message || "storage error"}). Nothing was changed.` };
  }
  return { ok: true, cache, bytes: JSON.stringify(cache).length };
}

/** Status line for the loader row. */
export function describePriceGuide(cache, now = Date.now()) {
  const created = guideDateMs(cache?.priceGuideCreatedAt);
  if (!cache || created === null) return { loaded: false, stale: false, text: "Price guide not loaded." };
  const date = new Date(created).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const stale = now - created >= PRICE_GUIDE_MAX_AGE_MS * 2;
  return { loaded: true, stale, text: `Price guide from ${date}${stale ? " · refresh for current prices" : ""}` };
}
