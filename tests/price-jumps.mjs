// Sudden price jumps: the public file, its loading beside the prices, and what the screens say. Invented data.
import assert from "node:assert/strict";
import { searchAddress } from "../src/jump-search.mjs";
import { jumpDetails, jumpHeadline, jumpIn, jumpReason, jumpSource, readJumps } from "../src/price-jumps.mjs";
import { readHistory, runPriceUpdate } from "../src/price-history-store.mjs";
import { compactPriceGuide } from "../src/price-guide-loader.mjs";
import { guideModel, priceViewModel, watchChart } from "../src/panel-price-model.mjs?v=20270101f1";
import { homeTileStatus } from "../src/panel-home.mjs?v=20270101e1";
import { addDays, dayOf, memoryDatabase, publish, server, sha256 } from "./helpers/price-files.mjs";

const bytesOf = (file) => Buffer.from(JSON.stringify(file));
const jump = (over) => ({ card: 500, day: "2030-04-16", from: "2030-04-12", up: true, moved: 12, versions: 17, reasons: [{ kind: "unbanned", format: "commander", day: "2030-04-14" }], ...over });
const fileOf = (jumps, over) => ({ version: 1, lastDay: "2030-04-24", since: "2030-01-20", rulesSince: "2030-03-01", jumps, ...over });
const read = (file) => readJumps(bytesOf(file));

// ── the file ──
assert.deepEqual(read(fileOf([jump()])), { rulesSince: "2030-03-01", jumps: [jump()] });
assert.deepEqual(read(fileOf([jump({ reasons: [{ kind: "rumor", day: "2030-04-14" }, { kind: "banned", format: "constructor", day: "2030-04-14" }, { kind: "printing", day: "2030-04-01", text: "<b>" }] })])).jumps[0].reasons,
  [{ kind: "printing", format: "", day: "2030-04-01" }], "unknown reasons are left out, no text from outside is kept");
for (const bad of [{ card: "500" }, { day: "soon" }, { from: "2030-04-16" }, { up: 1 }, { moved: 0 }, { reasons: null }]) assert.throws(() => read(fileOf([jump(bad)])), (error) => error.problem === "damaged");
assert.throws(() => read(fileOf(null)), (error) => error.problem === "damaged");
assert.throws(() => read(fileOf([], { version: 2 })), (error) => error.problem === "version");

// "Search for a reason": the question holds the card, the days, the size and the rules, nothing else.
{
  const found = { up: false, visible: true, before: 2, end: 1.5, endDay: "2030-04-18", from: "2030-04-12", day: "2030-04-16", moved: 3, versions: 4 };
  const address = new URL(searchAddress("Fire // Ice & Co?", found));
  assert.equal(address.origin + address.pathname, "https://claude.ai/new");
  assert.deepEqual([...address.searchParams.keys()], ["q"]);
  const question = address.searchParams.get("q");
  assert.match(question, /card "Fire \/\/ Ice & Co\?" fall suddenly around 16 April 2030/);
  assert.match(question, /from €2\.00 on 12 April 2030 to €1\.50 on 18 April 2030/);
  assert.match(question, /3 of its 4 versions/);
  assert.match(question, /never proof[\s\S]*Reddit post alone does not count[\s\S]*No advice/);
  const hidden = new URL(searchAddress("Card", { ...found, up: true, visible: false, before: null, end: null, endDay: "" })).searchParams.get("q");
  assert.match(hidden, /rise suddenly/);
  assert.doesNotMatch(hidden, /€|null|undefined|Invalid/);
  assert.ok(searchAddress("A".repeat(140), found).length < 2000, "short enough for a link");
}

// An article as a possible reason: one plain sentence and a plain https address, otherwise it is left out.
const report = (over) => ({ kind: "report", day: "2030-04-10", text: "New crossover announced, players expect Rebels", url: "https://www.example.com/an-article/", ...over });
{
  const kept = (over) => read(fileOf([jump({ reasons: [report(over)] })])).jumps[0].reasons;
  assert.deepEqual(kept({ quote: "x" }), [{ kind: "report", format: "", day: "2030-04-10", text: report().text, url: report().url }]);
  for (const over of [{ text: "<b>bold words</b>" }, { text: "short" }, { text: "x".repeat(61) }, { text: 5 }, { text: "See https://example.com" }, { text: "Two lines\nof text" }, { day: "soon" },
    { url: "http://www.example.com/an-article/" }, { url: "javascript:alert(1)" }, { url: "https://a@example.com/an-article/" }, { url: "https://example.com/an-article?x=1" }, { url: "https://example.com/" }, { url: undefined }]) assert.deepEqual(kept(over), [], JSON.stringify(over));
}

