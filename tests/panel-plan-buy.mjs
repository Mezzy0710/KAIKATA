// The "before you buy" notes of the Plan screen: their wording, what was not checked, and the DOM.
import assert from "node:assert/strict";
import { buyBlock, buyModel, buyNote, createBuyCheck } from "../src/panel-plan-buy.mjs?v=20270101b1";
import { el } from "../src/panel-view.mjs?v=20270101a1";
import { fakeDocument } from "./helpers/fake-dom.mjs";
import { suite } from "./helpers/december.mjs";

const { test, finish } = suite("panel-plan-buy");
fakeDocument();

const version = (usualPrice, saving, more = {}) => ({ idProduct: 101, setName: "Set B", foil: false, usualPrice, saving, ...more });
const card = (cheaper = {}, upcoming = {}, more = {}) => ({
  demandIndex: 0, cardName: "Alpha", wanted: 1, offers: new Set(["0:0"]),
  cheaper: { state: "none", reason: null, versions: [], ...cheaper }, upcoming: { state: "none", reason: null, printings: [], ...upcoming }, ...more
});
const loaded = { prices: { loaded: true, stale: false, date: "2026-12-25T02:42:01+0100" }, news: { loaded: true, stale: false, savedAt: Date.parse("2026-12-25T09:00:00Z") } };
const model = (cards, more = {}, work) => buyModel({ cards, ...loaded, ...more }, work);
const printing = (more = {}) => ({ setName: "Nauctis Commander", releasedAt: "2027-02-05", allowed: true, ...more });

await test("a cheaper version: one line, never the word save, always with what the price means", () => {
  const [note] = model([card({ state: "found", versions: [version(3, 3)] })]).notes;
  assert.equal(note.line, "Another version usually costs €3.00 less.");
  assert.deepEqual(note.why, ["Before shipping. Usual price for all conditions and languages."]);
  assert.deepEqual(note.offers, ["0:0"]);
  assert.equal(note.versions[0].less, "€3.00 less");
  assert.equal(model([card({ state: "found", versions: [version(3, 6)] }, {}, { wanted: 2 })]).notes[0].line, "Another version usually costs €6.00 less for 2 copies.");
});

await test("a list that asks for this version: the price of the others, and that they are not accepted", () => {
  const [note] = model([card({ state: "outside-list", reason: "one-version-on-list", versions: [version(1.76, 12.69)] })]).notes;
  assert.equal(note.line, "Other versions usually cost from €1.76.");
  assert.match(note.why[0], /does not accept/);
});

await test("a new version and a card that is not out yet, without advice to wait", () => {
  const coming = model([card({}, { state: "coming", printings: [printing({ allowed: false })] })]).notes[0];
  assert.equal(coming.line, "New version on 5 February 2027 (Nauctis Commander), not on your list.");
  const soon = model([card({}, { state: "not-released", printings: [printing()] })]).notes[0];
  assert.equal(soon.line, "This card comes out on 5 February 2027.");
  assert.deepEqual(soon.why, [], "no fact where none was measured");
  assert.deepEqual(model([card({}, { state: "not-released", printings: [printing()], releaseDay: "A fact." })]).notes[0].why, ["A fact."]);
  assert.doesNotMatch(JSON.stringify([coming, soon]), /\bwait\b/i);
});

await test("not checked never reads as nothing cheaper: one line for the plan", () => {
  const skipped = (reason) => card({ state: "not-checked", reason });
  const out = model([skipped("list-unclear"), skipped("version-unknown"), skipped("finish-unknown"), skipped("one-version-in-cart"), skipped("chosen-by-hand"), skipped("one-version-on-list")]);
  assert.deepEqual(out.lines, ["3 cards could not be checked."]);
  assert.deepEqual(model([skipped("no-list"), skipped("no-list")]).lines, ["Choose your wants list, so I know which versions you accept."]);
  assert.equal(out.dates, "Prices from 25 Dec, new versions checked 25 Dec.");
  assert.equal(out.action, null);
});

await test("one button for what is missing or old", () => {
  const none = { loaded: false, stale: false, date: null }, old = { ...loaded.news, stale: true };
  const both = model([], { prices: none, news: { loaded: false, stale: false, savedAt: null } });
  assert.equal(both.action.label, "Check prices and new versions");
  assert.equal(both.lines.length, 2);
  assert.equal(both.dates, "");
  assert.equal(model([], { prices: none }).action.label, "Load today's prices");
  const stale = model([], { news: old });
  assert.equal(stale.action.label, "Check for new versions");
  assert.match(stale.dates, /checked 25 Dec \(old\)\.$/);
  assert.deepEqual([stale.needPrices, stale.needNews], [false, true]);
  assert.equal(model([], { news: old }, { loading: true }).action.disabled, true);
});

await test("the block counts cards, a note names its versions, and a press asks for one", () => {
  const out = model([card({ state: "found", versions: [version(3, 3)] }, { state: "coming", printings: [printing()] })]);
  const calls = [], run = (action, detail) => calls.push([action, detail]);
  const block = el("div", "", ...buyBlock(out, run));
  assert.match(block.text, /usual prices of all printings.*Alpha/);
  const note = buyNote(out.notes[0], run, "row");
  assert.match(note.text, /Set B€3\.00€3\.00 lessCardmarket/);
  note.querySelectorAll("button").find((node) => node.text === "Set B").fire("click");
  assert.deepEqual(calls, [["open-version", { idProduct: 101, foil: false, cardName: "Alpha" }]]);
});

await test("the button stores the prices in the guide's own place and the announced cards in chrome.storage", async () => {
  const files = {
    priceGuide: { createdAt: "2026-12-21T02:46:53+0100", priceGuides: [{ idProduct: 9040, low: 90, trend: 106.25 }] },
    productList: { createdAt: "2026-12-21T10:41:52+0100", products: [{ idProduct: 9040, name: "Ancient Tomb", idExpansion: 19, idMetacard: 172 }] }
  };
  const stored = {}, asked = [];
  const storage = { get: async key => (key in stored ? { [key]: stored[key] } : {}), set: async values => { Object.assign(stored, values); } };
  const guides = { guide: null, async update(change) { this.guide = change(this.guide); return true; } };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    asked.push(String(url));
    const body = /scryfall/.test(url) ? { object: "list", has_more: false, data: [] } : /priceGuide/.test(url) ? files.priceGuide : files.productList;
    return { ok: true, status: 200, json: async () => body };
  };
  try {
    const check = createBuyCheck({ host: { storage }, redraw: () => {}, guide: () => null, guides });
    await check.ready;
    assert.deepEqual(asked, [], "nothing is asked before the press");
    await check.load({ needPrices: true, needNews: true });
  } finally { globalThis.fetch = realFetch; }
  assert.equal(guides.guide.rows.length, 1, "the prices reach the guide store");
  assert.deepEqual(Object.keys(stored), ["kaikataUpcomingPrintingsV1"], "the small storage only gets the announced cards");
});

finish("notes are worded and drawn");
