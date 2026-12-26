// The seller check of the Plan screen (src/panel-step-stock.mjs): one count for every seller whose stock is
// used, every seller state and the run itself, driven by the extension's own sync code on
// fake pages. Its words on the screen: panel-plan-search.mjs. What the stock does to the plan: panel-plan-add-check.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { __testing } from '../src/app.mjs';
import { offerContext, runPlanOptimization, setPlanCartOnly } from '../src/candidates-flow.mjs?v=20261230a1';
import { parseExtractedCartPayload } from '../src/importer.mjs?v=20261230a1';
import { createStockStep, reduceStockRun, stockStepModel } from '../src/panel-step-stock.mjs?v=20261230a1';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const LIST = '90000001', NOW = Date.parse('2026-12-23T12:00:00Z');
const CARDMARKET = { type: 'cart', url: 'https://www.cardmarket.com/en/Magic/ShoppingCart' };
const names = Array.from({ length: 13 }, (_, index) => `Shop${String(index + 1).padStart(2, '0')}`);
const wizard = { source: 'wizard-capture', sellers: names.map(sellerName => ({ sellerName, sellerCountry: 'Germany', items: [{ cardName: 'Sol Ring', quantity: 1, price: 1 }] })) };
const offer = (idArticle, cardName, price, extra = {}) => ({ idArticle: String(idArticle), cardName, price, available: 1, condition: 'Near Mint', language: 'English', expansion: 'Test Set', foil: false, wantsListId: LIST, ...extra });
const capture = (sellerName, extra = {}) => ({ sellerName, sellerCountry: 'Germany', wantsListId: LIST, capturedAt: new Date(NOW - 3600000).toISOString(), complete: true, hits: 1, offers: [offer(1, 'Sol Ring', 2)], ...extra });
const model = extra => stockStepModel({ parsed: wizard, wantsListId: LIST, captures: [], activePage: CARDMARKET, now: NOW, ...extra });
const states = view => view.sellers.map(row => row.status);
const old = minutes => new Date(NOW - minutes * 60000).toISOString();

// ── before the check ───────────────────────────────────────────────────────────────────────
let view = model();
assert.deepEqual([view.checked, view.total, view.remaining, view.own.read, view.blocked, view.pageOk], [0, 13, 13, 0, '', true]);
assert.deepEqual(view.sellers.map(row => row.name), names, 'one row per seller, in the order of the result');
assert.ok(states(view).every(status => status === 'waiting'));
assert.deepEqual([view.targets.length, view.trouble, view.stopped], [13, null, false]);
assert.equal(view.plan.pageBudget, 100);
view = model({ captures: [capture('shop03')] });
assert.deepEqual([view.sellers[2].status, view.sellers[2].age], ['checked', 'Read 1 h ago'], 'stock from an earlier check shows its age');
assert.deepEqual([view.remaining, view.oldest], [12, '1 h ago']);
view = model({ captures: names.map(name => capture(name)) });
assert.deepEqual([view.remaining, view.compared, view.until], [0, 13, NOW + 23 * 3600000], 'what was read counts for 24 hours');
for (const [extra, blocked, pageOk] of [[{ wantsListId: '' }, 'Read your wants list in Cart first', true], [{ activePage: { url: 'https://example.com' } }, '', false], [{ activePage: { url: '' } }, '', false]]) {
  view = model(extra);
  assert.deepEqual([view.blocked, view.pageOk], [blocked, pageOk]);
}
// Stock the plan could use is not lost when no check can start.
assert.deepEqual(model({ wantsListId: '', planNames: new Set(['shop01']), captures: [capture('Shop01')] }).actions.map(action => action.action), ['finish-sync']);

