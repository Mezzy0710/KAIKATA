// Loads the public price files and keeps them in IndexedDB, because chrome.storage.local is nearly
// full with the price guide. Runs in price-history-worker.mjs, so that no step blocks the panel.
//
// Records in the one object store, all written in whole transactions:
//   about                       { version, firstDay, lastDay, createdAt, publicDay, checkedAt, problem, jumps }
//                               jumps: checksum of the stored jumps, "none" if there are none, "" if they are still due
//   jumps                       the sudden price jumps, see price-jumps.mjs
//   last                        the full newest day, which the next day file builds on
//   m/<month>/<group>           prices of 2,000 product IDs in one month, compressed
import { FIELDS, JUMPS_FILE, PRICE_FILES_URL, PriceFileError, addDays, checkEntry, checkFile, decodeFile, monthOf, planFiles, readIndex, unzip, zip } from "./price-files.mjs";
import { readJumps } from "./price-jumps.mjs";
import { PRICE_GUIDE_STORAGE_KEY } from "./price-guide.mjs";
import { withGuideLock, withPublicDay } from "./price-guide-loader.mjs";

const DATABASE = "kaikata-prices", STORE = "prices", LOCK = "kaikata-prices";
const GROUP = 2000, PARALLEL = 6;
const HOUR = 3600000;
const SHOWN_DAYS = 120; // historyFor(): enough for "three months ago"

export const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// ── database ──
const done = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

export async function openPriceDatabase(indexedDB = globalThis.indexedDB) {
  const opening = indexedDB.open(DATABASE, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
  const db = await done(opening);
  db.onversionchange = () => db.close();
  const reading = () => db.transaction(STORE).objectStore(STORE);
  return {
    close: () => db.close(),
    async read(keys) {
      const store = reading();
      return Promise.all(keys.map((key) => done(store.get(key))));
    },
    async list(prefix) {
      const store = reading(), range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const [keys, values] = await Promise.all([done(store.getAllKeys(range)), done(store.getAll(range))]);
      return keys.map((key, i) => [key, values[i]]);
    },
    // Everything or nothing.
    write(puts, deletes = []) {
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE, "readwrite"), store = transaction.objectStore(STORE);
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
        for (const key of deletes) store.delete(key);
        for (const [key, value] of puts) store.put(value, key);
      });
    }
  };
}

const packed = (numbers) => zip(new Uint8Array(numbers.buffer, numbers.byteOffset, numbers.byteLength));
const unpacked = async (bytes) => new Int32Array((await unzip(bytes)).buffer);

// ── one group of products in one month ──
// Numbers: count of days, count of products, days of the month, product IDs, then per field and product
// the price of each day as the difference to the day before.
const groupKey = (month, group) => `m/${month}/${String(group).padStart(6, "0")}`;

function readGroup(numbers) {
  const days = numbers.subarray(2, 2 + numbers[0]), ids = numbers.subarray(2 + numbers[0], 2 + numbers[0] + numbers[1]), start = 2 + days.length + ids.length;
  return {
    days, ids,
    series(product, field) {
      const from = start + (field * ids.length + product) * days.length, values = numbers.slice(from, from + days.length);
      for (let i = 1; i < values.length; i++) values[i] += values[i - 1];
      return values;
    }
  };
}

function writeGroup(slices, old) {
  const days = [...new Set([...(old?.days || []), ...slices.map((slice) => slice.date)])].sort((a, b) => a - b);
  const known = new Set(old?.ids);
  for (const { ids, start, end } of slices) for (let i = start; i < end; i++) known.add(ids[i]);
  const ids = Int32Array.from(known).sort(), row = new Map(Array.from(ids, (id, i) => [id, i]));
  const head = 2 + days.length + ids.length, numbers = new Int32Array(head + FIELDS.length * ids.length * days.length);
  numbers.set([days.length, ids.length, ...days, ...ids]);
  const place = (field, id, day) => head + (field * ids.length + row.get(id)) * days.length + day;
  if (old) {
    const at = [...old.days].map((day) => days.indexOf(day));
    old.ids.forEach((id, product) => FIELDS.forEach((_, field) => old.series(product, field).forEach((price, i) => { numbers[place(field, id, at[i])] = price; })));
  }
  for (const slice of slices) {
    const day = days.indexOf(slice.date);
    for (let i = slice.start; i < slice.end; i++) for (let field = 0; field < FIELDS.length; field++) numbers[place(field, slice.ids[i], day)] = slice.prices[field][i];
  }
  for (let from = head; from < numbers.length; from += days.length) for (let i = from + days.length - 1; i > from; i--) numbers[i] -= numbers[i - 1];
  return numbers;
}

