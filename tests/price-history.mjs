// Loading, keeping and reading the price history, and today's public prices in the stored guide.
// Invented prices; the server and the database are in memory. The real database: scripts/price-history-e2e.cjs.
import assert from "node:assert/strict";
import { createPriceGuideLookup } from "../src/price-guide.mjs";
import { compactPriceGuide, withPublicDay } from "../src/price-guide-loader.mjs";
import { GUIDE_CHANGED_KEY, createGuideStore } from "../src/guide-store.mjs";
import { applyPublicPrices, readHistory, runPriceUpdate } from "../src/price-history-store.mjs";
import { PRICE_SETTINGS_KEY, createPriceHistory } from "../src/price-history.mjs";
import { ALERTS_KEY, createAlertService } from "../src/watchlist-alerts.mjs";
import { createWatchlistStore } from "../src/watchlist.mjs";
import { addDays, dayOf, memoryDatabase, publish, server } from "./helpers/price-files.mjs";

const HOUR = 3600000, at = (day, hour = 8) => Date.parse(day) + hour * HOUR;
// Products in three groups of 2,000 IDs; prices come, go and stay away for some days.
const pricesOn = (i) => {
  const all = { 7: [100 + i, 0, 90 + i, 0], 1999: [500, 600 + (i % 5), 0, 0], 2000: [i % 4 ? 30 : 0, 0, 25, 0], 9001: [i > 70 ? 1000 - i : 0, 0, 0, 0], 9002: [12345678, 0, 1, 2] };
  if (i % 7 === 3) delete all[1999];
  return Object.fromEntries(Object.entries(all).filter(([, values]) => values.some(Boolean)));
};
const FIRST = "2030-01-01", MISSING = "2030-03-14";
const until = (last) => {
  const days = [];
  for (let day = FIRST, i = 0; day <= last; day = addDays(day, 1), i++) if (day !== MISSING) days.push(dayOf(day, pricesOn(i)));
  return days;
};
const site = (last) => publish(until(last), { since: "2030-04-01" }).files;
const euros = (cents) => (cents ? cents / 100 : null);

async function assertHistory(db, last, first) {
  const ids = [7, 1999, 2000, 9001, 9002, 424242], { days, cards } = await readHistory(db, ids);
  assert.deepEqual([days[0], days.at(-1)], [first, last]);
  days.forEach((day, i) => {
    assert.equal(day, addDays(days[0], i), "a complete calendar");
    const prices = day === MISSING ? {} : pricesOn(Math.round((Date.parse(day) - Date.parse(FIRST)) / 86400000));
    for (const id of ids) {
      const [trend, trendFoil, low, lowFoil] = prices[id] || [0, 0, 0, 0], card = cards[id];
      assert.deepEqual([card.normal.trend[i], card.foil.trend[i], card.normal.low[i], card.foil.low[i]], [trend, trendFoil, low, lowFoil].map(euros), `${id} on ${day}`);
    }
  });
}
const monthsIn = (db) => [...new Set([...db.map.keys()].filter((key) => key.startsWith("m/")).map((key) => key.split("/")[1]))].sort();
const update = (db, fetchImpl, day, options = {}) => runPriceUpdate({ database: db, fetchImpl, now: () => at(day), ...options });

