// "Look for cheaper copies" on the Plan screen (src/panel-step-cards.mjs): its words, the one press that reads
// the pages and then the best new sellers, and every way it can end. The requests: tests/card-pages.mjs.
import assert from "node:assert/strict";
import { fakeDocument } from "./helpers/fake-dom.mjs";
import { state, suite } from "./helpers/december.mjs";
import { cavernPage, order, readPages } from "./helpers/card-pages.mjs";
import { host as appHost } from "../src/host.mjs?v=20261227d1";
import { runPlanOptimization } from "../src/candidates-flow.mjs?v=20261227d1";
import { cardStepModel, createCardStep, drawCardStep } from "../src/panel-step-cards.mjs?v=20261227d1";

const { Node } = fakeDocument();
appHost.surface = "panel";
const { test, finish } = suite("panel-step-cards");
const CARDMARKET = { tabId: 7, url: "https://www.cardmarket.com/en/Magic/ShoppingCart" };
const card = (name, changes = {}) => ({ demandIndex: 0, cardName: name, copies: 1, price: 44.95, usual: null, expected: 44.95, delivery: 4.4, inPlan: 57.66, gain: 8.31, shared: null, target: { key: name, cardName: name }, ...changes });
const reading = (key, changes = {}) => ({ key, cardName: key, capturedAt: new Date().toISOString(), filterApplied: true, shown: 50, more: false, lastPrice: 70, offers: [], ...changes });
const model = (options = {}) => cardStepModel({ cards: [card("Cavern of Souls")], activePage: CARDMARKET, result: { selectedTotal: 60.91, selectedOffers: [] }, ...options });
const ended = (changes = {}) => ({ active: false, failed: [], ended: { cards: [card("Cavern of Souls")], states: { "Cavern of Souls": "read" }, total: 60.91, offers: 48, error: "", reason: "", cancelled: false, ignored: false, ...changes } });

await test("before the press: what, why, how long; never a promised saving", () => {
  const view = model();
  assert.deepEqual([view.title, view.action, view.result], ["Look for cheaper copies", { label: "Check 1 card", disabled: false, title: "" }, null]);
  assert.match(view.text, /^1 card could cost less from another seller\. Reads its page, then the stock of the best new sellers: about .* min\.$/);
  assert.deepEqual(view.rows, [{ key: "Cavern of Souls", name: "Cavern of Souls", cost: "€57.66", note: "Card €44.95, parcel €12.71" }]);
  assert.equal(model({ cards: [card("A", { usual: 40 })] }).rows[0].note, "Card €44.95, usually €40.00, parcel €12.71");
  assert.equal(model({ cards: [card("A", { price: 0.8, inPlan: 0.8, shared: { cards: 3, parcel: 12.71 } })] }).rows[0].note, "€0.80, in a parcel that costs €12.71 for 3 cards");
  assert.deepEqual(model({ activePage: { url: "https://example.com" } }).action, { label: "Check 1 card", disabled: true, title: "Open any Cardmarket tab first" });
  assert.equal(model({ cards: [] }), null);
  assert.equal(model({ readings: [reading("Cavern of Souls")] }), null, "read in the last 24 hours: not offered again");
  const many = model({ cards: Array.from({ length: 120 }, (_, index) => card(`Card ${index}`)) });
  assert.equal(many.targets.length, 80);
});

