// Cardmarket daily price guide ingestion and compact local cache.
// Storage is injected so the module stays usable in the app, tests, and other hosts.

export const PRICE_GUIDE_STORAGE_KEY = "kaikataPriceGuideV1";
export const PRICE_GUIDE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const PRICE_GUIDE_URL = "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json";
export const PRODUCT_LIST_URL = "https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_1.json";

/** Adapt chrome.storage.local to the small key/value interface used below. */
export function createChromePriceGuideStorage(area = globalThis.chrome?.storage?.local) {
  if (!area || typeof area.get !== "function" || typeof area.set !== "function") {
    throw new TypeError("chrome.storage.local is unavailable.");
  }
  return {
    async get(key) {
      const result = await area.get(key);
      return result?.[key] ?? null;
    },
    async set(key, value) {
      await area.set({ [key]: value });
    }
  };
}

function finitePositive(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function productMap(products) {
  return new Map((Array.isArray(products) ? products : [])
    .filter((product) => Number.isInteger(Number(product?.idProduct)))
    .map((product) => [Number(product.idProduct), product]));
}

function guideMap(entries) {
  return new Map((Array.isArray(entries) ? entries : [])
    .filter((entry) => Number.isInteger(Number(entry?.idProduct)))
    .map((entry) => [Number(entry.idProduct), entry]));
}

/** Join the full source files, then retain requested products and their printings. */
export function buildPriceGuideCache({ priceGuide, productList, productIds, savedAt = Date.now() }) {
  if (!Array.isArray(priceGuide?.priceGuides) || !Array.isArray(productList?.products)) {
    throw new TypeError("Price guide and product list must contain priceGuides and products arrays.");
  }
  const requested = new Set((productIds || []).map(Number).filter(Number.isInteger));
  const products = productMap(productList.products);
  const prices = guideMap(priceGuide.priceGuides);
  const metacards = new Set([...requested].map((id) => products.get(id)?.idMetacard).filter((id) => id != null));
  const retainedIds = new Set(requested);
  for (const product of products.values()) {
    if (metacards.has(product.idMetacard)) retainedIds.add(Number(product.idProduct));
  }

  const retained = [...retainedIds].sort((a, b) => a - b).flatMap((idProduct) => {
    const product = products.get(idProduct);
    const price = prices.get(idProduct);
    if (!product && !price) return [];
    return [{
      idProduct,
      ...(product ? {
        name: product.name,
        idCategory: product.idCategory,
        categoryName: product.categoryName,
        idExpansion: product.idExpansion,
        idMetacard: product.idMetacard,
        dateAdded: product.dateAdded
      } : {}),
      ...(price || {})
    }];
  });
  return {
    schemaVersion: 1,
    savedAt: Number(savedAt),
    priceGuideCreatedAt: priceGuide.createdAt ?? null,
    productListCreatedAt: productList.createdAt ?? null,
    requestedProductIds: [...requested].sort((a, b) => a - b),
    products: retained
  };
}

/**
 * Products of a stored guide. A guide saved by the loader keeps compact rows
 * (`columns` + `rows`, see price-guide-loader.mjs) to fit extension storage;
 * a cache from `buildPriceGuideCache` keeps `products` objects.
 */
export function cacheProducts(cache) {
  if (Array.isArray(cache?.products)) return cache.products;
  if (!Array.isArray(cache?.columns) || !Array.isArray(cache?.rows)) return [];
  const { columns } = cache;
  return cache.rows.map((row) => Object.fromEntries(columns.map((column, index) => [column, row[index]])));
}

export function hasCardNames(guide) {
  for (const card in guide?.names) return Boolean(card);
  return false;
}

/** Build product and metacard indexes without merging printing-specific values. */
export function createPriceGuideLookup(cache) {
  // A compact row becomes an object only when it is asked for: there are over 125,000.
  const compact = !Array.isArray(cache?.products) && Array.isArray(cache?.columns) && Array.isArray(cache?.rows);
  const rows = compact ? cache.rows : cacheProducts(cache);
  const idAt = compact ? cache.columns.indexOf("idProduct") : "idProduct", cardAt = compact ? cache.columns.indexOf("idMetacard") : "idMetacard";
  const read = new Map();
  const byProductId = { get(id) {
    const row = rowsById.get(id);
    if (!compact || !row) return row;
    if (!read.has(id)) read.set(id, Object.fromEntries(cache.columns.map((column, index) => [column, row[index]])));
    return read.get(id);
  } };
  const rowsById = new Map(), byMetacardId = new Map();
  for (const row of rows) {
    const id = Number(row[idAt]);
    rowsById.set(id, row);
    if (row[cardAt] == null) continue;
    const key = Number(row[cardAt]);
    if (!byMetacardId.has(key)) byMetacardId.set(key, []);
    byMetacardId.get(key).push(id);
  }

  return Object.freeze({
    lowFor({ idProduct, foil = false } = {}) {
      const product = byProductId.get(Number(idProduct));
      if (!product) return null;
      return finitePositive(product[foil ? "low-foil" : "low"]);
    },
    trendFor({ idProduct, foil = false } = {}) {
      const product = byProductId.get(Number(idProduct));
      if (!product) return null;
      return finitePositive(product[foil ? "trend-foil" : "trend"]);
    },
    productFor(idProduct) {
      return byProductId.get(Number(idProduct)) || null;
    },
    printingsOf(idMetacard) {
      return (byMetacardId.get(Number(idMetacard)) || []).map((id) => byProductId.get(id));
    }
  });
}

function cacheIsFresh(cache, now, maxAgeMs, productIds) {
  const cachedIds = new Set((cache?.requestedProductIds || []).map(Number));
  const coversRequest = productIds.every((id) => cachedIds.has(Number(id)));
  return cache?.schemaVersion === 1 && Number.isFinite(Number(cache.savedAt))
    && coversRequest && now - Number(cache.savedAt) >= 0 && now - Number(cache.savedAt) < maxAgeMs;
}

async function responseJson(fetchImpl, url) {
  const response = await fetchImpl(url);
  if (!response?.ok) throw new Error(`Cardmarket download failed (${response?.status ?? "no response"}).`);
  return response.json();
}

/**
 * Read a fresh cache or download both source files and store only relevant products.
 * Network and storage failures are returned as data so callers can continue without prices.
 */
export async function loadPriceGuide({
  productIds = [],
  storage,
  fetchImpl = globalThis.fetch,
  now = Date.now(),
  maxAgeMs = PRICE_GUIDE_MAX_AGE_MS,
  forceRefresh = false
} = {}) {
  if (!storage || typeof storage.get !== "function" || typeof storage.set !== "function") {
    throw new TypeError("A storage adapter with get(key) and set(key, value) is required.");
  }
  const requestedIds = [...new Set(productIds.map(Number).filter(Number.isInteger))];
  const current = await Promise.resolve().then(() => storage.get(PRICE_GUIDE_STORAGE_KEY)).catch(() => null);
  if (!forceRefresh && cacheIsFresh(current, now, maxAgeMs, requestedIds)) {
    return { ok: true, cache: current, lookup: createPriceGuideLookup(current), freshness: "fresh", warning: null };
  }
  if (typeof fetchImpl !== "function") {
    return { ok: false, cache: current || null, lookup: createPriceGuideLookup(current), freshness: current ? "stale" : "missing", warning: "Price guide download is unavailable." };
  }

  try {
    const [priceGuide, productList] = await Promise.all([
      responseJson(fetchImpl, PRICE_GUIDE_URL),
      responseJson(fetchImpl, PRODUCT_LIST_URL)
    ]);
    const cache = buildPriceGuideCache({ priceGuide, productList, productIds: requestedIds, savedAt: now });
    await storage.set(PRICE_GUIDE_STORAGE_KEY, cache);
    return { ok: true, cache, lookup: createPriceGuideLookup(cache), freshness: "fresh", warning: null };
  } catch (error) {
    return {
      ok: false,
      cache: current || null,
      lookup: createPriceGuideLookup(current),
      freshness: current ? "stale" : "missing",
      warning: error?.message || "Price guide download failed."
    };
  }
}