// ── first load, next day, nothing new ──
{
  const db = memoryDatabase(), net = server(site("2030-04-20")), shares = [];
  assert.deepEqual(await update(db, net, "2030-04-20", { onShare: (share) => shares.push(share) }), { problem: "", loaded: true });
  assert.ok(net.calls.every(({ url, options }) => url.startsWith("https://raw.githubusercontent.com/") && options.credentials === "omit" && options.referrerPolicy === "no-referrer"));
  const asked = net.asked();
  assert.deepEqual([asked[0], asked.slice(1, 4), asked.length], ["index.json", ["months/2030-01.bin.gz", "months/2030-02.bin.gz", "months/2030-03.bin.gz"], 24]);
  assert.equal(shares.at(-1), 1);
  assert.ok(shares.every((share, i) => share >= (shares[i - 1] ?? 0) && share <= 1));
  await assertHistory(db, "2030-04-20", "2030-01-01");
  assert.ok(![...db.map.values()].some((value) => value instanceof Uint8Array && value.length > 20000), "stored in small parts");

  net.files = site("2030-04-21");
  await update(db, net, "2030-04-20");
  assert.deepEqual(net.asked(), [], "the newest day is today's: no question");
  assert.equal((await update(db, net, "2030-04-21")).loaded, true);
  assert.deepEqual(net.asked(), ["index.json", "days/2030-04-21.bin.gz"], "one day later: one small file");
  await assertHistory(db, "2030-04-21", "2030-01-01");

  const early = () => at("2030-04-22", 1);
  assert.deepEqual(await update(db, net, "", { now: early }), { problem: "", loaded: false });
  assert.deepEqual(net.asked(), ["index.json"]);
  await update(db, net, "", { now: () => early() + 0.9 * HOUR });
  assert.deepEqual(net.asked(), [], "at most once an hour");
  await update(db, net, "", { now: () => early() + 0.9 * HOUR, force: true });
  assert.deepEqual(net.asked(), ["index.json"], "Try again always asks");
  await update(db, net, "", { now: () => early() + 2 * HOUR });
  assert.deepEqual(net.asked(), ["index.json"]);

  // 40 days later: a month file closes the gap, January ends before the first shown day and is deleted.
  net.files = site("2030-05-31");
  await update(db, net, "2030-05-31");
  assert.ok(net.asked().length > 2);
  await assertHistory(db, "2030-05-31", "2030-02-01");
  assert.deepEqual(monthsIn(db), ["2030-02", "2030-03", "2030-04", "2030-05"]);
  assert.equal((await db.read(["about"]))[0].firstDay, "2030-02-01");
}
// After months without KAIKATA the history begins with what was loaded again.
{
  const db = memoryDatabase();
  await update(db, server(site("2030-04-02")), "2030-04-02");
  await update(db, server(publish(until("2030-12-05"), { since: "2030-12-01" }).files), "2030-12-05");
  const { days, cards } = await readHistory(db, [7]);
  assert.deepEqual([days.length, days[0], cards[7].normal.trend[0]], [96, "2030-09-01", (100 + 243) / 100], "August was never loaded, all before it is deleted");
  assert.deepEqual(monthsIn(db), ["2030-09", "2030-10", "2030-11", "2030-12"]);
}

// Loaded every day for eight months: always 120 days without a gap, and never more than the months they are in.
{
  const db = memoryDatabase(), all = until("2030-08-31"), start = all.findIndex(({ day }) => day === "2030-04-15");
  for (let i = start; i < all.length; i++) {
    const last = all[i].day;
    await update(db, server(publish(all.slice(0, i + 1), { since: "2030-04-01" }).files), last);
    const first = [addDays(last, -119), FIRST].sort().at(-1), months = monthsIn(db);
    assert.deepEqual([months[0], months.at(-1)], [first.slice(0, 7), last.slice(0, 7)], last);
    assert.ok(months.length <= 5);
    if (/-(01|02|28|30|31)$/.test(last)) await assertHistory(db, last, first);
  }
}
{ // a write that breaks deletes nothing
  const db = memoryDatabase();
  await update(db, server(site("2030-04-20")), "2030-04-20");
  const before = [...db.map.keys()];
  db.failWrite = db.writes + 1;
  assert.equal((await update(db, server(publish(until("2030-06-30"), { since: "2030-06-01" }).files), "2030-06-30")).problem, "storage");
  assert.deepEqual([...db.map.keys()], before);
  await assertHistory(db, "2030-04-20", FIRST);
}

