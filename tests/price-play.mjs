// Tournament totals: the public file, its loading beside the prices. Invented data.
import assert from "node:assert/strict";
import { playedIn, readPlay } from "../src/price-play.mjs";
import { isDue, readAbout, readHistory, runPriceUpdate } from "../src/price-history-store.mjs";
import { dayOf, memoryDatabase, publish, server, sha256 } from "./helpers/price-files.mjs";

console.info = () => {}; // the messages about the broken files below
const bytesOf = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value));
const ID = "00000000-0000-4000-8000-000000000001";
const file = (over) => ({ version: 1, source: "TopDeck.gg", link: "https://topdeck.gg", from: "2029-04-01", to: "2030-04-01", decks: { legacy: 2000, oathbreaker: 1500 },
  cards: { [ID]: { legacy: 260, oathbreaker: 20 } }, rotation: { day: "2030-07-01", staying: ["abc"] }, ...over });
const read = (over) => readPlay(bytesOf(file(over)));

assert.deepEqual(read(), { from: "2029-04-01", to: "2030-04-01", decks: { legacy: 2000 }, cards: { [ID]: { legacy: 260 } }, rotation: { day: "2030-07-01", staying: ["abc"] } }, "an unknown format is left out");
assert.deepEqual(playedIn(read(), ID).formats, [{ name: "Legacy", share: 13 }]);
assert.deepEqual([playedIn(read(), "other").formats, playedIn(null, ID), playedIn(read(), "")], [[], null, null]);
for (const [over, problem] of [[{ version: 2 }, "version"], [{ decks: { legacy: 0 } }, "damaged"], [{ cards: { [ID]: { legacy: 2001 } } }, "damaged"], [{ cards: { [ID]: "x" } }, "damaged"], [{ rotation: null }, "damaged"], [{ rotation: { day: "soon", staying: ["abc"] } }, "damaged"]]) {
  assert.throws(() => read(over), (error) => error.problem === problem, JSON.stringify(over));
}
assert.throws(() => readPlay(bytesOf("<html>")), /not JSON/);

const site = (day, play) => {
  const made = publish([dayOf("2030-04-01", { 1: [100, 0, 90, 0] }), dayOf(day, { 1: [110, 0, 95, 0] })]);
  if (play) {
    const bytes = bytesOf(play);
    made.files.set("play.json", bytes);
    made.files.set("index.json", bytesOf({ ...made.index, play: { file: "play.json", bytes: bytes.length, sha256: sha256(bytes) } }));
  }
  return made.files;
};
const db = memoryDatabase(), now = Date.parse("2030-04-02T12:00:00Z"), net = server(site("2030-04-02", file()));
const update = (at = now) => runPriceUpdate({ database: db, fetchImpl: net, now: () => at, locks: null });
const stored = async () => (await readHistory(db, [1])).play;
await update();
assert.equal((await stored()).cards[ID].legacy, 260);
assert.equal(isDue(await readAbout(db), now + 7200000), false, "all there: not asked again today");
net.asked();
// A changed file that arrives broken: the prices are fine, the old totals stay, asked again after an hour.
net.files = site("2030-04-02", file({ to: "2030-04-02" }));
net.files.set("play.json", bytesOf(file()));
assert.deepEqual(await runPriceUpdate({ database: db, fetchImpl: net, now: () => now, force: true, locks: null }), { problem: "", loaded: false });
assert.equal((await stored()).to, "2030-04-01");
assert.equal(isDue(await readAbout(db), now + 7200000), true);
net.files.set("play.json", bytesOf(file({ to: "2030-04-02" })));
await update(now + 7200000);
assert.equal((await stored()).to, "2030-04-02");
// Taken off the site: gone here too.
net.files = site("2030-04-02");
await runPriceUpdate({ database: db, fetchImpl: net, now: () => now, force: true, locks: null });
assert.equal(await stored(), null);
console.log("✓ tournament totals: format, loading beside the prices");