await test("afterwards every card says what its page showed, and no more than that", () => {
  const text = (page, options = {}) => model({ readings: page ? [page] : [], run: ended(options) }).result.rows[0].text;
  const name = "Cavern of Souls", found = reading(name, { offers: [{ idArticle: "9" }] });
  assert.equal(text(reading(name)), "Nothing cheaper in 50 offers");
  assert.equal(text(reading(name, { more: true, lastPrice: 54 })), "Nothing cheaper in 50 offers", "54 € and the cheapest delivery is dearer than the plan");
  assert.equal(text(reading(name, { more: true, lastPrice: 50 })), "Read 50 offers, a cheaper one may follow");
  assert.match(text(reading(name, { filterApplied: false })), /did not use the filter/);
  assert.equal(text(null, { states: { [name]: "not-found" } }), "Its page was not found");
  assert.equal(text(null, { states: {} }), "Not read");
  const better = { selectedTotal: 49.62, selectedOffers: [{ source: "candidate", articleId: "9", cardName: name, unitPrice: 42, sellerName: "Elbe" }] };
  const view = model({ cards: [], readings: [found], run: ended(), result: better });
  assert.deepEqual([view.result.text, view.result.side, view.result.rows[0].text, view.action], ["€11.29 saved with what was found, shipping estimated", "48 offers read", "Now €42.00 from Elbe", null]);
  assert.equal(view.result.tone, "good");
  assert.equal(model({ cards: [], readings: [found], run: ended(), result: { ...better, unshownCopies: [{}] } }).result.tone, "", "never green while the plan holds copies that may be sold");
  assert.equal(model({ readings: [reading(name)], run: ended() }).result.text, "No cheaper plan with what was found");
  assert.equal(model({ run: ended(), settling: true }).result.text, "Working out the plan with these offers…");
  const alerts = (options) => model({ run: ended(options) }).alerts.map(({ tone, strong, text: words }) => `${tone} ${strong} ${words}`);
  assert.match(alerts({ reason: "Cardmarket asked to slow down (HTTP 429) at X." })[0], /^warning Reading stopped early\..*429.*every card page read so far/);
  assert.match(alerts({ cancelled: true, reason: "Stopped by you." })[0], /^info You stopped\./);
  assert.match(alerts({ ignored: [{ cardName: "Hardened Scales", page: "version" }] })[0], /^warning Cardmarket did not use the filter on the page of this one printing: Hardened Scales\./);
  assert.match(alerts({ ignored: [{ cardName: "Hardened Scales", page: "version", silent: true }] })[0], /^warning The page of this one printing did not say which filter it used: Hardened Scales\./);
});

await test("the screen: text stays text, one button, a progress bar while it runs", () => {
  const root = new Node("div"), calls = [], draw = (view) => drawCardStep(root, view, (action) => calls.push(action));
  draw(model({ cards: [card("<img src=x>")] }));
  assert.match(root.text, /<img src=x>/);
  assert.equal(root.querySelectorAll("img").length, 0);
  root.all().find((node) => node.tagName === "BUTTON" && node.text === "Check 1 card").fire("click");
  draw(model({ run: { active: true, current: "Sol Ring", done: 1, cardCount: 4 } }));
  assert.match(root.text, /Sol Ringcard 2 of 4Stop/);
  assert.equal(root.all().find((node) => node.attributes.role === "progressbar").attributes["aria-valuenow"], "25");
  root.all().find((node) => node.tagName === "BUTTON").fire("click");
  assert.deepEqual(calls, ["check-cards", "cancel-cards"]);
  draw(null);
  assert.equal(root.hidden, true);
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
  const stock = { model: () => ({ running: data.stockRun, sellers: data.sellers }), checkFound: async (request) => { sent.push({ stock: request }); } };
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
  assert.equal(step.model().action.label, "Check 1 card");
  const before = data.result.selectedTotal;
  await step.run("check-cards");
  assert.deepEqual([sent.length, sent[0].targets.length, sent[0].maxPages], [2, 1, 80]);
  assert.deepEqual([sent[1].stock.pageBudget, sent[1].stock.sellers.length], [99, 3], "what is left of 100 pages, three sellers for one card");
  assert.ok(sent[1].stock.sellers.some(({ sellerName }) => sellerName === "Seller08"));
  assert.equal(state.cardPages.length, 1);
  assert.equal(state.optimizationStale, true, "the plan is worked out again");
  data.result = runPlanOptimization();
  assert.ok(data.result.selectedTotal < before - 10);
  const view = step.model();
  assert.deepEqual([view.action, view.alerts, view.result.rows[0].text], [null, [], "Now €42.00 from Seller08"]);
  assert.match(view.result.text, /^€11\.\d\d saved with what was found, shipping estimated$/);
  // A confirmed plan is not touched.
  data.fixed = true;
  assert.equal(step.model(), null);
});