// ── what goes wrong never damages what is stored ──
const problemAfter = async (break_, day = "2030-04-24") => {
  const db = memoryDatabase(), net = server(site("2030-04-20"));
  await update(db, net, "2030-04-20");
  net.files = site("2030-04-24");
  break_(net, db);
  return { db, net, result: await update(db, net, day) };
};
{
  const { db, net, result } = await problemAfter((n) => { const bytes = Buffer.from(n.files.get("days/2030-04-23.bin.gz")); bytes[30] ^= 1; n.files.set("days/2030-04-23.bin.gz", bytes); });
  assert.equal(result.problem, "damaged");
  await assertHistory(db, "2030-04-22", "2030-01-01"); // the days before it count
  net.files = site("2030-04-24");
  await update(db, net, "2030-04-24", { force: true });
  await assertHistory(db, "2030-04-24", "2030-01-01");
}
for (const [problem, break_] of [
  ["offline", (n) => { n.offline = true; }],
  ["offline", (n) => { n.files.delete("days/2030-04-21.bin.gz"); }], // the index can be visible before a new file
  ["damaged", (n) => { n.files.set("index.json", Buffer.from("<html>")); }],
  ["damaged", (n) => { n.files.set("index.json", Buffer.from(JSON.stringify({ version: 1, firstDay: FIRST, lastDay: FIRST, months: [null], days: [] }))); }],
  ["version", (n) => { n.files.set("index.json", Buffer.from('{"version":2}')); }],
  ["storage", (n, db) => { db.failWrite = db.writes + 1; }]
]) {
  const { db, net, result } = await problemAfter(break_);
  assert.equal(result.problem, problem);
  await assertHistory(db, "2030-04-20", "2030-01-01");
  assert.equal((await db.read(["about"]))[0].problem, problem, "still known after a restart");
  net.asked();
  await update(db, net, "2030-04-24");
  assert.deepEqual(net.asked(), [], "and not tried again within the hour");
}
{ // a break in the middle of the first load: the finished months stay, the rest follows
  const db = memoryDatabase(), net = server(site("2030-04-20"));
  db.failWrite = 2;
  assert.equal((await update(db, net, "2030-04-20")).problem, "storage");
  net.asked();
  await update(db, net, "2030-04-20", { force: true });
  assert.equal(net.asked()[1], "months/2030-02.bin.gz");
  await assertHistory(db, "2030-04-20", "2030-01-01");
  db.map.delete("last"); // unreadable: begins again
  await update(db, server(site("2030-04-22")), "2030-04-22");
  await assertHistory(db, "2030-04-22", "2030-01-01");
}

// ── two panels ──
function lockManager() {
  let queue = Promise.resolve();
  return { request: (name, run) => { const result = queue.then(run); queue = result.catch(() => {}); return result; } };
}
{
  const db = memoryDatabase(), net = server(site("2030-04-20")), locks = lockManager();
  await Promise.all([update(db, net, "2030-04-20", { locks }), update(db, net, "2030-04-20", { locks })]);
  assert.equal(net.asked().filter((file) => file === "index.json").length, 1, "the second one finds everything there");
  await assertHistory(db, "2030-04-20", "2030-01-01");
}

