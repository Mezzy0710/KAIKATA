// The versioned extension store (backlog S1.3): one-time migration of the pre-store keys,
// plan schema v1 and v2 still load, panel state round trip, unknown schemas ignored.
import assert from "node:assert/strict";
import {
  createSaver,
  createStore,
  STORE_META_KEY,
  PANEL_STATE_KEY,
  STORE_VERSION,
  PANEL_STATE_FIELDS
} from "../src/store.mjs?v=20261230a1";
import {
  INCOMING_CART_KEY,
  CANDIDATES_KEY,
  CONFIRMED_PLAN_KEY,
  PLAN_TTL_MS
} from "../src/host.mjs";

const NOW = Date.parse("2026-12-18T12:00:00Z");
function fakeStorage(initial = {}) {
  const data = { ...initial };
  const calls = { set: 0, remove: 0 };
  return {
    data,
    calls,
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.filter((key) => key in data).map((key) => [key, structuredClone(data[key])]));
    },
    async set(values) { calls.set += 1; Object.assign(data, structuredClone(values)); },
    async remove(keys) { calls.remove += 1; for (const key of [].concat(keys)) delete data[key]; }
  };
}
const plan = (schemaVersion) => ({ schemaVersion, optimizationSessionId: "s", cartFingerprint: "f", sellers: [], rows: [] });
const envelope = (schemaVersion) => ({
  plan: plan(schemaVersion),
  storedAt: "2026-12-18T10:00:00Z",
  expiresAt: "2026-12-19T10:00:00Z"
});

// 1. Migration 1: valid pre-store keys are kept untouched, plan schema v1 and v2 both load.
for (const schemaVersion of [1, 2]) {
  const storage = fakeStorage({
    [CONFIRMED_PLAN_KEY]: envelope(schemaVersion),
    [CANDIDATES_KEY]: { seller: { offers: [] } },
    [INCOMING_CART_KEY]: { payload: { sellers: [] }, storedAt: "2026-12-18T11:00:00Z" }
  });
  const before = structuredClone(storage.data);
  const result = await createStore({ storage, now: () => NOW }).init();
  assert.equal(result.migrated, true);
  assert.deepEqual(result.reports[1].removed, []);
  assert.deepEqual(result.reports[1].repaired, []);
  assert.deepEqual(result.reports[1].kept.sort(), [CANDIDATES_KEY, CONFIRMED_PLAN_KEY, INCOMING_CART_KEY].sort());
  for (const key of Object.keys(before)) assert.deepEqual(storage.data[key], before[key], `${key} untouched (plan v${schemaVersion})`);
  assert.equal(storage.data[STORE_META_KEY].version, STORE_VERSION);
}

// 2. Broken or unsupported pre-store data is dropped; a plan without a TTL gets one.
{
  const storage = fakeStorage({
    [CONFIRMED_PLAN_KEY]: { plan: plan(99), storedAt: "x", expiresAt: "y" },
    [CANDIDATES_KEY]: ["not", "an", "object"],
    [INCOMING_CART_KEY]: { payload: "text" }
  });
  const { reports } = await createStore({ storage, now: () => NOW }).init();
  assert.deepEqual(reports[1].removed.sort(), [CANDIDATES_KEY, CONFIRMED_PLAN_KEY, INCOMING_CART_KEY].sort());
  for (const key of [CONFIRMED_PLAN_KEY, CANDIDATES_KEY, INCOMING_CART_KEY]) assert.ok(!(key in storage.data), `${key} removed`);
}
{
  const storage = fakeStorage({ [CONFIRMED_PLAN_KEY]: { plan: plan(1) } });
  const { reports } = await createStore({ storage, now: () => NOW }).init();
  assert.deepEqual(reports[1].repaired, [CONFIRMED_PLAN_KEY]);
  const repaired = storage.data[CONFIRMED_PLAN_KEY];
  assert.equal(Date.parse(repaired.expiresAt) - Date.parse(repaired.storedAt), PLAN_TTL_MS);
  assert.equal(repaired.plan.schemaVersion, 1, "the plan itself is not rewritten");
}

// 3. Once: a second start does not run the migration (or write anything).
{
  const storage = fakeStorage({ [CONFIRMED_PLAN_KEY]: envelope(2) });
  const store = createStore({ storage, now: () => NOW });
  await store.init();
  const writes = storage.calls.set + storage.calls.remove;
  const again = await store.init();
  assert.equal(again.migrated, false);
  assert.equal(storage.calls.set + storage.calls.remove, writes, "no writes on the second init");
  // A removed key stays removed: the migration does not run again and resurrect checks.
  const empty = fakeStorage();
  await createStore({ storage: empty, now: () => NOW }).init();
  assert.equal(empty.data[STORE_META_KEY].from, 0);
}