// ── one count: every seller whose stock is used (known error 1: "8 of 9" here, "5 of 20" in the plan) ──
const outside = ['Extra1', 'Extra2', 'Extra3', 'Extra4', 'Extra5'].map((name, index) => capture(name, { capturedAt: old(60 * (index + 1)) }));
const planNames = captures => new Set(captures.map(one => one.sellerName.toLowerCase()));
{
  const captures = [...names.slice(0, 12).map(name => capture(name, { capturedAt: old(1) })), ...outside];
  view = model({ phase: 'done', captures, planNames: planNames(captures) });
  assert.deepEqual([view.checked, view.total], [17, 18]);
  assert.deepEqual([view.own.read, view.own.total, view.extra.read, view.extra.total], [12, 13, 5, 5], 'the order is counted apart');
  assert.equal(view.remaining, 1);
  assert.equal(view.oldest, '5 h ago');
  assert.deepEqual(view.sellers.slice(13).map(row => [row.name, row.outside, row.age]), outside.map((one, index) => [one.sellerName, true, `Read ${index + 1} h ago`]));
  // Without outside stock in the plan it is not counted.
  view = model({ phase: 'done', captures, planNames: planNames(captures.slice(0, 12)) });
  assert.deepEqual([view.total, view.hints], [13, ['Offers of 5 sellers were read for another wants list and are not used.']]);
  const all = [...captures, capture('Shop13')];
  view = model({ phase: 'done', captures: all, planNames: planNames(all) });
  assert.deepEqual([view.own.read, view.remaining], [13, 0]);
  const partly = [...all.slice(0, -2), capture('Extra5', { complete: false, hits: 40, stoppedReason: 'Only one page was read.' }), all.at(-1)];
  view = model({ phase: 'done', captures: partly, planNames: planNames(partly) });
  assert.deepEqual([view.own.read, view.extra.read, view.extra.total, view.remaining, view.sellers.at(-1).status, view.sellers.at(-1).detail], [13, 4, 5, 0, 'partial', 'Only one page was read.']);
}
for (const [what, extra] of [['old', { capturedAt: old(25 * 60) }], ['another wants list', { wantsListId: '5' }], ['incomplete', { complete: false, hits: 40 }]]) {
  assert.equal(model({ captures: [capture('Shop01', extra)] }).checked, 0, `${what}: not read`);
}
assert.equal(model({ captures: [capture('Shop01', { capturedAt: old(25 * 60) })] }).sellers[0].detail, 'Last read more than 24 hours ago.');
assert.deepEqual(model({ excludedNote: '2 captures older than 24 h not used.' }).hints, ['2 captures older than 24 h not used.']);
assert.equal(model({ captures: [capture('Shop01', { wantsListId: '5' })] }).sellers[0].detail, 'Read for another wants list.');
const reason = 'The page lists 5 offers, KAIKATA could read 4.';
view = model({ captures: [capture('Shop01', { complete: false, hits: 5, stoppedReason: reason })] });
assert.deepEqual([view.sellers[0].status, view.sellers[0].detail], ['partial', reason]);
view = model({ parsed: { ...wizard, sellers: [...wizard.sellers, { sellerName: 'Wizard seller 14', items: [] }] } });
assert.deepEqual([view.total, view.remaining, view.sellers[13].status], [14, 13, 'skipped']);
assert.match(view.sellers[13].detail, /name/);
view = model({ phase: 'skipped', captures: [capture('Shop01')] });
assert.equal(view.phase, 'skipped');
assert.deepEqual(model({ phase: 'done', editable: false }).actions, [], 'a finished step has no actions');
assert.deepEqual(model({ activePage: { type: 'seller-offers', url: 'https://www.cardmarket.com/en/Magic/Users/Shop01/Offers/Singles?idWantslist=9' } }).actions.map(action => action.action), ['capture-full', 'capture-page']);