// ── loading ──
const HOUR = 3600000, at = (day, hour = 8) => Date.parse(day) + hour * HOUR;
const site = (last, file) => {
  const days = [];
  for (let day = "2030-04-01"; day <= last; day = addDays(day, 1)) days.push(dayOf(day, { 1: [1000, 0, 900, 0] }));
  const made = publish(days);
  if (file) {
    const bytes = Buffer.isBuffer(file) ? file : bytesOf(file);
    made.files.set("jumps.json", bytes);
    made.files.set("index.json", bytesOf({ ...made.index, jumps: { file: "jumps.json", bytes: bytes.length, sha256: sha256(bytes) } }));
  }
  return made.files;
};
const update = (db, net, now) => runPriceUpdate({ database: db, fetchImpl: net, now: () => now });
const storedJumps = async (db) => (await readHistory(db, [1])).jumps;
{
  const db = memoryDatabase(), net = server(site("2030-04-20"));
  await update(db, net, at("2030-04-20"));
  assert.equal(await storedJumps(db), null, "files without jumps, as before");
  net.asked();
  await update(db, net, at("2030-04-20", 12));
  assert.deepEqual(net.asked(), [], "and no question because of that");

  net.files = site("2030-04-21", fileOf([jump()]));
  assert.deepEqual(await update(db, net, at("2030-04-21")), { problem: "", loaded: true });
  assert.deepEqual(net.asked(), ["index.json", "days/2030-04-21.bin.gz", "jumps.json"]);
  assert.equal((await storedJumps(db)).jumps[0].card, 500);
  net.files = site("2030-04-22", fileOf([jump()]));
  await update(db, net, at("2030-04-22"));
  assert.ok(!net.asked().includes("jumps.json"), "unchanged: not loaded again");

  // The new index with the old file, or no file: prices are fine, the old jumps stay, asked again after an hour.
  for (const [day, spoil] of [["2030-04-23", (files) => files.set("jumps.json", bytesOf(fileOf([])))], ["2030-04-24", (files) => files.delete("jumps.json")]]) {
    const next = fileOf([jump({ day, moved: 13 })]);
    net.files = site(day, next);
    spoil(net.files);
    assert.deepEqual(await update(db, net, at(day)), { problem: "", loaded: true });
    assert.notEqual((await storedJumps(db)).jumps[0].day, day);
    assert.equal((await db.read(["about"]))[0].lastDay, day);
    net.files = site(day, next); net.asked();
    await update(db, net, at(day) + HOUR / 2);
    assert.deepEqual(net.asked(), []);
    await update(db, net, at(day) + 2 * HOUR);
    assert.deepEqual(net.asked(), ["index.json", "jumps.json"]);
    assert.equal((await storedJumps(db)).jumps[0].day, day);
  }
  // Made for a newer KAIKATA: the old ones stay, and it is not loaded every hour.
  net.files = site("2030-04-25", fileOf([], { version: 2 }));
  assert.equal((await update(db, net, at("2030-04-25"))).problem, "");
  net.asked();
  await update(db, net, at("2030-04-25", 12));
  assert.deepEqual([net.asked(), (await storedJumps(db)).jumps.length], [[], 1]);
  // A mistake in the index entry does not cost the prices.
  net.files = site("2030-04-26");
  net.files.set("index.json", bytesOf({ ...JSON.parse(net.files.get("index.json")), jumps: { file: "../other", bytes: 1, sha256: "x" } }));
  assert.deepEqual(await update(db, net, at("2030-04-26")), { problem: "", loaded: true });
  assert.ok(!net.asked().includes("../other"));
  // Taken out of the public files: gone here too.
  net.files = site("2030-04-27");
  await update(db, net, at("2030-04-27"));
  assert.equal(await storedJumps(db), null);
}
{ // a panel from before the jumps, with today's prices already there: asks once
  const db = memoryDatabase(), net = server(site("2030-04-20", fileOf([jump()])));
  await update(db, net, at("2030-04-20"));
  const about = db.map.get("about");
  delete about.jumps; db.map.delete("jumps"); net.asked();
  await update(db, net, at("2030-04-20", 12));
  assert.deepEqual(net.asked(), ["index.json", "jumps.json"]);
}

