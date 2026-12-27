// The cards part of the search on the Plan screen (src/panel-step-cards.mjs): what its pages led to, the run that reads
// the pages and then the best new sellers, and every way it can end. The requests: tests/card-pages.mjs.
import assert from "node:assert/strict";
import { fakeDocument } from "./helpers/fake-dom.mjs";
import { state, suite } from "./helpers/december.mjs";
import { cavernPage, order, readPages } from "./helpers/card-pages.mjs";
import { host as appHost } from "../src/host.mjs?v=20261230a1";
import { runPlanOptimization } from "../src/candidates-flow.mjs?v=20261230a1";
import { cardStepModel, createCardStep } from "../src/panel-step-cards.mjs?v=20261230a1";

fakeDocument();
appHost.surface = "panel";
const { test, finish } = suite("panel-step-cards");
const CARDMARKET = { tabId: 7, url: "https://www.cardmarket.com/en/Magic/ShoppingCart" };
const card = (name, changes = {}) => ({ demandIndex: 0, cardName: name, copies: 1, price: 44.95, usual: null, expected: 44.95, delivery: 4.4, inPlan: 57.66, gain: 8.31, shared: null, target: { key: name, cardName: name }, ...changes });
const reading = (key, changes = {}) => ({ key, cardName: key, capturedAt: new Date().toISOString(), filterApplied: true, shown: 50, more: false, lastPrice: 70, offers: [], ...changes });
const model = (options = {}) => cardStepModel({ cards: [card("Cavern of Souls")], activePage: CARDMARKET, result: { selectedTotal: 60.91, selectedOffers: [] }, ...options });
const ended = (changes = {}) => ({ active: false, failed: Object.keys(changes.states || {}).filter((key) => changes.states[key] !== "read"), ended: { cards: [card("Cavern of Souls")], states: { "Cavern of Souls": "read" }, total: 60.91, offers: 48, error: "", reason: "", cancelled: false, ignored: [], ...changes } });

await test("which cards are still open", () => {
  assert.deepEqual([model().open.map((one) => one.name), model().results, model().trouble], [["Cavern of Souls"], [], null]);
  assert.equal(model({ cards: [] }).open.length, 0);
  assert.equal(model({ readings: [reading("Cavern of Souls")] }).open.length, 0, "read in the last 24 hours: not offered again");
  assert.equal(model({ cards: Array.from({ length: 120 }, (_, index) => card(`Card ${index}`)) }).targets.length, 80);
});

await test("afterwards every card says what its page showed, and no more than that", () => {
  const shown = (page, options = {}) => { const { text, why } = model({ readings: page ? [page] : [], run: ended(options) }).results[0]; return [text, why].filter(Boolean).join(": "); };
  const name = "Cavern of Souls", found = reading(name, { offers: [{ idArticle: "9" }] });
  assert.equal(shown(reading(name)), "nothing cheaper");
  assert.equal(shown(reading(name, { more: true, lastPrice: 54 })), "nothing cheaper", "54 € and the cheapest delivery is dearer than the plan");
  assert.equal(shown(reading(name, { more: true, lastPrice: 50 })), "not fully checked: Only the first 50 offers could be read. A cheaper one may follow.");
  assert.match(shown(reading(name, { filterApplied: false })), /^not fully checked: Cardmarket ignored the filter/);
  assert.match(shown(reading(name, { filterApplied: false }), { ignored: [{ key: name, silent: true }] }), /did not say which filter it used/);
  assert.equal(shown(null, { states: { [name]: "not-found" } }), "page not found");
  assert.deepEqual([model({ run: ended({ states: {} }) }).results, model({ run: ended({ states: {} }) }).open.length], [[], 1], "still open, so nothing is said about it");
  const better = { selectedTotal: 49.62, selectedOffers: [{ source: "candidate", articleId: "9", cardName: name, unitPrice: 42, sellerName: "Elbe" }] };
  const view = model({ cards: [], readings: [found], run: ended(), result: better });
  assert.deepEqual([view.results[0].text, view.results[0].tone, view.offers], ["now €42.00, in your plan", "good", 50]);
  assert.equal(model({ cards: [], readings: [found], result: better }).results[0].tone, "good", "also after a reload");
  const trouble = (options) => model({ run: ended(options) }).trouble;
  assert.match(trouble({ reason: "Cardmarket asked to slow down (HTTP 429) at X." }).text, /429.*What was read so far counts/);
  assert.deepEqual([trouble({ cancelled: true, reason: "Stopped by you." }), model({ run: ended({ cancelled: true }) }).stopped], [null, true], "a stop is no problem");
});



