// Why a card costs what it costs: the public file sold.json, the groups to compare with, the wording, the ranks. Invented data.
import assert from "node:assert/strict";
import { readSold, soldAbout } from "../src/price-sold.mjs";
import { whyPrice } from "../src/why-price.mjs";
import { compactPriceGuide } from "../src/price-guide-loader.mjs";
import { GROUP_RANKS_KEY, createGroupRanks } from "../src/group-ranks.mjs";
import { readHistory, readSoldAbout, runPriceUpdate } from "../src/price-history-store.mjs";
import { dayOf, memoryDatabase, publish, server, sha256 } from "./helpers/price-files.mjs";

console.info = () => {}; // the messages about the broken files below
const bytesOf = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value));
// 1 to 6: a bundle, 1 also in a box in foil. 11 to 16: six Secret Lairs. 17: a Secret Lair card that also came as a promo (18).
// 21 to 26: rares of a booster, 27: card 21 again in collector boosters. 31: not known.
const file = (over) => ({
  version: 1, source: "MTGJSON", link: "https://mtgjson.com",
  products: [["Invented Bundle", "2030-02-01", 1, 24], ["Invented Box", "2030-02-01"], ...[1, 2, 3, 4, 5, 6].map((n) => [`Secret Lair Drop Hero ${n} Foil`, "2030-03-05"])],
  sets: { abc: "2030-02-01", sld: "2020-01-01", old: "2005-01-01" },
  groups: [["bundle", [0], "abc", "", "", 0, 1, [1, 1, 1, 1, 1, 1]], ["box", [1], "abc", "", "", 1, 1, [1]],
    ...[1, 2, 3, 4, 5, 6].map((n) => ["secretlair", [n + 1], "sld", "", "", 0, 1, n === 6 ? [16, 1] : [10 + n]]),
    ["booster", [], "old", "rare", "", 0, 0, [21, 1, 1, 1, 1, 1]], ["collector", [], "old", "rare", "showcase", 0, 0, [27]], ["hologram", [], "old", "", "", 0, 0, [31]]], ...over
});
const read = (over) => readSold(bytesOf(file(over)));
const sold = read();
assert.equal(sold.groups.length, 10, "a kind this version does not know is left out");
for (const [over, problem] of [[{ version: 2 }, "version"], [{ products: [["x", "soon"]] }, "damaged"], [{ sets: [] }, "damaged"], [{ groups: [["bundle", [99], "abc", "", "", 0, 1, [1]]] }, "damaged"],
  [{ groups: [["bundle", [0], "zzz", "", "", 0, 1, [1]]] }, "damaged"], [{ groups: [["bundle", [0], "abc", "", "", 0, 1, [0]]] }, "damaged"], [{ groups: ["x"] }, "damaged"]]) {
  assert.throws(() => read(over), (error) => error.problem === problem, JSON.stringify(over));
}
assert.throws(() => readSold(bytesOf("<html>")), /not JSON/);
const about = (...ids) => soldAbout(sold, ids);
assert.deepEqual(about(1)[1].nonfoil.products, [{ name: "Invented Bundle", day: "2030-02-01", pick: 24 }]);
assert.deepEqual([about(1)[1].nonfoil.peers.ids.length, about(1)[1].foil.peers.ids, about(31)[31]], [6, [], { nonfoil: null, foil: null }], "one card alone is no group");
assert.deepEqual([about(11)[11].nonfoil.peers.scope, about(11)[11].nonfoil.peers.ids.length, about(21)[21].nonfoil.peers.scope], ["kind", 7, "boosters"]);
assert.deepEqual(soldAbout(null, [1]), {});