// ── the move in a price line ──
const days = Array.from({ length: 95 }, (_, i) => addDays("2030-01-20", i)), today = days.at(-1), on = (day) => days.indexOf(day);
assert.equal(today, "2030-04-24");
const rising = days.map((_, i) => (i < on("2030-04-13") ? 10 + (i % 3) / 10 : i < on("2030-04-19") ? 14 : 18)), calm = days.map((_, i) => 10 + (i % 3) / 10);
const stored = (...jumps) => read(fileOf(jumps));
{
  const seen = jumpIn(stored(jump()), "500", days, rising);
  assert.deepEqual([seen.visible, seen.end, seen.endDay, seen.at, seen.ago], [true, 18, "2030-04-19", on("2030-04-16"), 8]);
  assert.match(jumpHeadline(seen), /^Rose suddenly by €[78]\.\d0 around 16 Apr$/);
  const words = jumpDetails(seen, "2030-03-01").join(" ");
  assert.match(words, /^Likely reason: it was unbanned in Commander on 14 April\. The timing fits, but that is no proof\. From €10\.\d0 to €18\.00, reached on 19 April\. 12 of the 17 versions/);
  assert.equal(jumpIn(stored(jump()), "501", days, rising), null);
  assert.equal(jumpIn(null, "500", days, rising), null, "nothing stored");
  assert.equal(jumpIn(stored(jump({ day: "2030-01-22", from: "2030-01-18" })), "500", days, rising), null, "before the line begins");
  // This printing did not follow, or is new.
  const other = jumpIn(stored(jump()), "500", days, calm);
  assert.deepEqual([other.visible, other.at, jumpHeadline(other)], [false, null, "Other versions of this card rose suddenly around 16 Apr"]);
  assert.match(jumpDetails(other)[1], /hardly moved/);
  assert.match(jumpDetails(jumpIn(stored(jump()), "500", days, rising.map((price, i) => (i > on("2030-04-14") ? price : null))))[1], /no price from before/);
  // The mark never lands on a missing day.
  assert.equal(jumpIn(stored(jump()), "500", days, rising.map((price, i) => (i === on("2030-04-16") ? null : price))).at, on("2030-04-17"));
  // The newest one the line shows wins over a newer one of other versions.
  assert.equal(jumpIn(stored(jump(), jump({ day: "2030-04-23", from: "2030-04-20", up: false })), "500", days, rising).day, "2030-04-16");
}
{ // a possible reason from an article
  const one = jumpIn(stored(jump({ reasons: [report()] })), "500", days, rising);
  assert.equal(jumpReason(one), "Possibly: New crossover announced, players expect Rebels");
  assert.equal(jumpDetails(one)[0], "Possible reason: New crossover announced, players expect Rebels. An article says so, but that is no proof.");
  assert.deepEqual(jumpSource(one), { site: "example.com", url: "https://www.example.com/an-article/", when: "10 April" });
  assert.equal(jumpSource({ ...one, reasons: [report({ day: "2030-02-15" })] }).when, "15 February, about 8 weeks before this move");
  assert.equal(jumpSource({ ...one, reasons: [report({ day: "2030-04-18" })] }).when, "18 April", "written after the move began");
  assert.deepEqual([jumpSource(jump()), jumpSource(jump({ reasons: [] }))], [null, null]);
}
{ // without a known reason; a fall; one version alone
  const falling = days.map((_, i) => (i < on("2030-04-13") ? 20 : 12));
  const text = (over, line, since = "2030-03-01") => jumpDetails(jumpIn(stored(jump(over)), "500", days, line), since).join(" ");
  assert.match(text({ reasons: [] }, rising), /No known reason: no unban shortly before\. In our test, about 1 in 4 such moves was probably coincidence\. From .* 12 of the 17 versions compared \(printings, regular and foil\) moved the same way\.$/);
  assert.match(text({ reasons: [], up: false }, falling), /no ban or new printing shortly before/);
  assert.match(text({ reasons: [] }, rising, "2030-04-20"), /our list of bans only starts on 20 April/);
  assert.match(text({ up: false, reasons: [{ kind: "printing", day: "2030-04-01" }] }, falling), /Possible reason: a new printing came to Cardmarket on 1 April.*no proof/);
  assert.match(text({ moved: 1, versions: 2 }, rising), /Only one version had clearly moved.*one odd sale may be behind it/);
  assert.match(text({ moved: 2, versions: 2 }, rising), /Both versions compared/);
  assert.match(text({ moved: 4, versions: 4 }, rising), /All 4 versions compared/);
  assert.match(jumpHeadline(jumpIn(stored(jump({ up: false })), "500", days, falling)), /^Fell suddenly by €8\.00/);
  for (const line of [text({}, rising), text({ reasons: [] }, rising)]) assert.doesNotMatch(line, /should|better to|wait|buy|sell/i, "no advice");
}

