// Local, versioned watchlist model. Storage is injected so the same deterministic
// rules work with chrome.storage.local and fixture-backed tests.
export const WATCHLIST_KEY = "kaikataWatchlistV1";
export const WATCHLIST_SCHEMA_VERSION = 1;

const FINISHES = new Set(["nonfoil", "foil"]);
const TARGET_BASIS = new Set(["unit", "delivered"]);
const SOURCES = new Set(["wants", "product"]);
const CONDITIONS = new Set(["M", "NM", "EX", "GD", "LP", "PL", "PO"]);

export class WatchlistValidationError extends Error {
  constructor(message, field = "entry") {
    super(message);
    this.name = "WatchlistValidationError";
    this.field = field;
  }
}

function optionalText(value, field, max = 120) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.trim().length > max) {
    throw new WatchlistValidationError(`${field} must be text of at most ${max} characters`, field);
  }
  return value.trim();
}

function requiredText(value, field, max = 160) {
  const clean = optionalText(value, field, max);
  if (!clean) throw new WatchlistValidationError(`${field} is required`, field);
  return clean;
}

// The languages a watch accepts, [] for any. One is stored as `language`, as always; several as `languages`.
export const acceptedLanguages = (filters) => filters?.languages || (filters?.language ? [filters.language] : []);
export const languageFilter = (list) => (list.length > 1 ? { languages: list } : list.length ? { language: list[0] } : {});

export function validateWatchEntry(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new WatchlistValidationError("entry must be an object");
  }
  const allowedFields = new Set(["id", "cardName", "printing", "finish", "quantity", "targetCents", "targetBasis", "filters", "paused", "createdAt", "updatedAt", "source"]);
  const unexpectedField = Object.keys(input).find((key) => !allowedFields.has(key));
  if (unexpectedField) throw new WatchlistValidationError(`unsupported field: ${unexpectedField}`, unexpectedField);
  const id = requiredText(input.id, "id", 100);
  const cardName = requiredText(input.cardName, "cardName");
  const printing = input.printing;
  if (!printing || typeof printing !== "object" || Array.isArray(printing)) {
    throw new WatchlistValidationError("printing must identify a product or metacard", "printing");
  }
  const unexpectedPrintingField = Object.keys(printing).find((key) => !["productId", "metacardId", "expansion", "name", "excluded"].includes(key));
  if (unexpectedPrintingField) throw new WatchlistValidationError(`unsupported printing field: ${unexpectedPrintingField}`, "printing");
  const productId = optionalText(printing.productId, "printing.productId", 40);
  const metacardId = optionalText(printing.metacardId, "printing.metacardId", 40);
  if (!productId && !metacardId) throw new WatchlistValidationError("printing needs productId or metacardId", "printing");
  // "Any printing but these": product IDs that never count. A printing that comes out later counts.
  const excluded = printing.excluded ?? [];
  if (!Array.isArray(excluded) || excluded.length > 2000 || excluded.some((id) => typeof id !== "string" || !/^[1-9]\d{0,11}$/.test(id))) {
    throw new WatchlistValidationError("excluded printings must be product IDs", "printing.excluded");
  }
  if (excluded.length && productId) throw new WatchlistValidationError("a watch on one printing cannot exclude printings", "printing.excluded");
  const finish = input.finish;
  if (!FINISHES.has(finish)) throw new WatchlistValidationError("finish must be nonfoil or foil", "finish");
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 999) {
    throw new WatchlistValidationError("quantity must be an integer from 1 to 999", "quantity");
  }
  if (!Number.isSafeInteger(input.targetCents) || input.targetCents < 1 || input.targetCents > 100_000_000) {
    throw new WatchlistValidationError("targetCents must be a positive integer number of cents", "targetCents");
  }
  if (!TARGET_BASIS.has(input.targetBasis)) {
    throw new WatchlistValidationError("targetBasis must be unit or delivered", "targetBasis");
  }
  const filters = input.filters ?? {};
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) {
    throw new WatchlistValidationError("filters must be an object", "filters");
  }
  const unexpectedFilter = Object.keys(filters).find((key) => !["condition", "language", "languages", "sellerCountry", "reputationMin"].includes(key));
  if (unexpectedFilter) throw new WatchlistValidationError(`unsupported filter: ${unexpectedFilter}`, `filters.${unexpectedFilter}`);
  const condition = optionalText(filters.condition, "filters.condition", 2);
  if (condition && !CONDITIONS.has(condition)) throw new WatchlistValidationError("unknown condition code", "filters.condition");
  const language = optionalText(filters.language, "filters.language", 32);
  const languages = filters.languages === undefined ? [] : filters.languages;
  if (!Array.isArray(languages) || (filters.languages !== undefined && (language || new Set(languages).size !== languages.length || languages.length < 2 || languages.length > 20))) {
    throw new WatchlistValidationError("languages must name at least two different ones, without a single language beside them", "filters.languages");
  }
  const spoken = languages.map((one) => requiredText(one, "filters.languages", 32));
  const sellerCountry = optionalText(filters.sellerCountry, "filters.sellerCountry", 2)?.toUpperCase();
  if (sellerCountry && !/^[A-Z]{2}$/.test(sellerCountry)) throw new WatchlistValidationError("sellerCountry must be a two-letter code", "filters.sellerCountry");
  const reputationMin = filters.reputationMin;
  if (reputationMin !== undefined && (!Number.isInteger(reputationMin) || reputationMin < 0 || reputationMin > 100)) {
    throw new WatchlistValidationError("reputationMin must be an integer from 0 to 100", "filters.reputationMin");
  }
  if (input.source !== undefined && !SOURCES.has(input.source)) throw new WatchlistValidationError("source must be wants or product", "source");
  if (typeof input.paused !== "boolean") throw new WatchlistValidationError("paused must be boolean", "paused");
  const createdAt = requiredText(input.createdAt, "createdAt", 40);
  const updatedAt = requiredText(input.updatedAt, "updatedAt", 40);
  if (!Number.isFinite(Date.parse(createdAt)) || !Number.isFinite(Date.parse(updatedAt))) {
    throw new WatchlistValidationError("timestamps must be valid ISO dates", "createdAt");
  }
  const cleanPrinting = {
    ...(productId ? { productId } : {}),
    ...(metacardId ? { metacardId } : {}),
    ...(optionalText(printing.expansion, "printing.expansion") ? { expansion: printing.expansion.trim() } : {}),
    ...(optionalText(printing.name, "printing.name") ? { name: printing.name.trim() } : {}),
    ...(excluded.length ? { excluded: [...new Set(excluded)].sort() } : {})
  };
  return {
    id, cardName, printing: cleanPrinting, finish, quantity: input.quantity,
    targetCents: input.targetCents, targetBasis: input.targetBasis,
    filters: {
      ...(condition ? { condition } : {}), ...(language ? { language } : {}), ...(spoken.length ? { languages: spoken } : {}),
      ...(sellerCountry ? { sellerCountry } : {}),
      ...(reputationMin !== undefined ? { reputationMin } : {})
    },
    paused: input.paused, createdAt: new Date(createdAt).toISOString(), updatedAt: new Date(updatedAt).toISOString(),
    ...(input.source ? { source: input.source } : {})
  };
}

