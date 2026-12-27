// The one search of the Plan screen (src/panel-plan-search.mjs): its words before, during and after, the order of
// its parts, 100 pages for the whole press, and every way it can end. Also the amber box (src/panel-box.mjs).
import assert from "node:assert/strict";
import { fakeDocument } from "./helpers/fake-dom.mjs";
import { suite } from "./helpers/december.mjs";
import { needBox, openedLines, restoreOpened, setOpened } from "../src/panel-box.mjs?v=20261230a1";
import { createPlanSearch, drawSearch, PAGE_BUDGET, searchModel, searchTrouble } from "../src/panel-plan-search.mjs?v=20261230a1";

const { Node } = fakeDocument();
const { test, finish } = suite("panel-plan-search");
const NOW = Date.parse("2026-12-26T12:00:00Z");
const part = (total, read, more = {}) => ({ total, read, names: Array.from({ length: read }, (_, index) => `S${index + 1}`), stays: [], failed: [], ...more });
const stock = (more = {}) => ({
  phase: "done", running: false, ending: false, total: 10, compared: 10, remaining: 0, own: part(10, 10), extra: part(0, 0), current: "", cancelling: false, adopted: false, blocked: "", pageOk: true,
  oldest: "1 h ago", until: NOW + 3600000, more: null, trouble: null, stopped: false, hints: [], actions: [], editable: true, plan: { minWaitSeconds: 40, maxPages: 40 }, ...more
});
const cards = (more = {}) => ({ running: false, open: [], results: [], offers: 0, trouble: null, ...more });
const open = (...names) => names.map((name) => ({ key: name, name, productId: "1", set: "Set" }));
const top = (count) => ({ state: "ready", open: count, plan: { minWaitSeconds: 60, maxPages: 90 }, here: false, reading: false, href: "https://www.cardmarket.com/en/Magic/Wants/1" });
const model = (check, more = {}) => searchModel({ check, now: NOW, order: { copies: 30, missing: 0, choices: 0, cards: 30 }, ...more });
const drawn = (view, run = () => {}) => { const root = new Node("div"); drawSearch(root, view, run); return root; };

await test("before the press: what happens, how long, and that it buys nothing", () => {
  const view = model(stock({ phase: "before", compared: 0, remaining: 10, own: part(10, 0), more: top(3) }), { wizard: true });
  assert.deepEqual([view.mode, view.start], ["before", { label: "Find a cheaper way", action: "search", disabled: false, note: "" }]);
  const { text } = drawn(view);
  assert.match(text, /Can this order get cheaper\?Takes about 1 to \d min.*works out the cheapest way to buy them.*It only reads pages and buys nothing\..*Your Wizard’s 10 sellers.*Your most expensive cards.*3 sellers with many of your cards/);
  assert.doesNotMatch(text, /will save|undefined|null/, "no promise");
  assert.deepEqual(model(stock({ phase: "before", blocked: "Read your wants list in Cart first" })).start.note, "Read your wants list in Cart first");
  assert.deepEqual(model(stock({ phase: "before", pageOk: false })).start, { label: "Find a cheaper way", action: "search", disabled: true, note: "Open any Cardmarket tab first" });
});

await test("afterwards the line says the result, and what is still open has one button", () => {
  let view = model(stock());
  assert.deepEqual([view.title, view.sub, view.next], ["10 sellers compared", "Cheapest way found to buy your 30 cards", null]);
  view = model(stock({ compared: 4, remaining: 6, own: part(10, 4) }));
  assert.deepEqual([view.title, view.sub, view.next.label], ["Only 4 of 10 sellers compared", "There may be a cheaper way to buy", "Continue comparing"]);
  assert.equal(model(stock({ more: top(3) })).next.label, "Compare 3 more sellers");
  assert.equal(model(stock(), { cards: cards({ open: open("Opt") }) }).next.label, "Look for 1 more card");
  assert.equal(model(stock({ phase: "skipped" })).next.label, "Find a cheaper way");
  assert.equal(model(stock({ remaining: 3, editable: false })).next, null);
  assert.equal(model(stock(), { order: { copies: 30, missing: 2 } }).sub, "2 copies not found");
  // A seller whose page says more than it shows is named, without a button that changes nothing.
  view = model(stock({ own: part(10, 10, { stays: [{ name: "S1", detail: "The page lists 4 offers, KAIKATA could read 3." }] }) }));
  assert.equal(view.next, null);
  assert.match(drawn(view).text, /S1: The page lists 4 offers/);
});

await test("a problem is said once, a stop or the page limit is none", () => {
  const trouble = { title: "Cardmarket refused a page", text: "Open the page.", link: "https://www.cardmarket.com/en/Magic/x" };
  const need = (check, own = cards()) => searchTrouble({ check, cards: own, model: model(check, { cards: own }) });
  assert.equal(need(stock({ trouble })).title, "Cardmarket refused a page");
  assert.equal(need(stock(), cards({ trouble })).title, "Cardmarket refused a page");
  assert.equal(need(stock({ stopped: true, remaining: 3, own: part(10, 7) })) || null, null);
});