// ── one price everywhere: the stored guide and the price alerts ──
const guideOf = (createdAt, entries, savedAt = at("2030-04-19")) => compactPriceGuide({
  savedAt, priceGuide: { createdAt, priceGuides: entries },
  productList: { createdAt: "2030-04-10T10:00:00+0200", products: [7, 1999, 2000, 5555].map((idProduct) => ({ idProduct, idMetacard: idProduct * 10, idExpansion: 1, name: `Card ${idProduct}` })) }
});
const publicDay = dayOf("2030-04-20", pricesOn(109)), CREATED = "2030-04-20T02:42:01+0100";
{
  const old = guideOf("2030-04-19T02:42:01+0100", [{ idProduct: 7, low: 5, trend: 6, "low-foil": 7, "trend-foil": 8 }, { idProduct: 5555, low: 1, trend: 2 }]), before = structuredClone(old);
  const next = withPublicDay(old, { ...publicDay, createdAt: CREATED }, 123);
  assert.deepEqual(old, before, "the guide in use is not changed");
  const lookup = createPriceGuideLookup(next);
  assert.deepEqual([lookup.trendFor({ idProduct: 7 }), lookup.lowFor({ idProduct: 7 })], [2.09, 1.99]);
  assert.deepEqual(next.rows.find((row) => row[0] === 7), [7, 70, 1, 1.99, 2.09, null, null], "0 is no price");
  assert.deepEqual(next.rows.find((row) => row[0] === 5555), [5555, 55550, 1, null, null, null, null], "not in the file: no price that day");
  assert.equal(lookup.productFor(9002), null, "a product the guide does not know is skipped");
  assert.deepEqual([next.priceGuideCreatedAt, next.savedAt, next.productListCreatedAt, next.names], [CREATED, 123, old.productListCreatedAt, old.names]);
  for (const createdAt of [CREATED, "2030-04-20T03:42:01+0200", "2030-04-21T02:42:01+0100"]) assert.equal(withPublicDay(guideOf(createdAt, []), { ...publicDay, createdAt: CREATED }), null, "equal or older never overwrites");
  assert.equal(withPublicDay(old, publicDay), null, "a day without its date");
  for (const guide of [null, {}, { products: [] }]) assert.equal(withPublicDay(guide, { ...publicDay, createdAt: CREATED }), null);
}
function chromeStorage(memory = {}) {
  return {
    memory, writes: 0,
    async get(keys) { return Object.fromEntries([].concat(keys).filter((key) => key in memory).map((key) => [key, structuredClone(memory[key])])); },
    async set(values) { this.writes += 1; Object.assign(memory, structuredClone(values)); }
  };
}
{
  const db = memoryDatabase(), storage = chromeStorage(), guides = createGuideStore({ storage, open: async () => db });
  await guides.update(() => guideOf("2030-04-19T02:42:01+0100", [{ idProduct: 7, low: 3, trend: 3 }]));
  const now = () => at("2030-04-20"), shown = [], alerts = createAlertService({ storage, guides, now, notify: (item) => shown.push(item) });
  await createWatchlistStore({ storage, now }).add({ cardName: "Card 7", printing: { productId: "7" }, finish: "nonfoil", quantity: 1, targetCents: 199, targetBasis: "unit", filters: {}, source: "product" });
  await alerts({ type: "enable", value: true });
  await alerts({ type: "check" });
  await update(db, server(site("2030-04-20")), "2030-04-20");
  assert.equal(await applyPublicPrices({ guides, database: db, now }), true);
  assert.equal(storage.memory[GUIDE_CHANGED_KEY].priceGuideCreatedAt, CREATED);
  await alerts({ type: "check" });
  assert.deepEqual(shown.map((item) => [item.metric, item.unitCents]), [["low", 199]], "the same alert as after a refresh");
  const writes = storage.writes;
  assert.equal(await applyPublicPrices({ guides, database: db, now }), false);
  assert.equal(storage.writes, writes, "nothing newer: nothing written");
  // The user then presses Refresh and gets the same day from Cardmarket.
  await guides.update(() => guideOf(CREATED, [{ idProduct: 7, low: 1.99, trend: 2.09 }], now()));
  await alerts({ type: "check" });
  assert.equal(shown.length, 1, "only once");
  assert.equal(storage.memory[ALERTS_KEY].history.length, 1);
}