// 4. Panel state: round trip keeps only the persisted fields.
{
  const storage = fakeStorage();
  const store = createStore({ storage, now: () => NOW });
  assert.equal(await store.loadPanelState(), null, "nothing saved yet");
  await store.savePanelState({
    cartText: "CARTFORGE_CART={}",
    cartReadAt: 1797854400000,
    desiredQuantityByCard: { swamp: 2 },
    variantPreferences: { swamp: { foil: true } },
    inputSource: "extension",
    lastImportedFingerprint: "fp",
    cardmarketCartUrl: "https://www.cardmarket.com/en/Magic/ShoppingCart",
    showManualFallback: false,
    wasOptimized: true,
    planHold: { kept: [], limits: [] },
    planBase: { sessionId: "s1" },
    openStep: "plan",
    listsAccepted: true,
    syncSkipped: false,
    syncDone: true,
    walkDoneFor: "s1",
    planDoneFor: "s1",
    flowCartKey: "c1x-10",
    wantsApplied: { listId: "7", overrides: { 1: ["offer language is unknown"] } },
    planChoices: { parcels: 12, swaps: [{ card: "swamp", seller: "seller01", article: "7", parcels: 0 }], plan: ["seller01|7"] },
    openLines: { sellers: true },
    stillThere: ["s1:7"],
    optimizationResult: { huge: "derived data must not be stored" },
    priceReferences: { a: 1 }
  });
  const stored = storage.data[PANEL_STATE_KEY];
  assert.equal(stored.schemaVersion, 1);
  assert.deepEqual(Object.keys(stored.state).sort(), [...PANEL_STATE_FIELDS].sort());
  const loaded = await store.loadPanelState();
  assert.equal(loaded.state.cartText, "CARTFORGE_CART={}");
  assert.equal(loaded.state.cartReadAt, 1797854400000);
  assert.deepEqual(loaded.state.desiredQuantityByCard, { swamp: 2 });
  assert.equal(loaded.state.wasOptimized, true);
  assert.equal(loaded.state.optimizationResult, undefined);
  assert.deepEqual([loaded.state.openStep, loaded.state.listsAccepted, loaded.state.syncSkipped, loaded.state.syncDone, loaded.state.flowCartKey], ["plan", true, false, true, "c1x-10"], "step flow fields round-trip");
  await store.savePanelState({ cartText: "CARTFORGE_CART={}", wasOptimized: false });
  const older = await store.loadPanelState();
  assert.equal(older.state.openStep, undefined, "a save from before the step flow still loads");
  await store.clearPanelState();
  assert.equal(await store.loadPanelState(), null);
}

// 5. Panel state that cannot be trusted loads as nothing.
{
  const cases = {
    newer: { schemaVersion: 2, state: { cartText: "x" } },
    noVersion: { state: { cartText: "x" } },
    emptyCart: { schemaVersion: 1, state: { cartText: "  " } },
    notObject: { schemaVersion: 1, state: "oops" },
    noCart: { schemaVersion: 1, state: { desiredQuantityByCard: {} } }
  };
  for (const [name, value] of Object.entries(cases)) {
    const store = createStore({ storage: fakeStorage({ [PANEL_STATE_KEY]: value }), now: () => NOW });
    assert.equal(await store.loadPanelState(), null, name);
  }
  // Unknown extra fields from the same schema are dropped on load.
  const store = createStore({
    storage: fakeStorage({ [PANEL_STATE_KEY]: { schemaVersion: 1, state: { cartText: "x", surprise: 1 } } }),
    now: () => NOW
  });
  assert.deepEqual((await store.loadPanelState()).state, { cartText: "x" });
}

console.log("✓ store: migration once, plan v1/v2 kept, panel state round trip, untrusted state ignored");

// Redraws that keep coming (a calculation reports its rows) must not put the save off again and again.
{
  let saves = 0, ran = 0;
  const pending = new Map(), timers = { set: (run) => { pending.set(++ran, run); return ran; }, clear: (id) => pending.delete(id) };
  const saver = createSaver(() => { saves += 1; }, 400, timers);
  for (let redraw = 0; redraw < 5; redraw += 1) saver.soon();
  assert.equal(ran, 1, "one timer, started by the first redraw");
  [...pending.values()][0](); pending.clear();
  assert.equal(saves, 1);
  saver.soon();
  assert.equal(ran, 2, "a change after the save is saved, too");
  saver.cancel();
  assert.equal(pending.size, 0);
  saver.soon();
  assert.equal(pending.size, 1, "usable after a cancel");
}
console.log("✓ store: steady redraws do not put the save off");