// ── a run with the extension's own code ─────────────────────────────────────────────────────
const sandbox = { URL };
for (const file of ['cartforge-wants-parser.js', 'cartforge-stock-capture.js', 'cartforge-stock-sync.js']) vm.runInNewContext(read(`../extension/${file}`), sandbox);
const pageHtml = (page, pages, ids, hits) => `<html><body><h1>Seller's Articles on My Wants List</h1><span>${hits} Hits</span><span>Page ${page} of ${pages}</span>${ids.map(id => `<div class="article-row" id="stockRow${id}"><div class="col-sellerProductInfo"><a href="/en/Magic/Products/Singles/Test/Card-${id}">Card ${id}</a></div><div class="col-offer"><span class="color-primary">1,00 €</span><span class="item-count">1</span></div></div>`).join('')}</body></html>`;
function site({ pagesFor = () => 1, status = () => 200, store = {} } = {}) {
  const requests = [];
  return {
    requests, store,
    storage: { get: async key => ({ [key]: store[key] }), set: async value => { Object.assign(store, JSON.parse(JSON.stringify(value))); } },
    fetchPage: async url => {
      const seller = decodeURIComponent(new URL(url).pathname.split('/')[4]), page = Number(new URL(url).searchParams.get('site') || 1);
      requests.push(seller);
      const pages = pagesFor(seller), base = (names.indexOf(seller) + 1) * 1000 + page * 10;
      return { status: status(seller, page), url, text: async () => pageHtml(page, pages, [base + 1, base + 2], pages * 2) };
    }
  };
}
const capturesOf = store => Object.values(store.cartforgeCandidatesV1 || {});
async function check(fake, { stopAfter = Infinity, onStep = () => {}, targets } = {}) {
  const list = targets || model({ captures: capturesOf(fake.store) }).targets;
  let current = reduceStockRun(null, { type: 'start', runId: 'r', tabId: 1, wantsListId: LIST, targets: list, startedAt: NOW }), completed = 0, stop = false;
  const result = await sandbox.CartforgeStockSync.run({
    parser: sandbox.CartforgeWantsParser, capture: sandbox.CartforgeStockCapture, targets: list, maxPages: 100, now: NOW,
    fetchPage: fake.fetchPage, sleep: async () => {}, storage: fake.storage, isCancelled: () => stop,
    onProgress: progress => {
      current = reduceStockRun(current, { type: 'progress', progress });
      if (progress.phase === 'seller-complete' && ++completed >= stopAfter) stop = true;
      onStep(progress, model({ run: current, captures: capturesOf(fake.store) }));
    }
  });
  return { result, run: reduceStockRun(current, { type: 'finish', result }) };
}

{
  // The step keeps updating row by row; nothing about it depends on how many sellers are done.
  const seen = [], fake = site({ pagesFor: seller => seller === 'Shop02' ? 3 : 1 });
  const { run } = await check(fake, { onStep: (progress, now) => seen.push({ phase: progress.phase, now }) });
  const first = seen.find(step => step.phase === 'seller-complete').now;
  assert.deepEqual([first.compared, first.sellers[0].status, first.running], [1, 'checked', true]);
  assert.equal(seen[0].now.sellers[0].detail, 'Reading page 1', 'the first seller is shown before its first page arrives');
  const pages = seen.map(step => step.now.sellers[1].detail).filter(text => /^Reading/.test(text));
  assert.deepEqual([...new Set(pages)], ['Reading page 1', 'Reading page 2 of 3', 'Reading page 3 of 3']);
  assert.ok(seen.every(step => step.now.sellers.filter(row => row.status === 'reading').length <= 1));
  const second = seen.find(step => step.now.sellers[1].status === 'reading').now;
  assert.equal(second.current, 'Shop02');
  view = model({ phase: 'done', run, captures: capturesOf(fake.store) });
  assert.deepEqual([view.own.read, view.own.total, view.running, view.trouble], [13, 13, false, null]);
}
{
  // Cancel after five: five results stay, eight are not checked, and only those are read next.
  const fake = site(), { run, result } = await check(fake, { stopAfter: 5 });
  assert.equal(result.cancelled, true);
  view = model({ phase: 'done', run, captures: capturesOf(fake.store) });
  assert.equal(view.own.read, 5);
  assert.deepEqual(states(view), [...Array(5).fill('checked'), ...Array(8).fill('skipped')]);
  assert.equal(view.sellers[5].detail, 'Not read: you stopped the check.');
  assert.equal(view.remaining, 8);
  assert.deepEqual([view.stopped, view.trouble], [true, null], 'a stop is no problem');
  assert.deepEqual(view.targets.map(target => target.sellerName), names.slice(5));
  fake.requests.length = 0;
  await check(fake);
  assert.deepEqual([...new Set(fake.requests)], names.slice(5), 'fresh captures are not read again');
  // After a reload there is no run in memory, only the captures.
  view = model({ phase: 'done', captures: capturesOf(site({ store: fake.store }).store).slice(0, 5) });
  assert.deepEqual([view.own.read, view.remaining], [5, 8]);
}
{
  // Cardmarket slows us down on the second page of the third seller.
  const fake = site({ pagesFor: seller => seller === 'Shop03' ? 2 : 1, status: (seller, page) => seller === 'Shop03' && page === 2 ? 429 : 200 });
  const { run } = await check(fake);
  view = model({ phase: 'done', run, captures: capturesOf(fake.store) });
  assert.deepEqual(states(view).slice(0, 4), ['checked', 'checked', 'partial', 'skipped']);
  assert.match(view.sellers[2].detail, /slow down/);
  assert.equal(view.sellers[3].detail, 'Not read: the check stopped before this seller.');
  assert.deepEqual([view.own.read, view.remaining], [2, 11]);
  assert.match(`${view.trouble.title}. ${view.trouble.text}`, /slow down.*What was read so far counts\./);
  const blocked = site({ status: () => 429 }), refused = await check(blocked);
  view = model({ phase: 'done', run: refused.run, captures: [] });
  assert.deepEqual(states(view).slice(0, 2), ['failed', 'skipped']);
  assert.match(view.sellers[0].detail, /HTTP 429/);
}
{
  // The run could not start: nothing is marked as skipped and the check can be tried again.
  let run = reduceStockRun(null, { type: 'start', runId: 'r', tabId: 1, wantsListId: LIST, targets: model().targets, startedAt: NOW });
  run = reduceStockRun(run, { type: 'finish', result: { ok: false, error: 'Reload the tab.' } });
  view = model({ run });
  assert.deepEqual([view.remaining, view.trouble, states(view)[0]], [13, { title: 'The search did not start', text: 'Reload the tab.' }, 'waiting']);
  assert.equal(reduceStockRun(run, { type: 'progress', progress: { phase: 'page', sellerName: 'Shop01' } }), run, 'late progress cannot revive a finished run');
}

