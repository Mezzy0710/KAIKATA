// The public price files that every KAIKATA reads: daily Cardmarket prices of all printings, without
// a key. Pure apart from Web Crypto and DecompressionStream; loading and storing is price-history-store.mjs.
//
//   index.json               which files exist, with size and SHA-256
//   months/YYYY-MM.bin.gz    all days of a finished month, complete in itself
//   days/YYYY-MM-DD.bin.gz   the change to the day before (`after` in the index)
//   jumps.json               sudden price jumps, replaced every day (price-jumps.mjs)
//   play.json                tournament totals per card and the next Standard rotation (price-play.mjs)
//   sold.json                how every printing was sold (price-sold.mjs)
//
// Months that were finished when the files were first published have no day files. A .bin.gz file is
// gzip over, little endian: uint32 length of the header; the header as JSON { version, days, after,
// products: n, fields }; int32 × n product IDs, ascending, each as the difference to the one before;
// then per day and field int32 × n, the price in cents minus the price of the day before. 0 = no price.
// A product that is missing in a file has no price on that file's days.

// The only address the price files are loaded from.
export const PRICE_FILES_URL = "https://raw.githubusercontent.com/Mezzy0710/kaikata-prices/main/";
export const FIELDS = Object.freeze(["trend", "trend-foil", "low", "low-foil"]);
export const JUMPS_FILE = "jumps.json", PLAY_FILE = "play.json", SOLD_FILE = "sold.json";
export const HISTORY_DAYS = 90; // this far back from the newest day

const VERSION = 1;
const MAX_BYTES = 20_000_000, MAX_PRODUCTS = 2_000_000;

// problem: "offline", "damaged", "version" (made for a newer KAIKATA) or "storage".
export class PriceFileError extends Error {
  constructor(problem, message) {
    super(message);
    this.name = "PriceFileError";
    this.problem = problem;
  }
}
const damaged = (message) => new PriceFileError("damaged", message);

