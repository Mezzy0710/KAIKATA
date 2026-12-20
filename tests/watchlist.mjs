import assert from "node:assert/strict";
import {
  createWatchlistStore,
  WATCHLIST_KEY,
  WATCHLIST_SCHEMA_VERSION,
  WatchlistValidationError,
  validateWatchEntry
} from "../src/watchlist.mjs";

const NOW = Date.parse("2026-12-20T12:00:00Z");
function fakeStorage(initial = {}) {
  const data = structuredClone(initial);
  return {
    data,
    async get(key) { return key in data ? { [key]: structuredClone(data[key]) } : {}; },
    async set(values) { Object.assign(data, structuredClone(values)); }
  };
}
const rule = (overrides = {}) => ({
  cardName: "Black Lotus", printing: { productId: "123", metacardId: "44", expansion: "Alpha", name: "Black Lotus" },
  finish: "nonfoil", quantity: 1, targetCents: 50000, targetBasis: "unit",
  filters: { condition: "NM", language: "English", sellerCountry: "de", reputationMin: 95 },
  source: "wants", ...overrides
});

// Store can be used without a cart or account; entries persist in an isolated versioned key.
{
  const storage = fakeStorage();
  let serial = 0;
  const store = createWatchlistStore({ storage, now: () => NOW, idFactory: () => `watch-${++serial}` });
  assert.deepEqual(await store.load(), []);
  const first = await store.add(rule());
  assert.equal(first.added, true);
  assert.equal(first.entry.id, "watch-1");
  assert.equal(storage.data[WATCHLIST_KEY].schemaVersion, WATCHLIST_SCHEMA_VERSION);
  assert.deepEqual((await createWatchlistStore({ storage }).load())[0], first.entry, "reload round trip");
  assert.equal(first.entry.targetBasis, "unit", "unit target remains distinct from delivered total");
  assert.equal(first.entry.targetCents, 50000);
}

// Same printing + finish is a duplicate; different printings and finishes remain distinct.
{
  const store = createWatchlistStore({ storage: fakeStorage(), now: () => NOW, idFactory: (() => { let n = 0; return () => `id-${++n}`; })() });
  const original = await store.add(rule());
  const duplicate = await store.add(rule({ targetCents: 1000 }));
  assert.equal(duplicate.added, false);
  assert.equal(duplicate.entry.targetCents, original.entry.targetCents, "duplicate add cannot silently replace a rule");
  assert.equal((await store.add(rule({ printing: { productId: "124", expansion: "Beta" } }))).added, true);
  assert.equal((await store.add(rule({ finish: "foil" }))).added, true);
  assert.equal((await store.load()).length, 3);
}

// Edits, pause/resume and deletion preserve exact filters and target semantics.
{
  const store = createWatchlistStore({ storage: fakeStorage(), now: () => NOW, idFactory: () => "edit-me" });
  const { entry } = await store.add(rule());
  const edited = await store.update(entry.id, { quantity: 2, targetCents: 7500, targetBasis: "delivered", filters: { condition: "EX", sellerCountry: "FR" } });
  assert.equal(edited.quantity, 2);
  assert.equal(edited.targetBasis, "delivered");
  assert.deepEqual(edited.filters, { condition: "EX", sellerCountry: "FR" });
  assert.equal((await store.setPaused(entry.id, true)).paused, true);
  assert.equal((await store.setPaused(entry.id, false)).paused, false);
  assert.equal(await store.remove(entry.id), true);
  assert.equal(await store.remove(entry.id), false);
  assert.deepEqual(await store.load(), []);
}

// Invalid values are rejected and do not write/relax saved restrictions.
for (const [label, overrides] of [
  ["no printing identifier", { printing: {} }], ["quantity", { quantity: 0 }],
  ["fractional cents", { targetCents: 10.5 }], ["target basis", { targetBasis: "market" }],
  ["finish", { finish: "etched" }], ["condition", { filters: { condition: "BAD" } }],
  ["country", { filters: { sellerCountry: "Germany" } }], ["reputation", { filters: { reputationMin: 101 } }],
  ["unknown restriction", { filters: { language: "English", minSellerReputation: 99 } }]
]) {
  assert.throws(() => validateWatchEntry({ ...rule(), id: "x", paused: false, createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString(), ...overrides }), WatchlistValidationError, label);
}
{
  const storage = fakeStorage();
  const store = createWatchlistStore({ storage, now: () => NOW, idFactory: () => "x" });
  await assert.rejects(store.add(rule({ targetCents: 0 })), WatchlistValidationError);
  assert.equal(storage.data[WATCHLIST_KEY], undefined, "invalid rule is not persisted");
}

// Stored corruption and unknown versions are surfaced instead of silently discarded.
for (const envelope of [
  { schemaVersion: 9, entries: [] }, { schemaVersion: 1, entries: ["bad"] },
  { schemaVersion: 1, entries: [{ ...rule(), id: "dup", paused: false, createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString() }, { ...rule(), id: "dup", paused: false, createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString() }] }
]) {
  const store = createWatchlistStore({ storage: fakeStorage({ [WATCHLIST_KEY]: envelope }) });
  await assert.rejects(store.load(), WatchlistValidationError);
}

console.log("✓ watchlist: versioned persistence, CRUD, duplicate and printing identity, filters, validation");