// ── when it loads by itself ──
{
  const db = memoryDatabase(), storage = chromeStorage(), net = server(site("2030-04-20")), applied = [];
  let day = at("2030-04-20");
  const guide = guideOf("2030-04-19T02:42:01+0100", []);
  const run = (options, onShare) => runPriceUpdate({ database: db, fetchImpl: net, now: () => day, ...options, onShare });
  const start = async (over = {}) => {
    const history = createPriceHistory({ storage, database: async () => db, run, now: () => day, applyPrices: async (createdAt) => { applied.push(createdAt); }, ...over });
    await history.ready;
    return history;
  };
  let history = await start();
  assert.deepEqual(history.status(), { state: "empty", share: 0, firstDay: "", lastDay: "", missing: [], problem: "", daily: true, jumps: "", play: "", sold: "" });
  await history.open({ guide });
  await history.open({ view: true, guide: { ...guide, names: {} } });
  assert.deepEqual(net.asked(), [], "not before prices are looked at, and not without card names");
  const states = [];
  const stop = history.onChange(() => states.push(history.status()));
  await Promise.all([history.open({ view: true, guide }), history.open({ view: true, guide })]);
  assert.equal(net.asked().filter((file) => file === "index.json").length, 1);
  assert.ok(states.some((status) => status.state === "loading" && status.share > 0 && status.share < 1));
  assert.deepEqual(states.at(-1), { state: "ready", share: 0, firstDay: "2030-01-01", lastDay: "2030-04-20", missing: [], problem: "", daily: true, jumps: "none", play: "none", sold: "none" });
  assert.deepEqual(applied, [CREATED]);
  assert.equal((await history.historyFor([7])).cards[7].normal.trend.at(-1), 2.09);
  stop();

  day = at("2030-04-21", 1); // the new file comes in the morning
  history = await start();
  assert.deepEqual([history.status().state, history.status().missing], ["ready", []], "today's file may still come");
  day = at("2030-04-23");
  net.offline = true;
  await history.open({ guide });
  assert.deepEqual([history.status().state, history.status().problem, history.status().missing], ["failed", "offline", ["2030-04-21", "2030-04-22"]]);
  assert.equal((await history.historyFor([7])).days.at(-1), "2030-04-20", "what is saved is still there");
  net.offline = false; net.files = site("2030-04-23"); net.asked();
  await history.open({ view: true, guide });
  assert.deepEqual(net.asked(), [], "within the hour only on a press");
  await history.setDaily(false);
  assert.deepEqual(storage.memory[PRICE_SETTINGS_KEY], { schemaVersion: 1, daily: false });
  day += 2 * HOUR;
  history = await start();
  await history.open({ view: true, guide });
  assert.deepEqual([net.asked(), history.status().daily], [[], false], "switched off: nothing by itself");
  await history.update({ force: true });
  assert.deepEqual([net.asked().length, history.status().state, history.status().lastDay], [4, "ready", "2030-04-23"]);

  db.map.clear(); // Chrome cleared it
  await history.setDaily(true);
  history = await start();
  assert.equal(history.status().state, "empty");
  assert.deepEqual(await history.historyFor([7]), { days: [], cards: {}, jumps: null, play: null });
  await history.open({ view: true, guide });
  assert.equal(history.status().state, "ready");

  // Already in the stored guide: the extension's worker is not asked to read it again.
  applied.length = 0;
  history = await start();
  await history.open({ guide: guideOf("2030-04-23T02:42:01+0100", []) });
  assert.deepEqual(applied, []);
  await history.open({ guide });
  assert.deepEqual(applied, ["2030-04-23T02:42:01+0100"]);

  // "Try again" while the run before is still writing the guide is not lost.
  let written;
  day += 2 * HOUR; net.offline = true;
  history = await start({ applyPrices: () => new Promise((resolve) => { written = resolve; }) });
  day += 24 * HOUR;
  const first = history.open({ guide });
  while (!written) await new Promise((resolve) => setTimeout(resolve, 1));
  net.offline = false; net.files = site("2030-04-24");
  const second = history.update({ force: true }), third = history.update({ force: true });
  written();
  await first; net.asked(); written = null;
  while (!written) await new Promise((resolve) => setTimeout(resolve, 1));
  written();
  await Promise.all([second, third]);
  assert.deepEqual([net.asked().filter((file) => file === "index.json").length, history.status().lastDay], [1, "2030-04-24"]);

  const closed = await start({ database: async () => { throw new Error("no database"); }, run: async () => { throw new Error("must not start"); } });
  assert.deepEqual([closed.status().state, closed.status().problem], ["failed", "storage"]);
  await closed.open({ view: true, guide });
  await closed.update({ force: true });
  assert.deepEqual(await closed.historyFor([7]), { days: [], cards: {}, jumps: null, play: null }, "everything else keeps working");
}
console.log("✓ price history: load, update, breaks, stored guide, alerts, when it loads");