// ── the screens ──
const lines = { 1: rising, 2: calm.map((price) => price + 20) };
const guide = compactPriceGuide({
  savedAt: Date.parse(today), priceGuide: { createdAt: `${today}T02:00:00+0100`, priceGuides: [1, 2].map((id) => ({ idProduct: id, trend: lines[id].at(-1), low: lines[id].at(-1) })) },
  productList: { createdAt: `${today}T02:00:00+0100`, products: [1, 2].map((id) => ({ idProduct: id, name: "Invented Demon", idExpansion: 990000 + id, idMetacard: 500 })) }
});
const historyWith = (...jumps) => ({ days, jumps: stored(...jumps), cards: Object.fromEntries([1, 2].map((id) => [id, { normal: { trend: [...lines[id]], low: days.map(() => null) } }])) });
const status = { state: "ready", firstDay: days[0], lastDay: today, missing: [] };
const view = (history, over = {}) => priceViewModel({ guide, metacardId: "500", name: "Invented Demon", history, status, ...over });
{
  const model = view(historyWith(jump()));
  assert.match(model.jump.text, /^Rose suddenly by €/);
  assert.deepEqual([model.jump.known, model.swing, model.chart.jump], [true, null, on("2030-04-16")]);
  const calmOne = view(historyWith(jump()), { scope: "2" });
  assert.match(calmOne.jump.text, /^Other versions/);
  assert.deepEqual([calmOne.chart.jump, calmOne.swing.tone], [null, "good"]);
  const none = view(historyWith());
  assert.deepEqual([none.jump, none.chart.jump, /^This week (was normal|moved more than usual)\. In 4 of 5 weeks this price moves by €/.test(none.swing.text)], [null, null, true]);
  assert.equal(view({ ...historyWith(), jumps: null }).jump, null, "nothing loaded yet");

  // The cheapest printing is new: the line is of the others, so no amount is given for the price shown.
  const fresh = historyWith(jump());
  fresh.cards[1].normal.trend = days.map(() => null);
  const lead = view(fresh);
  assert.match(`${lead.jump.text}. ${lead.jump.details.join(" ")}`, /^Other versions.*The line shown here is of the other printings/);
  assert.equal(lead.chart.jump, null);

  const entry = (productId) => ({ id: `w${productId}`, cardName: "Invented Demon", printing: { productId }, finish: "nonfoil", targetCents: 900, targetBasis: "unit" });
  const row = (productId, history) => guideModel({ guide, entries: [entry(productId)], history }).watched[0].jumped;
  assert.match(row("1", historyWith(jump())), /^Rose suddenly by/);
  assert.equal(row("2", historyWith(jump())), "", "the price beside it did not jump");
  assert.equal(row("1", null), "");
  const chart = watchChart(guide, entry("1"), historyWith(jump()));
  assert.deepEqual([chart.jump, /^Rose/.test(chart.jumped)], [on("2030-04-16"), true]);
  // Older than two weeks: still in the price view, no longer marked in the lists.
  lines[1] = days.map((_, i) => (i < on("2030-03-02") ? 10 + (i % 2) / 10 : 18 + (i % 2) / 10));
  const old = historyWith(jump({ day: "2030-03-05", from: "2030-03-01", reasons: [] }));
  assert.equal(row("1", old), "");
  assert.deepEqual([view(old).jump.visible, view(old).swing], [true, null], "one jump would shape the usual move");
}
assert.equal(homeTileStatus({}, { jumped: 1 }).guide, "1 card moved suddenly");
assert.equal(homeTileStatus({}, {}).guide, "No prices yet");
console.log("✓ sudden price jumps");