const prices = { 1: 33, 2: 7, 3: 6, 4: 5, 5: 4, 6: 40, 11: 80, 12: 7, 13: 6, 14: 5, 15: 90, 16: 3, 17: 500, 18: 9, 21: 50, 22: 1, 23: 1, 24: 0.5, 25: 1, 26: 2, 27: 200, 31: 30 };
const metacard = (id) => ({ 18: 1017, 27: 1021 }[id] || 1000 + id);
const guide = compactPriceGuide({
  savedAt: 1, priceGuide: { createdAt: "2030-04-01T02:00:00+0100", priceGuides: Object.entries(prices).map(([id, trend]) => ({ idProduct: Number(id), trend, "trend-foil": id === "1" ? 35 : 0 })) },
  productList: { createdAt: "2030-04-01T02:00:00+0100", products: Object.keys(prices).map((id) => ({ idProduct: Number(id), name: `Card ${metacard(Number(id))}`, idExpansion: 990000, idMetacard: metacard(Number(id)) })) }
});
const card = (over) => ({ rank: 5000, reserved: false, banned: false, sets: [{ day: "2028-01-01" }], ...over });
const siblings = { 1017: [17, 18], 1021: [21, 27] };
const why = (id, over = {}, ranks, more = {}) => whyPrice({
  guide, metacardId: String(metacard(id)), productId: String(id), finish: "nonfoil", price: prices[id], card: card(over), played: null,
  sold: soldAbout(sold, siblings[metacard(id)] || [id]), ranks, year: 2030, ...more
});
const allOf = (ids, rank) => Object.fromEntries(ids.map((id) => [1000 + id, rank]));

// What the card does: also while the ranks are asked for, never on a card that is cheap in any printing.
const does = (id, role) => why(id, { does: role }, null).does;
assert.deepEqual([does(1, "tutorAny").value, does(1, "tutorAny").text], ["Finds any card in your deck", "Cards that do this cost about 2.8 times as much as similar cards."]);
assert.match(does(1, "tutorAny").note, /average.*part of the same demand, not an extra reason/);
assert.equal(why(1, { does: "tutorAny" }).does.value, "Finds any card in your deck");
assert.deepEqual([does(1, ""), does(1, undefined), does(1, "unknown"), does(5, "tutorAny"), does(16, "tutorAny")], [null, null, null, null, null]);

// A bundle: the ranks are asked for first.
assert.deepEqual([why(1).answer, why(1).ask], ["", [1001, 1002, 1003, 1004, 1005, 1006].map(String)]);
const bundle = why(1, {}, allOf([1, 2, 3, 4, 5, 6], 9000));
assert.equal(bundle.answer, "Only sold in two special products, never in boosters. We found no other clear reason.", "the foil has no group, so nothing is said about all of them");
assert.equal(bundle.sold.value, "Two special products");
assert.equal(bundle.sold.text, "The non-foil is only in “Invented Bundle”, February 2030. Each one holds only 1 of 24 such cards. The foil is only in “Invented Box”, February 2030. Never in boosters.");
assert.equal(bundle.compare.title, "6 cards from the same bundle that were never in boosters");
assert.match(bundle.compare.text, /only part of the reason\. This one is in more Commander decks than any of them/);
assert.deepEqual(bundle.compare.rows, [{ name: "This card", value: "€33.00", width: 100 }, { name: "Typical", value: "€6.50", width: 20 }]);
const alone = why(2, {}, allOf([1, 2, 3, 4, 5, 6], 9000));
assert.equal(alone.answer, "Only sold in one bundle, and more Commander decks play it than any other card from there.");
// Secret Lairs: compared with each other. Card 17 also came as a promo, card 14 has no rank.
const lair = why(11, {}, { ...allOf([11, 12, 13, 16], 4000), 1015: 9000, 1014: 0 });
assert.deepEqual(why(11).ask, [1011, 1012, 1013, 1014, 1015, 1016].map(String));
assert.equal(lair.compare.title, "5 cards that were only sold in Secret Lairs");
assert.equal(lair.compare.rows[1].value, "€7.00");
assert.match(lair.answer, /^Only sold in one Secret Lair\. Most such cards are cheaper, and Commander play explains only part of it\.$/);
assert.match(lair.compare.text, /^3 of them are in more Commander decks, and all 3 cost less\. .*or fewer copies were sold\.$/);
assert.match(lair.sold.text, /^“Hero 1”, March 2030\. Never in boosters\.$/);
assert.equal(why(11, {}, null).compare.text, "What sets this one apart, our facts don’t show.", "Scryfall did not answer");
assert.deepEqual(why(11, { rank: null }).ask, [], "nothing to compare without a rank of its own");
// Boosters.
assert.deepEqual([why(21, { rank: 100 }).answer, why(21, { rank: 100 }).ask], ["One of the most played Commander cards.", []]);
assert.match(why(21, { rank: 100 }).compare.text, /points to demand/);
assert.match(why(21, { rank: 9000 }).compare.text, /our facts don’t show/);
assert.equal(why(27).answer, "You pay for this version. The same card starts at €50.00.");
assert.equal(why(21, { rank: 9000 }).answer, "Our facts don’t explain this price.");
assert.equal(why(21, { rank: 100, banned: true }).answer, "It is banned in Commander, and our facts don’t explain this price.");
assert.equal(why(21, { reserved: true }).answer, "It can never be printed again. Not many decks play it.");
assert.equal(why(21, { sets: [{ day: "2005-01-01" }], rank: 900 }).answer, "Many players want it, and it was last printed in 2005.");
assert.equal(why(21, {}, undefined, { played: { formats: [{ name: "Legacy", share: 9.6 }] } }).answer, "A tournament card: 10 of 100 Legacy decks play it.");
const cheap = why(22, { rank: 100 });
assert.deepEqual([cheap.answer, cheap.compare], ["It is cheap, although it is one of the most played Commander cards.", null]);
assert.deepEqual([why(31).sold.value, why(31, { rank: null }).answer], ["Not known", "Our facts don’t explain this price."]);
assert.deepEqual([why(1, {}, undefined, { sold: null }), why(1, {}, undefined, { price: 0 })], [null, null]);