await test("a stop, a refusal or a page without the filter: what was read counts, no seller is read after trouble", async () => {
  order();
  const slow = controller({ answer: () => ({ status: 429 }) });
  await slow.step.init();
  await slow.step.run("check-cards");
  assert.deepEqual([slow.sent.length, state.cardPages.length], [1, 0]);
  assert.match(slow.step.model().alerts[0].text, /slow down/);
  assert.equal(slow.step.model().result, null, "no page was read, so there is nothing to say about cheaper plans");
  assert.equal(slow.step.model().action.label, "Check 1 card", "it can be tried again");

  const gone = controller({ run: async () => ({ ok: false, code: "no-script" }) });
  await gone.step.init();
  await gone.step.run("check-cards");
  assert.equal(gone.step.model().alerts[0].tone, "danger");

  const missing = controller({ answer: () => ({ status: 404 }) });
  await missing.step.init();
  await missing.step.run("check-cards");
  assert.deepEqual([missing.step.model().result.rows[0].text, missing.step.model().action], ["Its page was not found", null], "a missing page is not asked for again");

  // The saved page says Germany and France, KAIKATA asked for more: noticed.
  const ignored = controller();
  await ignored.step.init();
  await ignored.step.run("check-cards");
  assert.match(ignored.step.model().alerts[0].strong, /did not use the filter on the page: \w/);
});

await test("Stop, another cart in between, and a run that an earlier panel started", async () => {
  order();
  let finishRun;
  const slow = controller({ run: () => new Promise((resolve) => { finishRun = resolve; }) });
  await slow.step.init();
  const started = slow.step.run("check-cards");
  await new Promise((resolve) => setTimeout(resolve, 5));
  await slow.step.run("check-cards");
  assert.equal(slow.sent.length, 1, "one run at a time");
  slow.progress({ runId: slow.sent[0].runId, progress: { phase: "page", cardName: "Cavern of Souls", cardIndex: 1, cardCount: 1 } });
  assert.deepEqual(slow.step.model().status.stop, { label: "Stop", disabled: false });
  await slow.step.run("cancel-cards");
  assert.deepEqual([slow.sent[1].cancel.runId, slow.step.model().status.stop.disabled], [slow.sent[0].runId, true]);
  finishRun({ ok: false, cancelled: true, stoppedReason: "Stopped by you.", cards: [], read: 0, pagesFetched: 1, offersSaved: 0 });
  await started;
  assert.match(slow.step.model().alerts[0].strong, /You stopped/);

  const changed = controller({ run: () => new Promise((resolve) => { finishRun = resolve; }) });
  await changed.step.init();
  const other = changed.step.run("check-cards");
  await new Promise((resolve) => setTimeout(resolve, 5));
  order();
  changed.data.result = runPlanOptimization();
  finishRun({ ok: true, cards: [], read: 1, pagesFetched: 1, offersSaved: 3, stoppedReason: null });
  await other;
  assert.equal(changed.step.model().result, null, "the end of a check for another cart says nothing about this one");

  const reopened = controller();
  await reopened.step.init();
  reopened.progress({ runId: "live", tabId: 3, progress: { phase: "page", cardName: "Cavern of Souls", cardIndex: 2, cardCount: 5 } });
  assert.deepEqual(reopened.step.model().status, { name: "Cavern of Souls", text: "card 2 of 5", percent: 20, stop: { label: "Stop", disabled: false } });
  reopened.stored.kaikataCardPagesV1 = { a: reading("a") };
  reopened.progress({ runId: "live", tabId: 3, progress: { phase: "finished" } });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([reopened.step.model()?.status ?? null, state.cardPages.length], [null, 1]);
});

await test("sellers whose stock is known are not read again", async () => {
  order();
  const { step, sent, data } = controller({ answer: obedient });
  data.sellers = [{ name: "Seller08" }, { name: "SELLER11" }];
  await step.init();
  await step.run("check-cards");
  assert.ok(sent[1].stock.sellers.length && !sent[1].stock.sellers.some(({ sellerName }) => ["Seller08", "Seller11"].includes(sellerName)));
});

finish("words, outcomes, screen, one press, stops, other cart, reopened panel");