// ── the order of the work ─────────────────────────────────────────────────────────────────
function controller({ own = 10, dear = 3, most = 2, pages = {}, ended = {}, phase = "before" } = {}) {
  const log = [], data = { own, dear, most, phase, parsed: {}, waits: [] };
  const step = (name, key) => async (budget) => {
    log.push([name, budget]);
    data.onPart?.(name);
    if (!ended[name]) data[key] = 0;
    data.phase = "done";
    return { pages: pages[name] ?? 5, ended: ended[name] || null };
  };
  const run = { own: step("own", "own"), cards: step("cards", "dear"), most: step("most", "most") };
  const search = createPlanSearch({
    stock: { model: () => ({ running: false, remaining: data.own, phase: data.phase, more: { state: data.most ? "ready" : "missing", open: data.most } }), check: ({ more, pageBudget }) => run[more ? "most" : "own"](pageBudget), cancel: async () => log.push(["cancel"]) },
    cards: { model: () => ({ running: false, open: Array(data.dear) }), check: ({ pageBudget }) => run.cards(pageBudget), cancel: async () => {} },
    read: () => ({ parsed: data.parsed, result: "before" }), settled: async () => { log.push(["plan"]); }, redraw() {}, finished: (how, detail) => log.push(["finished", how, detail.used]),
    wait: async (ms) => { data.waits.push(ms); }, random: () => 0.5
  });
  return { search, log, data };
}
const parts = (log) => log.filter(([name]) => name !== "plan");

await test("one press: the order's sellers, the dear cards, the sellers with most cards, one budget of 100 pages", async () => {
  const { search, log, data } = controller({ pages: { own: 30, cards: 20, most: 8 } });
  await search.start();
  assert.deepEqual(log, [["own", 100], ["plan"], ["cards", 70], ["plan"], ["most", 50], ["plan"], ["finished", "done", 58]]);
  assert.deepEqual(data.waits, [3000, 3000], "2 to 4 seconds between two parts, as between two pages");
  assert.equal(search.run, null);
  assert.equal(PAGE_BUDGET, 100);
});

await test("what is done is not read again, and nothing runs twice at once", async () => {
  const { search, log, data } = controller({ own: 0, dear: 0, phase: "done" });
  const first = search.start();
  await search.start();
  await first;
  assert.deepEqual(parts(log), [["most", 100], ["finished", "done", 5]]);
  assert.deepEqual(data.waits, [], "no pause before the first request");
});

await test("the limit, a refusal, a stop and another cart end the whole search", async () => {
  const full = controller({ pages: { own: 100 } });
  await full.search.start();
  assert.deepEqual(parts(full.log), [["own", 100], ["finished", "limit", 100]]);
  const refused = controller({ ended: { own: { reason: "HTTP 403" } }, pages: { own: 1 } });
  await refused.search.start();
  assert.deepEqual(parts(refused.log), [["own", 100], ["finished", "trouble", 1]], "nothing is asked after a refusal");
  const cut = controller({ ended: { cards: { cancelled: true } } });
  await cut.search.start();
  assert.deepEqual(parts(cut.log), [["own", 100], ["cards", 95], ["finished", "stopped", 10]]);
  const pressed = controller();
  pressed.data.onPart = () => { void pressed.search.stop(); };
  await pressed.search.start();
  assert.deepEqual(parts(pressed.log), [["own", 100], ["cancel"], ["finished", "stopped", 5]], "Stop also counts between two parts");
  const other = controller();
  other.data.onPart = () => { other.data.parsed = {}; };
  await other.search.start();
  assert.deepEqual(parts(other.log), [["own", 100]], "another cart was read meanwhile: nothing more, and no message about the old one");
});

await test("during the search: one bar over all parts, the part that runs now, Stop", () => {
  const calls = [], check = stock({ phase: "before", running: true, current: "<img src=x>", compared: 4, remaining: 6, own: part(10, 4) });
  const view = model(check, { run: { active: true, part: "own", stopping: false, most: 2, cards: 0 } });
  const root = drawn(view, (action) => calls.push(action));
  assert.match(root.text, /Looking for a cheaper way to buy.*Stop.*Looking for your cards at <img src=x>.*4 of 10/);
  assert.equal(root.querySelectorAll("img").length, 0, "text stays text");
  root.querySelectorAll("button").find((node) => node.text === "Stop").fire("click");
  assert.deepEqual(calls, ["stop-search"]);
  assert.deepEqual(model(check, { run: { active: true, part: "own", stopping: true } }).stop, { label: "Stopping…", disabled: true });
  assert.equal(model(stock({ running: true, current: "S5", own: part(10, 4), adopted: true })).mode, "running", "a run that this panel only follows");
});

await test("the amber box: every title visible, the first problem open, its buttons work", () => {
  const calls = [], box = needBox([{ key: "a", title: "First", text: "Why", actions: [{ label: "Do it", action: "do", detail: { id: 1 } }] }, { key: "b", title: "Second", list: [{ title: "One", text: "row", actions: [] }] }], (...call) => calls.push(call));
  assert.deepEqual(box.querySelectorAll("details").map((node) => node.open), [true, false]);
  assert.match(box.text, /First.*Why.*Do it.*Second.*One.*row/);
  box.querySelector("button").fire("click");
  assert.deepEqual(calls, [["do", { id: 1 }]]);
  assert.equal(needBox([]), null);
});

await test("opened lines are remembered", () => {
  let saves = 0;
  restoreOpened(["plan-search", 7], () => { saves += 1; });
  assert.deepEqual(openedLines(), ["plan-search"]);
  setOpened("plan-rest", true); setOpened("plan-rest", true); setOpened("plan-search", false);
  assert.deepEqual([openedLines(), saves], [["plan-rest"], 2]);
});

finish("words, one button, order, budget, ends, amber box");
