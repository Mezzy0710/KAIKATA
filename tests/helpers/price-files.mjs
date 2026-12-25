// Invented public price files: the writer of the format, an index over them, a server and a database
// in memory. The app only reads the format; docs in src/price-files.mjs.
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { FIELDS } from "../../src/price-files.mjs";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const addDays = (day, count) => new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10);

// prices: { [idProduct]: [trend, trend-foil, low, low-foil] } in cents, 0 = no price
export const dayOf = (day, prices) => {
  const ids = Object.keys(prices).map(Number).sort((a, b) => a - b);
  return { day, ids: Int32Array.from(ids), prices: FIELDS.map((_, f) => Int32Array.from(ids, (id) => prices[id][f])) };
};

export function encode(days, before = null, { head = {} } = {}) {
  const ids = [...new Set(days.flatMap((d) => [...d.ids]))].sort((a, b) => a - b);
  const on = (d) => {
    const at = new Map(d ? [...d.ids].map((id, i) => [id, i]) : []);
    return FIELDS.map((_, f) => Int32Array.from(ids, (id) => (at.has(id) ? d.prices[f][at.get(id)] : 0)));
  };
  const header = Buffer.from(JSON.stringify({ version: 1, days: days.map((d) => d.day), after: before?.day ?? null, products: ids.length, fields: FIELDS, ...head }));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(header.length);
  const parts = [size, header, Buffer.from(Int32Array.from(ids, (id, i) => id - (ids[i - 1] ?? 0)).buffer)];
  let last = on(before);
  for (const d of days) {
    const now = on(d);
    now.forEach((column, f) => parts.push(Buffer.from(column.map((x, i) => x - last[f][i]).buffer)));
    last = now;
  }
  return gzipSync(Buffer.concat(parts));
}

// All files of a public folder for these days. Like the real one: months that were finished on the day of
// the first export (`since`) exist only as month files, later days as day files, and every finished month too.
export function publish(days, { since = days.at(-1).day, createdAt = (day) => `${day}T02:42:01+0100` } = {}) {
  const files = new Map(), index = { version: 1, updated: "2026-01-01T00:00:00Z", firstDay: days[0].day, lastDay: days.at(-1).day, firstDayWithLow: null, missing: [], months: [], days: [] };
  const put = (file, bytes) => { files.set(file, bytes); return { file, bytes: bytes.length, sha256: sha256(bytes) }; };
  const current = days.at(-1).day.slice(0, 7);
  for (const month of new Set(days.map((d) => d.day.slice(0, 7)))) {
    if (month === current) continue;
    const list = days.filter((d) => d.day.startsWith(month));
    index.months.push({ month, from: list[0].day, to: list.at(-1).day, ...put(`months/${month}.bin.gz`, encode(list)) });
  }
  days.forEach((d, i) => {
    if (d.day.slice(0, 7) < since.slice(0, 7)) return;
    index.days.push({ day: d.day, after: days[i - 1]?.day ?? null, createdAt: createdAt(d.day), ...put(`days/${d.day}.bin.gz`, encode([d], days[i - 1] ?? null)) });
  });
  files.set("index.json", Buffer.from(JSON.stringify(index)));
  return { files, index };
}

export function server(files) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options, file: url.split("/main/")[1] });
    if (fetchImpl.offline) throw new TypeError("Failed to fetch");
    const bytes = fetchImpl.files.get(url.split("/main/")[1]);
    if (!bytes) return { ok: false, status: 404 };
    return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(bytes).buffer };
  };
  fetchImpl.files = files;
  fetchImpl.calls = calls;
  fetchImpl.asked = () => calls.splice(0).map((call) => call.file);
  return fetchImpl;
}

// The same interface as openPriceDatabase(). failWrite: the nth write breaks before anything is stored.
export function memoryDatabase() {
  const map = new Map();
  const db = {
    map, writes: 0, failWrite: 0,
    close() {},
    async read(keys) { return keys.map((key) => structuredClone(map.get(key))); },
    async list(prefix) { return [...map].filter(([key]) => key.startsWith(prefix)).map((entry) => structuredClone(entry)); },
    async keys(prefix) { return [...map.keys()].filter((key) => key.startsWith(prefix)); },
    async write(puts, deletes = []) {
      if (++db.writes === db.failWrite) throw new Error("QuotaExceededError");
      for (const key of deletes) map.delete(key);
      for (const [key, value] of puts) map.set(key, structuredClone(value));
    }
  };
  return db;
}