// Adds decoded days of one month, or replaces the month with a complete one.
async function storeDays(database, { month, whole }, days, about) {
  const groups = new Map(), date = (day) => Number(day.slice(8));
  for (const { day, ids, prices } of days) {
    for (let start = 0, end = 0; start < ids.length; start = end) {
      const group = Math.floor(ids[start] / GROUP);
      while (end < ids.length && ids[end] < (group + 1) * GROUP) end++;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push({ date: date(day), ids, prices, start, end });
    }
  }
  const stored = new Map(await database.list(`m/${month}/`)), puts = [];
  for (const [group, slices] of groups) {
    const key = groupKey(month, group), old = !whole && stored.get(key);
    puts.push([key, await packed(writeGroup(slices, old && readGroup(await unpacked(old))))]);
  }
  const { day, ids, prices } = days.at(-1), last = new Int32Array(ids.length * (1 + FIELDS.length));
  [ids, ...prices].forEach((column, i) => last.set(column, i * ids.length));
  const kept = new Set(puts.map(([key]) => key));
  await database.write([...puts, ["last", { day, createdAt: about.createdAt, bytes: await packed(last) }], ["about", about]], whole ? [...stored.keys()].filter((key) => !kept.has(key)) : []);
}

export const readAbout = async (database) => {
  const [about] = await database.read(["about"]);
  return about?.version === 1 ? about : null;
};

// The full newest day: { day, createdAt, ids, prices }, or null.
async function readLastDay(database) {
  try {
    const [{ day, createdAt, bytes }] = await database.read(["last"]);
    const numbers = await unpacked(bytes), n = numbers.length / (1 + FIELDS.length);
    return { day, createdAt, ids: numbers.subarray(0, n), prices: FIELDS.map((_, f) => numbers.subarray((f + 1) * n, (f + 2) * n)) };
  } catch { return null; }
}

/** { days, cards: { [id]: { normal: { trend, low }, foil: { trend, low } } }, jumps } in euros, null = no price. */
export async function readHistory(database, productIds, shown = SHOWN_DAYS) {
  const about = await readAbout(database);
  if (!about?.lastDay) return { days: [], cards: {}, jumps: null };
  const first = [addDays(about.lastDay, 1 - shown), about.firstDay].sort().at(-1), days = [];
  for (let day = first; day <= about.lastDay; day = addDays(day, 1)) days.push(day);
  const ids = [...new Set(productIds.map(Number))].filter(Number.isInteger), empty = () => days.map(() => null);
  const cards = Object.fromEntries(ids.map((id) => [id, { normal: { trend: empty(), low: empty() }, foil: { trend: empty(), low: empty() } }]));
  const months = [...new Set(days.map(monthOf))], groups = [...new Set(ids.map((id) => Math.floor(id / GROUP)))];
  const wanted = months.flatMap((month) => groups.map((group) => ({ month, group })));
  const [jumps, ...records] = await database.read(["jumps", ...wanted.map(({ month, group }) => groupKey(month, group))]);
  await Promise.all(wanted.map(async ({ month, group }, i) => {
    if (!records[i]) return;
    const stored = readGroup(await unpacked(records[i])), start = days.findIndex((day) => day.startsWith(month)) - Number(days.find((day) => day.startsWith(month)).slice(8));
    for (const id of ids) {
      const product = Math.floor(id / GROUP) === group ? stored.ids.indexOf(id) : -1;
      if (product < 0) continue;
      const { normal, foil } = cards[id];
      [normal.trend, foil.trend, normal.low, foil.low].forEach((column, field) => stored.series(product, field).forEach((cents, d) => {
        const at = start + stored.days[d];
        if (cents && at >= 0 && at < days.length) column[at] = cents / 100;
      }));
    }
  }));
  return { days, cards, jumps: jumps ?? null };
}

// ── loading ──
async function download(fetchImpl, file, cache) {
  let response;
  try {
    response = await fetchImpl(PRICE_FILES_URL + file, { credentials: "omit", referrerPolicy: "no-referrer", cache });
    if (response.ok) return new Uint8Array(await response.arrayBuffer());
  } catch (error) { throw new PriceFileError("offline", `${file}: ${error.message}`); }
  throw new PriceFileError("offline", `${file}: HTTP ${response.status}`);
}

// The jumps are an extra: whatever goes wrong here, the prices are loaded and no problem is shown. The old jumps
// stay. A file that did not arrive whole is asked for again after an hour: GitHub can hand out the new index
// and the old file for some minutes.
async function loadJumps(database, about, index, fetchImpl) {
  if (!index.jumps) {
    if (about.jumps !== "none") await database.write([], ["jumps"]);
    about.jumps = "none";
    return;
  }
  const { sha256 } = index.jumps;
  if (about.jumps && about.jumps === sha256) return;
  about.jumps = "";
  checkEntry(index.jumps, JUMPS_FILE);
  const bytes = await download(fetchImpl, JUMPS_FILE, "no-store");
  await checkFile(bytes, index.jumps);
  about.jumps = sha256; // it came as it was published: asking again would not change what it says
  const jumps = readJumps(bytes);
  try { await database.write([["jumps", jumps]]); } catch (error) { about.jumps = ""; throw error; }
}