// The panel side of a run, with the extension's own reader behind the host.
function controller({ answer = () => ({ html: cavernPage }), run, stored = {}, fixed = false } = {}) {
  const data = { result: runPlanOptimization(), page: CARDMARKET, fixed, sellers: [], stockRun: false, cancelled: false }, sent = [];
  let listener;
  const host = {
    storage: { get: async (key) => ({ [key]: stored[key] }) }, getActivePage: async () => data.page,
    cancelSellerStockSync: async (request) => { sent.push({ cancel: request }); data.cancelled = true; return { ok: true }; },
    runCardPages: async (request) => {
      sent.push(request);
      if (run) return run(request);
      return (await readPages(request.targets, answer, { stored, isCancelled: () => data.cancelled, onProgress: (progress) => listener({ type: "KAIKATA_CARD_PAGES_PROGRESS", runId: request.runId, tabId: 7, progress }) })).result;
    }
  };
  const stock = { model: () => ({ running: data.stockRun, sellers: data.sellers }), check: async (request) => { sent.push({ stock: request }); return { pages: 3, ended: null }; } };
  const step = createCardStep({ host, stock, redraw: () => data.onDraw?.(step.model()), onProgress: (callback) => { listener = callback; }, wait: async () => {}, random: () => 0.5,
    read: () => ({ phase: "done", guide: null, activePage: data.page, result: data.result, busy: false, fixed: data.fixed }) });
  return { step, sent, data, stored, progress: (message) => listener({ type: "KAIKATA_CARD_PAGES_PROGRESS", ...message }) };
}
// The page as if Cardmarket had used exactly the countries that were asked for.
const obedient = (url) => ({ html: cavernPage.replace(/(name="filterSettings"[^>]*value=")[^"]*(")/, (_all, before, after) =>
  `${before}${JSON.stringify({ idCountries: new URL(url).searchParams.get("sellerCountry").split(",").map(Number), idLanguage: [1], condition: ["MT", "NM", "EX"] }).replaceAll('"', "&quot;")}${after}`) });

await test("one press: card page, then the best new sellers' stock, then the cheaper plan", async () => {
  order();
  const { step, sent, data } = controller({ answer: obedient });
  await step.init();
  assert.equal(sent.length, 0, "nothing is read without the press");
  assert.equal(step.model().open.length, 1);
  const before = data.result.selectedTotal;
  assert.deepEqual(await step.check({ pageBudget: 100 }), { pages: 4, ended: null });
  assert.deepEqual([sent.length, sent[0].targets.length, sent[0].maxPages], [2, 1, 80]);
  assert.deepEqual([sent[1].stock.pageBudget, sent[1].stock.found.length], [99, 3], "what is left of 100 pages, three sellers for one card");
  assert.ok(sent[1].stock.found.some(({ sellerName }) => sellerName === "Seller08"));
  assert.equal(state.cardPages.length, 1);
  assert.equal(state.optimizationStale, true, "the plan is worked out again");
  data.result = runPlanOptimization();
  assert.ok(data.result.selectedTotal < before - 10);
  const view = step.model();
  assert.deepEqual([view.open, view.trouble, view.results[0].text], [[], null, "now €42.00, in your plan"]);
  // A confirmed plan is not touched.
  data.fixed = true;
  assert.equal(step.model(), null);
});

await test("a stop, a refusal or a page without the filter: what was read counts, no seller is read after trouble", async () => {
  order();
  const slow = controller({ answer: () => ({ status: 429 }) });
  await slow.step.init();
  await slow.step.check({ pageBudget: 100 });
  assert.deepEqual([slow.sent.length, state.cardPages.length], [1, 0]);
  assert.match(slow.step.model().trouble.text, /slow down/);
  assert.deepEqual(slow.step.model().results, []);
  assert.equal(slow.step.model().open.length, 1, "it can be tried again");

  const gone = controller({ run: async () => ({ ok: false, code: "no-script" }) });
  await gone.step.init();
  await gone.step.check({ pageBudget: 100 });
  assert.equal(gone.step.model().trouble.title, "The search did not start");

  const missing = controller({ answer: () => ({ status: 404 }) });
  await missing.step.init();
  await missing.step.check({ pageBudget: 100 });
  assert.deepEqual([missing.step.model().results[0].text, missing.step.model().open], ["page not found", []], "a missing page is not asked for again");

  // The saved page says Germany and France, KAIKATA asked for more: noticed.
  const ignored = controller();
  await ignored.step.init();
  await ignored.step.check({ pageBudget: 100 });
  assert.match(ignored.step.model().results[0].why, /ignored the filter/);
});

await test("Stop, another cart in between, and a run that an earlier panel started", async () => {
  order();
  let finishRun;
  const slow = controller({ run: () => new Promise((resolve) => { finishRun = resolve; }) });
  await slow.step.init();
  const started = slow.step.check({ pageBudget: 100 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await slow.step.check({ pageBudget: 100 });
  assert.equal(slow.sent.length, 1, "one run at a time");
  slow.progress({ runId: slow.sent[0].runId, progress: { phase: "page", cardName: "Cavern of Souls", cardIndex: 1, cardCount: 1 } });
  assert.deepEqual([slow.step.model().running, slow.step.model().cancelling], [true, false]);
  await slow.step.cancel();
  assert.deepEqual([slow.sent[1].cancel.runId, slow.step.model().cancelling], [slow.sent[0].runId, true]);
  finishRun({ ok: false, cancelled: true, stoppedReason: "Stopped by you.", cards: [], read: 0, pagesFetched: 1, offersSaved: 0 });
  await started;
  assert.equal(slow.step.model().stopped, true);

  const changed = controller({ run: () => new Promise((resolve) => { finishRun = resolve; }) });
  await changed.step.init();
  const other = changed.step.check({ pageBudget: 100 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  order();
  changed.data.result = runPlanOptimization();
  finishRun({ ok: true, cards: [], read: 1, pagesFetched: 1, offersSaved: 3, stoppedReason: null });
  await other;
  assert.deepEqual([changed.step.model().results, changed.step.model().stopped], [[], false], "the end of a check for another cart says nothing about this one");

  const reopened = controller();
  await reopened.step.init();
  reopened.progress({ runId: "live", tabId: 3, progress: { phase: "page", cardName: "Cavern of Souls", cardIndex: 2, cardCount: 5 } });
  assert.deepEqual([reopened.step.model().current, reopened.step.model().done, reopened.step.model().total, reopened.step.model().adopted], ["Cavern of Souls", 1, 5, true]);
  reopened.stored.kaikataCardPagesV1 = { a: reading("a") };
  reopened.progress({ runId: "live", tabId: 3, progress: { phase: "finished" } });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([reopened.step.model()?.running ?? false, state.cardPages.length], [false, 1]);
});

await test("sellers whose stock is known are not read again", async () => {
  order();
  const { step, sent, data } = controller({ answer: obedient });
  data.sellers = [{ name: "Seller08" }, { name: "SELLER11" }];
  await step.init();
  await step.check({ pageBudget: 100 });
  assert.ok(sent[1].stock.found.length && !sent[1].stock.found.some(({ sellerName }) => ["Seller08", "Seller11"].includes(sellerName)));
});

finish("words, outcomes, screen, one press, stops, other cart, reopened panel");