const state = __testing.state;
state.shippingData = JSON.parse(read('../shipping_data.json'));
state.variantPreferences = {};
const cart = parseExtractedCartPayload(read('fixtures/real-cart-2026-12.txt'), state.shippingData).parsed;
{
  // "Skip, take it as it is" means it: saved stock stays out of the plan until the user prepares one with it.
  state.parsed = cart; state.activeDemandGroups = null;
  state.desiredQuantityByCard = Object.fromEntries(__testing.buildOfferGroups(cart.sellers).map(group => [group.cardName, group.requiredQuantity]));
  state.candidateSellers = [capture('Seller02', { offers: [offer(900, 'Hardened Scales', 15)] })];
  const adds = () => runPlanOptimization().selectedOffers.filter(item => item.source === 'candidate').length;
  assert.deepEqual([setPlanCartOnly(true), offerContext().stats, adds()], [true, null, 0]);
  assert.deepEqual([setPlanCartOnly(true), setPlanCartOnly(false), offerContext().stats.received, adds()], [false, true, 1, 1]);
  state.candidateSellers = [];
}

// ── the controller: the plan follows the end of a run by itself ─────────────────────────────
function controller({ lock = null, runResult, phase = 'before', ...more } = {}) {
  const sent = [], flow = [], data = { parsed: wizard, captures: [], phase, page: { tabId: 7, ...CARDMARKET }, loaded: 0 };
  let progressListener, lockListener;
  const host = {
    storage: { get: async () => ({ kaikataPageCapturesV1: { selectedListId: LIST } }) },
    getActivePage: async () => data.page,
    getSellerStockSyncLock: async () => host.lock, lock,
    onSellerStockSyncLockChanged: listener => { lockListener = listener; },
    runSellerStockSync: async request => { sent.push(request); return runResult ? runResult(request) : new Promise(resolve => { host.finish = resolve; }); },
    cancelSellerStockSync: async request => { sent.push({ cancel: request }); return { ok: true }; }
  };
  const step = createStockStep({
    ...more, host, read: () => ({ parsed: data.parsed, phase: data.phase, captures: data.captures, activePage: CARDMARKET, now: NOW }),
    dispatchFlow: action => { flow.push(action.type); data.phase = { 'restart-sync': 'before', 'finish-sync': 'done', 'skip-sync': 'skipped' }[action.type]; },
    redraw() {}, onProgress: listener => { progressListener = listener; }, loadStock: async () => { data.loaded += 1; }
  });
  return { step, sent, flow, data, host, progress: (runId, progress) => progressListener({ type: 'KAIKATA_SELLER_STOCK_SYNC_PROGRESS', runId, progress }), lockChanged: () => lockListener() };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
{
  const { step, sent, flow, data, host, progress } = controller();
  await step.init();
  const started = step.check();
  await settle();
  assert.equal(sent[0].targets.length, 13);
  assert.equal(sent[0].maxPages, 100);
  await step.check();
  assert.equal(sent.length, 1, 'one run at a time');
  assert.deepEqual(flow, ['restart-sync']);
  progress(sent[0].runId, { phase: 'started' });
  progress(sent[0].runId, { phase: 'seller-complete', sellerName: 'Shop01', savedSellerCount: 1 });
  data.captures = [capture('Shop01')];
  progress('another-run', { phase: 'seller-complete', sellerName: 'Shop05', savedSellerCount: 2 });
  progress(sent[0].runId, { phase: 'waiting', sellerName: 'Shop02', waitingMs: 2000 });
  assert.deepEqual(states(step.model()).slice(0, 5), ['checked', 'reading', 'waiting', 'waiting', 'waiting']);
  assert.deepEqual([flow, data.loaded], [['restart-sync'], 0], 'a finished seller neither moves the flow nor starts a calculation');
  await step.cancel();
  assert.equal(sent[1].cancel.runId, sent[0].runId);
  assert.equal(step.model().cancelling, true);
  host.finish({ ok: true, cancelled: true, stoppedReason: 'Stopped by you.' });
  await started;
  assert.deepEqual([flow, data.loaded], [['restart-sync', 'finish-sync'], 1], 'stopping shows the plan, once its stock is loaded');
  assert.equal(step.model().remaining, 12);
}
{
  // Another cart was read meanwhile: its own check is not done.
  const { step, flow, data, host } = controller();
  await step.init();
  const started = step.check();
  await settle();
  data.parsed = { ...wizard };
  host.finish({ ok: true, stoppedReason: null });
  await started;
  assert.deepEqual(flow, ['restart-sync']);
}
for (const [phase, back] of [['done', 'finish-sync'], ['skipped', 'skip-sync'], ['before', null]]) {
  // The tab did not answer at all: back to where the user was, with the reason.
  const { step, flow } = controller({ phase, runResult: () => ({ ok: false, code: 'no-script' }) });
  await step.init();
  await step.check();
  assert.deepEqual(flow, ['restart-sync', back].filter(Boolean), phase);
  assert.equal(step.model().trouble.title, 'The search did not start');
}
{
  // Everything was read already: straight to the plan, without a request.
  const { step, sent, flow, data } = controller();
  data.captures = names.map(name => capture(name));
  await step.init();
  await step.check();
  assert.deepEqual([sent, flow], [[], ['finish-sync']]);
}
{
  // Reloaded during a run: the panel follows the live run, also when the saved cart loads after it.
  const { step, data, flow, host, progress, lockChanged } = controller({ lock: { runId: 'live', tabId: 3, startedAt: NOW, heartbeatAt: NOW } });
  data.parsed = { sellers: [] };
  await step.init();
  data.parsed = wizard; data.captures = [capture('Shop01'), capture('Shop02')];
  assert.deepEqual([step.model().compared, step.model().running, step.model().adopted], [2, true, true]);
  progress('live', { phase: 'page', sellerName: 'Shop03', page: 1, sellerPages: 2, pagesFetched: 3 });
  assert.equal(step.model().sellers[2].detail, 'Reading page 2 of 2');
  assert.deepEqual(flow, []);
  host.lock = null; lockChanged(); await settle();
  assert.deepEqual(flow, ['finish-sync'], 'the plan follows the end of the run it followed');
  assert.equal(step.model().running, false);
}
{
  // The same with a goodbye, and nothing of this cart read: the check still waits for the user.
  const { step, flow, progress } = controller({ lock: { runId: 'live', tabId: 3 } });
  await step.init();
  progress('live', { phase: 'finished', ok: true, stoppedReason: null });
  await settle();
  assert.deepEqual(flow, []);
}
{
  // The tab answers before it releases its lock: the panel must not follow its own finished run.
  const own = controller({ runResult: request => { own.host.lock = { runId: request.runId, tabId: 7 }; return { ok: true, stoppedReason: null }; } });
  await own.step.init();
  await own.step.check();
  assert.deepEqual([own.step.model().running, own.flow.at(-1)], [false, 'finish-sync']);
  const { step, host } = controller({ runResult: () => { host.lock = { runId: 'x', tabId: 1 }; return { ok: true, stoppedReason: null }; } });
  await step.init();
  await step.check();
  assert.equal(step.model().running, true, 'another tab started its own check');
}
{
  const { step, sent, data } = controller();
  await step.init();
  data.page = { tabId: 1, url: 'https://example.com' };
  await step.check();
  assert.equal(sent.length, 0);
  assert.match(step.model().trouble.text, /Open any Cardmarket tab/);
}

// ── more sellers: the table of the wants list ───────────────────────────────────────────────
const rich = Array.from({ length: 20 }, (_, index) => ({ sellerName: `Rich${index + 1}`, country: 'Germany', copies: 29 }));
const table = { state: 'loaded', found: 25, sellers: rich };
{
  view = model({ topSellers: table });
  assert.deepEqual([view.more.state, view.more.open], ['ready', 20]);
  assert.deepEqual(view.more.plan.targets.map(target => target.sellerName), [...names, ...rich.map(seller => seller.sellerName)], 'the order comes first');
  assert.equal(view.targets.length, 13, 'the usual check stays as it is');
  const all = names.map(name => capture(name));
  view = model({ phase: 'done', captures: all, topSellers: table });
  assert.deepEqual([view.more.open, view.more.plan.targets.length], [20, 20]);
  assert.equal(model({ phase: 'done', captures: all, topSellers: { ...table, sellers: [] } }).more.state, 'read');
  // Not there yet, or too old: which button to press, then where to read it.
  view = model({ topSellers: { state: 'missing', found: 0, sellers: [] } });
  assert.deepEqual([view.more.state, view.more.here, view.more.href], ['missing', false, `https://www.cardmarket.com/en/Magic/Wants/${LIST}`]);
  const page = id => ({ type: 'wants-list', url: `https://www.cardmarket.com/en/Magic/Wants/${id}` });
  view = model({ topSellers: { state: 'old', found: 0, sellers: [] }, activePage: page(LIST) });
  assert.deepEqual([view.more.state, view.more.here], ['old', true]);
  assert.equal(model({ activePage: page(`${LIST}1`) }).more.here, false, 'another list');
  for (const hidden of [{ editable: false }, { wantsListId: '' }]) assert.equal(model({ topSellers: table, ...hidden }).more, null);
}
{
  // 13 sellers of the order and 20 more, 5 pages each: 100 pages, every seller read, the rest named and read next.
  const fake = site({ pagesFor: () => 5 }), start = model({ topSellers: table }), seen = [];
  names.push(...rich.map(seller => seller.sellerName)); // article numbers of the fake site
  const { result, run } = await check(fake, { targets: start.more.plan.targets, onStep: (_progress, now) => seen.push(now) });
  names.length = 13;
  assert.deepEqual([result.pagesFetched, result.completedSellers, new Set(fake.requests).size], [100, 33, 33]);
  assert.deepEqual([seen[0].total, seen[0].compared, seen[0].running], [33, 0, true]);
  const saved = capturesOf(fake.store), whole = saved.filter(one => one.complete).length;
  view = model({ phase: 'done', run, captures: saved, planNames: planNames(saved), topSellers: table });
  assert.equal(view.checked, whole);
  assert.deepEqual([view.own.total, view.extra.total, view.own.read + view.extra.read], [13, 20, whole]);
  assert.deepEqual([view.own.stays, view.extra.stays], [[], []], 'pages that are left are read by the next press, not named as unreadable');
  assert.deepEqual([view.trouble, run.ended.limit], [null, true], 'the page limit is no problem');
  assert.equal(view.more.plan.targets.length, 33 - whole, 'the next press reads only those');
}
{
  // Live, 26 Dec 2026: "Check 3 more" read three sellers to their last page, but not every offer they announce, and
  // came back the same without a word. They are named with the reason, and no button reads the same pages again.
  const three = { state: 'loaded', found: 3, sellers: rich.slice(0, 3) }, fake = site(), row = (id, quantity = '1') => pageHtml(1, 1, [id], 1).match(/<div class="article-row".*<\/div>/)[0].replace('item-count">1<', `item-count">${quantity}<`);
  const pages = {
    Rich1: { hits: '4 Hits', rows: [[row(1), row(2)], [row(2), row(3)]] }, // an offer moved to the next page in between
    Rich2: { hits: '2 Hits', rows: [[row(4), row(5, '')]] },
    Rich3: { hits: '2000+ Hits', rows: [[row(6)]] }
  };
  fake.fetchPage = async url => {
    const { hits, rows } = pages[new URL(url).pathname.split('/')[4]], page = Number(new URL(url).searchParams.get('site') || 1);
    return { status: 200, url, text: async () => `<h1>x</h1><span>${hits}</span><span>Page ${page} of ${rows.length}</span>${rows[page - 1].join('')}` };
  };
  const own = names.map(name => capture(name)), before = model({ phase: 'done', captures: own, topSellers: three });
  assert.equal(before.more.open, 3);
  const { run, result } = await check(fake, { targets: before.more.plan.targets }), saved = [...own, ...capturesOf(fake.store)];
  assert.equal(result.stoppedReason, null);
  const shown = { phase: 'done', run, captures: saved, planNames: planNames(saved), topSellers: three };
  view = model(shown);
  assert.deepEqual([view.own.read, view.extra.read, view.compared], [13, 3, 16], 'their offers are used, so they count as compared');
  assert.deepEqual(view.extra.stays.map(({ name, detail }) => `${name}: ${detail}`), [
    'Rich1: The page lists 4 offers, KAIKATA could read 3. 1 offer was on two pages, so others were on none.',
    'Rich2: 1 offer was left out: the price, quantity or article number could not be read (Card 5: quantity).',
    'Rich3: Cardmarket only says that there are more than 2000 offers, so KAIKATA cannot tell whether it saw them all.'
  ]);
  assert.deepEqual([view.more.state, view.more.plan.targets.length], ['read', 0], 'nothing that reads the same pages to no effect');
  assert.equal(saved.at(-1).offers.length, 1, 'what was read stays in use');
  // A seller of the order in the same state has no button either; a day later all are read again.
  const mine = capture('Shop01', { complete: false, hits: 5, totalPages: 1, pagesFetched: 1, stoppedReason: 'The page lists 5 offers, KAIKATA could read 1.' });
  view = model({ phase: 'done', captures: [mine, ...own.slice(1)] });
  assert.deepEqual([view.own.read, view.remaining, view.own.stays.length], [13, 0, 1]);
  assert.equal(model({ phase: 'done', captures: [{ ...mine, capturedAt: old(25 * 60) }, ...own.slice(1)] }).remaining, 1);
  // Under a filter the user can do something about it: named, and still offered.
  view = model({ phase: 'done', captures: [{ ...mine, filtered: true }, ...own.slice(1)] });
  assert.deepEqual([view.remaining, view.own.stays.length], [1, 1]);
}
{
  // Stop, login and 429 during the additional sellers keep what was read.
  for (const status of [429, 403]) {
    const fake = site({ status: seller => (seller === 'Rich3' ? status : 200) }), { result, run } = await check(fake, { targets: model({ topSellers: table }).more.plan.targets });
    assert.match(result.stoppedReason, new RegExp(String(status)));
    assert.deepEqual([fake.requests.at(-1), capturesOf(fake.store).length], ['Rich3', 15]);
    view = model({ phase: 'done', run, captures: capturesOf(fake.store), topSellers: table });
    assert.equal(view.more.open, 18);
  }
}
{
  const { step, sent, flow, host } = controller({ topSellers: () => table });
  await step.init();
  const started = step.check({ more: true });
  await settle();
  assert.deepEqual([sent[0].targets.length, sent[0].maxPages, step.model().total, flow], [33, 100, 33, ['restart-sync']]);
  host.finish({ ok: true, stoppedReason: null });
  await started;
  assert.equal(flow.at(-1), 'finish-sync', 'the plan follows by itself');
}
{
  // Reading the table on the wants list page sends nothing and leaves the flow alone.
  let answer = 'The table is not loaded on this page yet.', asked = [];
  const { step, sent, flow } = controller({ topSellers: () => ({ state: 'missing', found: 0, sellers: [] }), readTopSellers: async id => { asked.push(id); return answer; } });
  await step.init();
  await step.run('read-sellers');
  assert.match(step.model().trouble.text, /not loaded/);
  answer = '';
  await step.run('read-sellers');
  assert.deepEqual([step.model().trouble, asked, sent, flow], [null, [LIST, LIST], [], []]);
}
const source = read('../src/panel-step-stock.mjs');
assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML/);
console.log('✓ panel-step-stock: one count, seller states, run control');