function identity(entry) {
  const printingId = entry.printing.productId ? `p:${entry.printing.productId}` : `m:${entry.printing.metacardId}`;
  return `${printingId}|${entry.finish}`;
}

export function createWatchlistStore({ storage, now = () => Date.now(), idFactory = () => globalThis.crypto?.randomUUID?.() }) {
  if (!storage?.get || !storage?.set) throw new TypeError("storage with get and set is required");

  async function load() {
    const stored = await storage.get(WATCHLIST_KEY);
    const envelope = stored?.[WATCHLIST_KEY];
    if (envelope === undefined) return [];
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope) || envelope.schemaVersion !== WATCHLIST_SCHEMA_VERSION || !Array.isArray(envelope.entries)) {
      throw new WatchlistValidationError("stored watchlist has an unsupported or invalid envelope", WATCHLIST_KEY);
    }
    const entries = envelope.entries.map(validateWatchEntry);
    const ids = new Set();
    const identities = new Set();
    for (const entry of entries) {
      if (ids.has(entry.id)) throw new WatchlistValidationError("stored watchlist contains duplicate ids", "id");
      if (identities.has(identity(entry))) throw new WatchlistValidationError("stored watchlist contains duplicate printing and finish rules", "printing");
      ids.add(entry.id); identities.add(identity(entry));
    }
    return entries;
  }

  async function save(entries) {
    const clean = entries.map(validateWatchEntry);
    const ids = new Set(); const identities = new Set();
    for (const entry of clean) {
      if (ids.has(entry.id)) throw new WatchlistValidationError("duplicate watchlist id", "id");
      if (identities.has(identity(entry))) throw new WatchlistValidationError("a rule already exists for this printing and finish", "printing");
      ids.add(entry.id); identities.add(identity(entry));
    }
    await storage.set({ [WATCHLIST_KEY]: { schemaVersion: WATCHLIST_SCHEMA_VERSION, entries: clean } });
    return clean;
  }

  async function add(rule) {
    const entries = await load();
    const candidate = validateWatchEntry({ ...rule, id: rule.id ?? idFactory?.(), paused: rule.paused ?? false,
      createdAt: rule.createdAt ?? new Date(now()).toISOString(), updatedAt: new Date(now()).toISOString() });
    const existing = entries.find((entry) => identity(entry) === identity(candidate));
    if (existing) return { entry: existing, added: false };
    await save([...entries, candidate]);
    return { entry: candidate, added: true };
  }

  async function update(id, patch) {
    const entries = await load();
    const index = entries.findIndex((entry) => entry.id === id);
    if (index < 0) throw new WatchlistValidationError("watchlist entry not found", "id");
    const updated = validateWatchEntry({ ...entries[index], ...patch, id, createdAt: entries[index].createdAt, updatedAt: new Date(now()).toISOString() });
    entries[index] = updated;
    await save(entries);
    return updated;
  }

  async function setPaused(id, paused) { return update(id, { paused }); }
  async function remove(id) {
    const entries = await load();
    const next = entries.filter((entry) => entry.id !== id);
    if (next.length === entries.length) return false;
    await save(next); return true;
  }

  return { load, save, add, update, setPaused, remove };
}
