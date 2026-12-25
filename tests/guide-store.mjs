// Where today's price guide is kept: IndexedDB, and what happens to the copy an older KAIKATA left in
// chrome.storage.local. The database is in memory; the real one: scripts/price-history-e2e.cjs.
import assert from "node:assert/strict";
import { GUIDE_CHANGED_KEY, createGuideStore } from "../src/guide-store.mjs";
import { createAlertService } from "../src/watchlist-alerts.mjs";
import { memoryDatabase } from "./helpers/price-files.mjs";

const OLD = "kaikataPriceGuideV1", warn = console.warn;
const guideOf = (day, low = 1) => ({ schemaVersion: 1, savedAt: Date.parse(day), priceGuideCreatedAt: `${day}T02:42:01+0100`, columns: ["idProduct", "low"], rows: [[7, low]], names: { 70: "Card" } });
function setup(memory = {}, database = memoryDatabase()) {
  const storage = {
    memory, fail: "",
    async get(key) { return key in memory ? { [key]: structuredClone(memory[key]) } : {}; },
    async set(values) { if (this.fail === "set") throw new Error("QUOTA_BYTES quota exceeded"); Object.assign(memory, structuredClone(values)); },
    async remove(key) { if (this.fail === "remove") throw new Error("closed"); delete memory[key]; }
  };
  const site = { storage, memory, database, closed: false };
  site.guides = createGuideStore({ storage, open: async () => { if (site.closed) throw new Error("no database"); return database; } });
  return site;
}

// Nothing stored; a new guide; one that is not newer.
{
  const { guides, memory } = setup();
  assert.equal(await guides.load(), null);
  await guides.move();
  assert.equal(await guides.update((guide) => { assert.equal(guide, null); return guideOf("2030-01-02"); }), true);
  assert.deepEqual(await guides.load(), guideOf("2030-01-02"));
  assert.deepEqual(memory, { [GUIDE_CHANGED_KEY]: { schemaVersion: 1, priceGuideCreatedAt: "2030-01-02T02:42:01+0100", savedAt: Date.parse("2030-01-02") } }, "only a note is left in the small storage");
  assert.equal(await guides.update(() => null), false);
  assert.deepEqual(await guides.load(), guideOf("2030-01-02"));
}
// The update of an installed KAIKATA, whoever comes first.
for (const first of ["move", "load", "update"]) {
  const { guides, memory, database } = setup({ [OLD]: guideOf("2030-01-02"), other: 1 });
  if (first === "update") await guides.update((guide) => { assert.deepEqual(guide, guideOf("2030-01-02"), "the change builds on the old guide"); return null; });
  else await guides[first]();
  assert.deepEqual(memory, { other: 1 }, first);
  assert.deepEqual(database.map.get("guide"), guideOf("2030-01-02"));
  assert.deepEqual(await guides.load(), guideOf("2030-01-02"));
}
// It breaks off: the guide stays in use, nothing is deleted, and the next call ends the move.
{
  console.warn = () => {};
  for (const break_ of [(site) => { site.closed = true; }, (site) => { site.database.failWrite = 1; }, (site) => { site.storage.fail = "remove"; }]) {
    const site = setup({ [OLD]: guideOf("2030-01-02") });
    break_(site);
    assert.deepEqual(await site.guides.load(), guideOf("2030-01-02"));
    assert.ok(site.memory[OLD]);
    site.closed = false; site.storage.fail = "";
    assert.deepEqual(await site.guides.load(), guideOf("2030-01-02"));
    assert.deepEqual(site.memory, {});
  }
  console.warn = warn;
}
// Both places hold a guide: the newer one stays.
for (const [old, stored, stays] of [["2030-01-02", "2030-01-05", "2030-01-05"], ["2030-01-07", "2030-01-05", "2030-01-07"]]) {
  const site = setup({ [OLD]: guideOf(old) });
  site.database.map.set("guide", guideOf(stored));
  assert.deepEqual(await site.guides.load(), guideOf(stays));
  assert.deepEqual(site.memory, {});
}
{ // an empty old key
  const site = setup({ [OLD]: null });
  assert.equal(await site.guides.load(), null);
  assert.deepEqual(site.memory, {});
}
// A write that fails keeps the guide before; a full small storage does not cost the new one.
{
  console.warn = () => {};
  const site = setup();
  await site.guides.update(() => guideOf("2030-01-02"));
  site.database.failWrite = site.database.writes + 1;
  await assert.rejects(site.guides.update(() => guideOf("2030-01-03")), /Quota/);
  assert.deepEqual(await site.guides.load(), guideOf("2030-01-02"));
  assert.equal(site.memory[GUIDE_CHANGED_KEY].savedAt, Date.parse("2030-01-02"));
  site.storage.fail = "set";
  assert.equal(await site.guides.update(() => guideOf("2030-01-03")), true);
  assert.deepEqual(await site.guides.load(), guideOf("2030-01-03"));
  site.closed = true;
  await assert.rejects(site.guides.load(), /no database/);
  console.warn = warn;
}
// The price alerts right after the update, and when the database cannot be read.
{
  const now = Date.parse("2030-01-02T09:00:00Z"), date = new Date(now).toISOString();
  const watch = { id: "a", cardName: "Card", printing: { productId: "7" }, finish: "nonfoil", quantity: 1, targetCents: 150, targetBasis: "unit", filters: {}, paused: false, createdAt: date, updatedAt: date };
  const site = setup({ [OLD]: guideOf("2030-01-02"), kaikataWatchlistV1: { schemaVersion: 1, entries: [watch] } });
  const alerts = createAlertService({ storage: site.storage, guides: site.guides, now: () => now, notify: () => {} });
  assert.deepEqual((await alerts({ type: "check" })).history.map((item) => item.unitCents), [100]);
  assert.ok(!(OLD in site.memory));
  site.closed = true;
  console.warn = () => {};
  const state = await alerts({ type: "check" });
  console.warn = warn;
  assert.deepEqual([state.history.length, Object.keys(state.crossings).length], [1, 1], "nothing is forgotten, so no second alert for the same price");
}
console.log("✓ guide store: load, store, move from the small storage, breaks, alerts");