export const addDays = (day, count) => new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10);
export const monthOf = (day) => day.slice(0, 7);
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && addDays(value, 0) === value;
// Cardmarket writes +0100, which not every engine reads.
export const createdAtMs = (value) => Date.parse(String(value ?? "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));

export function checkEntry(entry, file) {
  if (entry?.file !== file || !Number.isInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > MAX_BYTES || !/^[0-9a-f]{64}$/.test(entry.sha256)) throw damaged(`Bad entry for ${file}`);
}

export function readIndex(bytes) {
  let index;
  try { index = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw damaged("The index is not JSON"); }
  if (index?.version !== VERSION) throw Number.isInteger(index?.version) ? new PriceFileError("version", `Index version ${index.version}`) : damaged("The index has no version");
  const { firstDay, lastDay, months, days } = index;
  if (!isDay(firstDay) || !isDay(lastDay) || !Array.isArray(months) || !Array.isArray(days)) throw damaged("The index is incomplete");
  let previous = "";
  for (const entry of months) {
    checkEntry(entry, `months/${entry?.month}.bin.gz`);
    if (!isDay(entry.from) || !isDay(entry.to) || entry.from > entry.to || monthOf(entry.from) !== entry.month || monthOf(entry.to) !== entry.month || entry.month <= previous) throw damaged(`Bad month ${entry.month}`);
    previous = entry.month;
  }
  previous = "";
  for (const entry of days) {
    checkEntry(entry, `days/${entry?.day}.bin.gz`);
    if (!isDay(entry.day) || entry.day <= previous || !(entry.after === null || (isDay(entry.after) && entry.after < entry.day))) throw damaged(`Bad day ${entry.day}`);
    if (entry.createdAt !== undefined && !Number.isFinite(createdAtMs(entry.createdAt))) throw damaged(`Bad date of ${entry.day}`);
    previous = entry.day;
  }
  if (lastDay !== [months.at(-1)?.to, days.at(-1)?.day].filter(Boolean).sort().at(-1)) throw damaged("The last day has no file");
  // Not checked here: a mistake in the entries of these must not cost the prices.
  return { firstDay, lastDay, months, days, ...(index.jumps ? { jumps: index.jumps } : {}), ...(index.play ? { play: index.play } : {}), ...(index.sold ? { sold: index.sold } : {}) };
}

/**
 * The files that lead from the newest stored day (null: nothing stored) to the newest public one, as
 * [{ month, whole, files }] in order. `whole`: one file with the complete month; otherwise day files.
 */
export function planFiles(index, last = null) {
  if (last && last >= index.lastDay) return [];
  const from = [addDays(index.lastDay, -HISTORY_DAYS), index.firstDay, ...(last ? [addDays(last, 1)] : [])].sort().at(-1);
  const batches = [];
  let at = last;
  for (const month of new Set([...index.months.map((entry) => entry.month), ...index.days.map((entry) => monthOf(entry.day))].sort())) {
    if (month < monthOf(from)) continue;
    const whole = index.months.find((entry) => entry.month === month);
    const days = index.days.filter((entry) => monthOf(entry.day) === month && (!at || entry.day > at));
    const end = whole?.to ?? days.at(-1)?.day;
    if (!end || (at && end <= at)) continue;
    const follows = days.length > 0 && days.at(-1).day === end && days.every((entry, i) => entry.after === (i ? days[i - 1].day : at));
    if (follows && !(whole && whole.bytes < days.reduce((sum, entry) => sum + entry.bytes, 0))) batches.push({ month, whole: false, files: days });
    else if (whole) batches.push({ month, whole: true, files: [whole] });
    else if (last) return planFiles(index, null); // the files do not know the stored day
    else throw damaged(`No way to ${month}`);
    at = end;
  }
  return batches;
}

export async function checkFile(bytes, entry) {
  const hash = bytes.length === entry.bytes && new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if (!hash || [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("") !== entry.sha256) throw damaged(`Wrong checksum: ${entry.file}`);
}

const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
export const zip = (bytes) => through(bytes, new CompressionStream("gzip"));
export const unzip = (bytes) => through(bytes, new DecompressionStream("gzip"));

/** [{ day, ids: Int32Array, prices: Int32Array per field }]. before: the day a day file builds on. */
export async function decodeFile(file, before = null) {
  let bytes, head, start;
  try {
    bytes = await unzip(file);
    start = 4 + new DataView(bytes.buffer).getUint32(0, true);
    head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, start)));
  } catch { throw damaged("The file cannot be read"); }
  if (head?.version !== VERSION) throw new PriceFileError("version", `File version ${head?.version}`);
  const { days, after, products: n, fields } = head;
  if (String(fields) !== String(FIELDS) || !Array.isArray(days) || !days.length || !days.every((day, i) => isDay(day) && (!i || day > days[i - 1]))
    || !Number.isInteger(n) || n < 0 || n > MAX_PRODUCTS || bytes.length !== start + 4 * n * (1 + FIELDS.length * days.length)) throw damaged("The file has another format");
  if ((after ?? null) !== (before?.day ?? null)) throw damaged(`The file follows ${after}, not ${before?.day}`);
  const numbers = new Int32Array(bytes.buffer.slice(start));
  const ids = numbers.slice(0, n);
  for (let i = 0; i < n; i++) {
    if (ids[i] < 1) throw damaged("The product IDs are out of order");
    if (i) ids[i] += ids[i - 1];
  }
  let last = FIELDS.map((_, f) => {
    const column = new Int32Array(n);
    if (before) for (let i = 0, b = 0; i < n; i++) {
      while (before.ids[b] < ids[i]) b++;
      if (before.ids[b] === ids[i]) column[i] = before.prices[f][b];
    }
    return column;
  });
  let at = n;
  return days.map((day) => {
    last = last.map((column) => {
      const next = numbers.slice(at, at += n);
      for (let i = 0; i < n; i++) if ((next[i] += column[i]) < 0) throw damaged("A price is below zero");
      return next;
    });
    return { day, ids, prices: last };
  });
}