// The ranks: one question, kept for a week, null when it fails.
{
  const saved = new Map(), asked = [];
  let now = 1e12, answer = () => ({ ok: true, json: async () => ({ data: [{ name: "Card A", edhrec_rank: 12 }, { name: "Card B // Back", edhrec_rank: 7 }, { name: "Joke" }], not_found: [] }) });
  const make = () => createGroupRanks({ storage: { get: async (key) => structuredClone(saved.get(key)) ?? null, set: async (key, value) => saved.set(key, structuredClone(value)) }, now: () => now, fetchImpl: async (url, options) => { asked.push([url, options]); return answer(); } });
  const names = { 1: "Card A (V.2)", 2: "Card B", 3: "Joke", 4: "Unknown" };
  assert.deepEqual(await make()(names), { 1: 12, 2: 7, 3: 0, 4: 0 });
  assert.deepEqual([asked[0][0], JSON.parse(asked[0][1].body).identifiers[0], asked[0][1].credentials], ["https://api.scryfall.com/cards/collection", { name: "Card A" }, "omit"]);
  await make()(names);
  assert.equal(asked.length, 1, "kept, also after a restart");
  now += 8 * 86400000; answer = () => ({ ok: false, status: 503 });
  assert.equal(await make()(names), null);
  assert.equal(await make()(Object.fromEntries(Array.from({ length: 76 }, (_, i) => [i, `Card ${i}`]))), null, "never more than one question");
  assert.equal(asked.length, 2);
  assert.ok(saved.has(GROUP_RANKS_KEY));
}
// Loaded beside the prices; a broken file costs neither the prices nor what was stored.
{
  const site = (content, sum = null) => {
    const made = publish([dayOf("2030-04-01", { 1: [100, 0, 90, 0] })]), bytes = bytesOf(content);
    made.files.set("sold.json", bytes);
    made.files.set("index.json", bytesOf({ ...made.index, sold: { file: "sold.json", bytes: bytes.length, sha256: sum || sha256(bytes) } }));
    return made.files;
  };
  const db = memoryDatabase(), net = server(site(file())), update = () => runPriceUpdate({ database: db, fetchImpl: net, now: () => Date.parse("2030-04-01T12:00:00Z"), force: true, locks: null });
  assert.equal(await readSoldAbout(db, [1]), null);
  await update();
  assert.equal((await readSoldAbout(db, [1]))[1].nonfoil.kind, "bundle");
  net.files = site("<html>");
  assert.equal((await update()).problem, "");
  assert.equal((await readSoldAbout(db, [1]))[1].nonfoil.kind, "bundle");
  assert.equal((await readHistory(db, [1])).days.length, 1);
}
console.log("✓ why it costs this much: file, groups, wording, ranks");