async function loadNewDays(database, about, { fetchImpl, onShare }) {
  const index = readIndex(await download(fetchImpl, "index.json", "no-cache"));
  about.publicDay = index.lastDay;
  let last = about.lastDay ? await readLastDay(database) : null;
  const batches = planFiles(index, last?.day ?? null), total = batches.flatMap((batch) => batch.files).reduce((sum, entry) => sum + entry.bytes, 0);
  let bytes = 0;
  for (const batch of batches) {
    const days = [];
    let failure = null;
    for (let i = 0; i < batch.files.length && !failure; i += PARALLEL) {
      const entries = batch.files.slice(i, i + PARALLEL);
      const files = await Promise.allSettled(entries.map((entry) => download(fetchImpl, entry.file, "no-store")));
      try {
        for (const [k, entry] of entries.entries()) {
          if (files[k].status === "rejected") throw files[k].reason;
          await checkFile(files[k].value, entry);
          const decoded = await decodeFile(files[k].value, batch.whole ? null : last);
          if (decoded[0].day !== (entry.from ?? entry.day) || decoded.at(-1).day !== (entry.to ?? entry.day) || decoded.some(({ day }) => monthOf(day) !== batch.month)) throw new PriceFileError("damaged", `Wrong days in ${entry.file}`);
          days.push(...decoded);
          last = decoded.at(-1);
          about.createdAt = entry.createdAt ?? "";
          bytes += entry.bytes;
          onShare(Math.min(bytes / total, 0.99));
        }
      } catch (error) { failure = error; }
    }
    if (days.length) { // the good days before a damaged file count
      const next = { ...about, firstDay: about.firstDay || days[0].day, lastDay: last.day };
      try { await storeDays(database, batch, days, next); } catch (error) { throw new PriceFileError("storage", error?.message); }
      Object.assign(about, next);
    }
    if (failure) throw failure;
  }
  if (batches.length) onShare(1);
  try { await loadJumps(database, about, index, fetchImpl); } catch (error) { console.info("[KAIKATA] Price jumps:", error?.message); }
  return batches.length > 0;
}

// Today's prices or the jumps are not there, and the last question was over an hour ago.
export function isDue(about, now) {
  const since = now - (about?.checkedAt || 0);
  return !(since >= 0 && since < HOUR) && !(about?.lastDay >= utcDay(now) && about.jumps);
}

/**
 * Brings the stored history up to date: { problem, loaded }. Asks at most once an hour and only while
 * the newest stored day is not today's; `force` always asks. Never throws; what is stored stays usable.
 */
export async function runPriceUpdate({ database, fetchImpl = (...args) => fetch(...args), now = Date.now, force = false, onShare = () => {}, locks = globalThis.navigator?.locks }) {
  const run = async () => {
    const stored = (await readAbout(database)) || { version: 1, firstDay: "", lastDay: "", createdAt: "", publicDay: "", checkedAt: 0, problem: "" };
    if (!force && !isDue(stored, now())) return { problem: stored.problem, loaded: false };
    const about = { ...stored, problem: "" };
    let loaded = false;
    try { loaded = await loadNewDays(database, about, { fetchImpl, onShare }); }
    catch (error) {
      about.problem = error instanceof PriceFileError ? error.problem : "damaged";
      console.info("[KAIKATA] Price history:", error.message);
      loaded = about.lastDay !== stored.lastDay;
      // createdAt belongs to the newest day that was stored, not to one that failed.
      about.createdAt = (await readAbout(database))?.createdAt ?? "";
    }
    about.checkedAt = now();
    await database.write([["about", about]]);
    return { problem: about.problem, loaded };
  };
  try { return await (locks ? locks.request(LOCK, run) : run()); }
  catch (error) {
    console.info("[KAIKATA] Price history:", error?.message);
    return { problem: "storage", loaded: false };
  }
}

// ── one price everywhere ──
/** Writes the newest public day into the stored price guide if it is newer. Runs in the extension's worker. */
export async function applyPublicPrices({ storage, database, now = Date.now }) {
  const day = await readLastDay(database);
  if (!day?.createdAt) return false;
  return withGuideLock(async () => {
    const guide = withPublicDay((await storage.get(PRICE_GUIDE_STORAGE_KEY))?.[PRICE_GUIDE_STORAGE_KEY], day, now());
    if (guide) await storage.set({ [PRICE_GUIDE_STORAGE_KEY]: guide });
    return Boolean(guide);
  });
}
