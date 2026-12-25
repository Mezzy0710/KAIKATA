// The public price files: strict index, checked files, format, and which files are needed.
import assert from "node:assert/strict";
import { PRICE_FILES_URL, checkFile, decodeFile, planFiles, readIndex } from "../src/price-files.mjs";
import { addDays, dayOf, encode, publish, sha256 } from "./helpers/price-files.mjs";

const plain = (days) => days.map((d) => ({ day: d.day, ids: [...d.ids], prices: d.prices.map((p) => [...p]) }));
const failsWith = (problem, run) => assert.rejects(async () => run(), (error) => error.problem === problem, problem);

assert.match(PRICE_FILES_URL, /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/main\/$/, "one address, the one an extension may read");

// ── format ──
const one = dayOf("2030-01-01", { 5: [100, 0, 90, 0], 9: [250, 300, 0, 0] });
const two = dayOf("2030-01-02", { 5: [0, 0, 80, 0], 7: [40, 0, 0, 0] }); // 9 vanished, 7 is new, a price fell to none
const gap = dayOf("2030-01-04", { 5: [110, 0, 80, 0], 7: [40, 0, 0, 5] });
assert.deepEqual(plain(await decodeFile(encode([one]))), plain([one]));
assert.deepEqual(plain(await decodeFile(encode([two], one), one)), plain([two]));
assert.deepEqual(plain(await decodeFile(encode([gap], two), two)), plain([gap]), "a day after a gap");
const month = await decodeFile(encode([one, two, gap]));
assert.deepEqual(month.map((d) => d.day), ["2030-01-01", "2030-01-02", "2030-01-04"]);
assert.deepEqual([...month[1].ids], [5, 7, 9]);
assert.deepEqual([...month[1].prices[0]], [0, 40, 0]);
await failsWith("damaged", () => decodeFile(encode([two], one), null));
await failsWith("damaged", () => decodeFile(encode([gap], two), one));
await failsWith("damaged", () => decodeFile(encode([one]).subarray(0, 40)));
await failsWith("damaged", () => decodeFile(encode([one], null, { head: { products: 3 } })));
await failsWith("damaged", () => decodeFile(encode([one], null, { head: { fields: ["low", "trend", "trend-foil", "low-foil"] } })));
await failsWith("version", () => decodeFile(encode([one], null, { head: { version: 2 } })));
{
  const bytes = encode([one]), entry = { file: "days/2030-01-01.bin.gz", bytes: bytes.length, sha256: sha256(bytes) };
  await checkFile(bytes, entry);
  const bent = Buffer.from(bytes);
  bent[20] ^= 1;
  await failsWith("damaged", () => checkFile(bent, entry));
  await failsWith("damaged", () => checkFile(bytes.subarray(1), entry));
}

// ── index ──
const calendar = (first, count, skip = []) => Array.from({ length: count }, (_, i) => addDays(first, i)).filter((day) => !skip.includes(day)).map((day, i) => dayOf(day, { 5: [100 + i, 0, 0, 0] }));
const text = (index) => new TextEncoder().encode(JSON.stringify(index));
const { index } = publish(calendar("2030-01-20", 40), { since: "2030-02-01" });
assert.deepEqual(readIndex(text(index)), { firstDay: "2030-01-20", lastDay: "2030-02-28", months: index.months, days: index.days });
await failsWith("version", () => readIndex(text({ ...index, version: 2 })));
for (const [what, bad] of Object.entries({
  "no JSON": null,
  "no days": { ...index, days: undefined },
  "a path that leads elsewhere": { ...index, days: [{ ...index.days[0], file: "../../other/file" }] },
  "a file of another day": { ...index, days: [{ ...index.days[0], file: index.days[1].file }] },
  "no checksum": { ...index, months: [{ ...index.months[0], sha256: "" }] },
  "a day that does not exist": { ...index, lastDay: "2030-02-31" },
  "a last day without a file": { ...index, lastDay: "2030-03-01" },
  "an impossible size": { ...index, months: [{ ...index.months[0], bytes: 1e9 }] },
  "a wrong creation date": { ...index, days: index.days.map((d) => ({ ...d, createdAt: "today" })) }
})) await assert.rejects(async () => readIndex(bad ? text(bad) : new TextEncoder().encode("<html>")), (error) => error.problem === "damaged", what);

// ── which files ──
const plan = (made, last) => planFiles(made.index, last).map((batch) => batch.files.map((f) => f.file.replace(/\.bin\.gz$|^days\/|^months\//g, "")));
// 126 days, 2030-01-01 to 2030-05-06; exported since 2030-04. A day file counts 100 kB, a month file is small here.
const year = publish(calendar("2030-01-01", 126), { since: "2030-04-01" });
const big = { index: { ...year.index, months: year.index.months.map((m) => ({ ...m, bytes: 2_000_000 })), days: year.index.days.map((d) => ({ ...d, bytes: 100_000 })) } };
const may = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `2030-05-0${from + i}`);
assert.deepEqual(plan(big, null), [["2030-02"], ["2030-03"], ["2030-04"], may(1, 6)], "first time, in the middle of a month: 90 days back is 5 February");
assert.deepEqual(plan(big, "2030-05-06"), [], "nothing new");
assert.deepEqual(plan(big, "2030-05-07"), [], "the index is older than what is there");
assert.deepEqual(plan(big, "2030-05-05"), [["2030-05-06"]], "one day later");
assert.deepEqual(plan(big, "2030-05-03"), [may(4, 6)], "three days later");
assert.deepEqual(plan(big, "2030-04-29"), [["2030-04-30"], may(1, 6)], "over the end of a month: the small day file");
assert.deepEqual(plan(big, "2030-04-05"), [["2030-04"], may(1, 6)], "a longer break: the month file is smaller than 25 days");
assert.deepEqual(plan(big, "2030-03-27"), [["2030-03"], ["2030-04"], may(1, 6)], "40 days: March has no day files");
assert.deepEqual(plan(big, "2029-06-01"), [["2030-02"], ["2030-03"], ["2030-04"], may(1, 6)], "a year away: only the last 90 days");
{
  const first = publish(calendar("2030-01-01", 121), { since: "2030-04-01" }); // to 2030-05-01
  assert.deepEqual(plan(first, null).at(-1), ["2030-05-01"], "first day of a month");
  const holes = publish(calendar("2030-04-01", 36, ["2030-05-03"]), { since: "2030-05-01" }); // no 3 May
  assert.deepEqual(plan(holes, "2030-05-02"), [["2030-05-04", "2030-05-05", "2030-05-06"]], "a missing day");
  assert.deepEqual(plan(holes, "2030-05-03"), [["2030-04"], ["2030-05-01", "2030-05-02", "2030-05-04", "2030-05-05", "2030-05-06"]], "a last day the files do not know: from the start");
  assert.deepEqual(plan(publish(calendar("2030-05-02", 3)), null), [["2030-05-02", "2030-05-03", "2030-05-04"]], "a folder that began this month");
  const broken = { index: { ...big.index, days: big.index.days.filter((d) => d.day !== "2030-05-02") } };
  await failsWith("damaged", () => planFiles(broken.index, null));
}
console.log("✓ price files: index, checksums, format, and which files are needed");
