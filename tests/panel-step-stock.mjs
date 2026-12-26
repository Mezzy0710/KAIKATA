// The seller check of the Plan screen (src/panel-step-stock.mjs): one count for every seller whose stock is
// used, every seller state, its status line and the run itself, driven by the extension's own sync code on
// fake pages. What the stock does to the plan is tested in panel-plan-add-check.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { __testing } from '../src/app.mjs';
import { offerContext, runPlanOptimization, setPlanCartOnly } from '../src/candidates-flow.mjs?v=20261228a2';
import { parseExtractedCartPayload } from '../src/importer.mjs?v=20261228a2';
import { createStockStep, drawStockStatus, reduceStockRun, stockStepModel } from '../src/panel-step-stock.mjs?v=20261228a2';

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
assert.deepEqual([view.checked, view.total, view.remaining, view.status], [0, 13, 13, null]);
assert.deepEqual(view.sellers.map(row => row.name), names, 'one row per seller, in the order of the result');
assert.ok(states(view).every(status => status === 'waiting'));
assert.deepEqual(view.start.primary, { label: 'Look for better offers', glyph: 'search', action: 'check-stock', disabled: false, note: 'Reads your 13 sellers’ pages, about 1 to 3 min' });
assert.deepEqual(view.start.skip, { label: 'Skip, take it as it is', action: 'skip-sync', disabled: false });
assert.equal(view.plan.pageBudget, 100);
view = model({ captures: [capture('shop03')] });
assert.deepEqual([view.sellers[2].status, view.sellers[2].age], ['checked', 'Read 1 h ago'], 'stock from an earlier check shows its age');
assert.equal(view.start.primary.note, 'Reads 12 of your 13 sellers’ pages, about 1 to 3 min');
view = model({ captures: names.map(name => capture(name)) });
assert.deepEqual([view.remaining, view.start.primary.disabled, view.start.primary.note], [0, false, 'Uses what was read 1 h ago. Nothing is read again']);
assert.equal(model({ captures: names.map(name => capture(name)), activePage: { url: '' } }).start.primary.disabled, false, 'nothing to read, so no Cardmarket tab is needed');
for (const [extra, note] of [[{ wantsListId: '' }, 'Read your wants list on the Cart screen first'], [{ activePage: { url: 'https://example.com' } }, 'Open any Cardmarket tab first'], [{ activePage: { url: '' } }, 'Open any Cardmarket tab first']]) {
  view = model(extra);
  assert.deepEqual([view.start.primary.disabled, view.start.primary.note, view.start.skip.disabled], [true, note, false], 'the user can always go on without');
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
  assert.deepEqual([view.status.text, view.status.extra], ['12 of 13 sellers of your Wizard result fully read', { kind: 'ok', text: 'All 5 extra sellers read' }], 'the order is counted apart');
  assert.deepEqual(view.status.action, { action: 'check-stock', label: 'Read the last one', disabled: false, title: '' });
  assert.equal(view.status.note, '5 sellers read earlier, the oldest 5 h ago');
  assert.deepEqual(view.sellers.slice(13).map(row => [row.name, row.outside, row.age]), outside.map((one, index) => [one.sellerName, true, `Read ${index + 1} h ago`]));
  // Without outside stock in the plan it is not counted.
  view = model({ phase: 'done', captures, planNames: planNames(captures.slice(0, 12)) });
  assert.deepEqual([view.total, view.hints], [13, ['Stock of 5 sellers was read for another wants list and is not used.']]);
  const all = [...captures, capture('Shop13')];
  view = model({ phase: 'done', captures: all, planNames: planNames(all) });
  assert.deepEqual([view.status.kind, view.status.text, view.status.action], ['ok', 'All 13 sellers of your Wizard result read', null]);
  const partly = [...all.slice(0, -2), capture('Extra5', { complete: false, hits: 40, stoppedReason: 'Only one page was read.' }), all.at(-1)];
  view = model({ phase: 'done', captures: partly, planNames: planNames(partly) });
  assert.deepEqual([view.status.text, view.status.extra.text, view.status.action, view.sellers.at(-1).status, view.sellers.at(-1).detail], ['All 13 sellers of your Wizard result read', '4 of 5 extra sellers fully read', null, 'partial', 'Only one page was read.']);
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
assert.deepEqual([view.status.text, view.status.action.label, view.start], ['Seller pages not used', 'Look for better offers', null]);
assert.equal(model({ phase: 'done', editable: false }).status.action, null, 'a finished step has no actions');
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
  assert.deepEqual([first.status.text, first.sellers[0].status, first.start], ['1 of 13 read', 'checked', null]);
  assert.deepEqual([first.status.action.action, first.status.action.label], ['cancel-stock', 'Stop'], 'a running check offers Stop');
  assert.equal(seen[0].now.sellers[0].detail, 'Reading page 1', 'the first seller is shown before its first page arrives');
  const pages = seen.map(step => step.now.sellers[1].detail).filter(text => /^Reading/.test(text));
  assert.deepEqual([...new Set(pages)], ['Reading page 1', 'Reading page 2 of 3', 'Reading page 3 of 3']);
  assert.ok(seen.every(step => step.now.sellers.filter(row => row.status === 'reading').length <= 1));
  const second = seen.find(step => step.now.sellers[1].status === 'reading').now;
  assert.deepEqual([second.status.name, second.live], ['Shop02', 'Reading Shop02. 1 of 13 read.']);
  view = model({ phase: 'done', run, captures: capturesOf(fake.store) });
  assert.deepEqual([view.status.text, view.status.note, view.live], ['All 13 sellers of your Wizard result read', '', 'Check ended. 13 of 13 sellers fully read.']);
}
{
  // Cancel after five: five results stay, eight are not checked, and only those are read next.
  const fake = site(), { run, result } = await check(fake, { stopAfter: 5 });
  assert.equal(result.cancelled, true);
  view = model({ phase: 'done', run, captures: capturesOf(fake.store) });
  assert.equal(view.status.text, '5 of 13 sellers of your Wizard result fully read');
  assert.deepEqual(states(view), [...Array(5).fill('checked'), ...Array(8).fill('skipped')]);
  assert.equal(view.sellers[5].detail, 'Not read: you stopped the check.');
  assert.deepEqual(view.status.action, { action: 'check-stock', label: 'Read the other 8', disabled: false, title: '' });
  assert.match(view.alerts[0].strong, /You stopped the check/);
  assert.deepEqual(view.targets.map(target => target.sellerName), names.slice(5));
  fake.requests.length = 0;
  await check(fake);
  assert.deepEqual([...new Set(fake.requests)], names.slice(5), 'fresh captures are not read again');
  // After a reload there is no run in memory, only the captures.
  view = model({ phase: 'done', captures: capturesOf(site({ store: fake.store }).store).slice(0, 5) });
  assert.deepEqual([view.status.text, view.status.action.label], ['5 of 13 sellers of your Wizard result fully read', 'Read the other 8']);
}
{
  // Cardmarket slows us down on the second page of the third seller.
  const fake = site({ pagesFor: seller => seller === 'Shop03' ? 2 : 1, status: (seller, page) => seller === 'Shop03' && page === 2 ? 429 : 200 });
  const { run } = await check(fake);
  view = model({ phase: 'done', run, captures: capturesOf(fake.store) });
  assert.deepEqual(states(view).slice(0, 4), ['checked', 'checked', 'partial', 'skipped']);
  assert.match(view.sellers[2].detail, /slow down/);
  assert.equal(view.sellers[3].detail, 'Not read: the check stopped before this seller.');
  assert.deepEqual([view.status.text, view.status.action.label], ['2 of 13 sellers of your Wizard result fully read', 'Read the other 11']);
  assert.ok(view.alerts.some(alert => alert.tone === 'warning' && /slow down/.test(alert.text)));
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
  assert.deepEqual([view.start.primary.action, view.alerts[0].tone, view.alerts[0].text, states(view)[0]], ['check-stock', 'danger', 'Reload the tab.', 'waiting']);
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

// ── DOM: text stays text, one polite live region that stays ─────────────────────────────────
class Node {
  constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), children: [], dataset: {}, attributes: {}, listeners: {}, className: '', value: '', style: {}, scrollTop: 0, clientHeight: 100, offsetHeight: 40 }); }
  append(...nodes) { for (const node of nodes) { if (node?.parent) node.parent.children = node.parent.children.filter(child => child !== node); if (node instanceof Node) node.parent = this; this.children.push(node); } }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  fire(type) { for (const listener of this.listeners[type] || []) listener({ target: this }); }
  all() { return this.children.filter(child => child instanceof Node).flatMap(child => [child, ...child.all()]); }
  matches(selector) { const [, tag, data] = selector.match(/^([a-z]*)(?:\[data-([a-z-]+)\])?$/); return (!tag || this.tagName === tag.toUpperCase()) && (!data || data in this.dataset); }
  querySelectorAll(selector) { return this.all().filter(node => node.matches(selector)); }
  contains(node) { return this === node || this.all().includes(node); }
  focus() { document.activeElement = this; }
  get offsetTop() { return this.parent ? this.parent.children.indexOf(this) * 40 : 0; }
  get text() { return this.children.map(child => child instanceof Node ? child.text : String(child)).join(''); }
  set textContent(value) { this.children = [String(value)]; }
  get textContent() { return this.text; }
}
globalThis.document = { createElement: tag => new Node(tag), createElementNS: (_, tag) => new Node(tag), activeElement: null };
{
  const root = new Node('div'), calls = [], run = action => calls.push(action);
  const shown = extra => drawStockStatus(root, model(extra), run);
  let active = reduceStockRun(null, { type: 'start', runId: 'r', tabId: 1, wantsListId: LIST, targets: model().targets, startedAt: NOW });
  active = reduceStockRun(active, { type: 'progress', progress: { phase: 'waiting', sellerName: '<img src=x>', waitingMs: 2000 } });
  shown({ run: active, captures: [capture('Shop01')] });
  assert.match(root.text, /<img src=x>1 of 13 readStop.*Reading <img src=x>\. 1 of 13 read\./s);
  assert.equal(root.querySelectorAll('img').length, 0);
  const live = root.all().filter(node => node.attributes['aria-live'] === 'polite'), bar = root.all().find(node => node.attributes.role === 'progressbar');
  assert.equal(live.length, 1);
  assert.deepEqual([bar.hidden, bar.attributes['aria-valuenow'], bar.attributes['aria-valuemax']], [false, '1', '13']);
  root.querySelectorAll('button')[0].fire('click');
  shown({ phase: 'done', captures: [capture('Shop01')] });
  assert.equal(root.all().filter(node => node.attributes['aria-live'] === 'polite')[0], live[0], 'the live region is never replaced');
  assert.equal(bar.hidden, true);
  assert.match(root.text, /1 of 13 sellers of your Wizard result fully readRead the other 12/);
  root.querySelectorAll('button')[0].fire('click');
  assert.deepEqual(calls, ['cancel-stock', 'check-stock']);
  shown({ phase: 'done', editable: false });
  assert.equal(root.querySelectorAll('button').length, 0);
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
  const started = step.run('check-stock');
  await settle();
  assert.equal(sent[0].targets.length, 13);
  assert.equal(sent[0].maxPages, 100);
  await step.run('check-stock');
  assert.equal(sent.length, 1, 'one run at a time');
  assert.deepEqual(flow, ['restart-sync']);
  progress(sent[0].runId, { phase: 'started' });
  progress(sent[0].runId, { phase: 'seller-complete', sellerName: 'Shop01', savedSellerCount: 1 });
  data.captures = [capture('Shop01')];
  progress('another-run', { phase: 'seller-complete', sellerName: 'Shop05', savedSellerCount: 2 });
  progress(sent[0].runId, { phase: 'waiting', sellerName: 'Shop02', waitingMs: 2000 });
  assert.deepEqual(states(step.model()).slice(0, 5), ['checked', 'reading', 'waiting', 'waiting', 'waiting']);
  assert.deepEqual([flow, data.loaded], [['restart-sync'], 0], 'a finished seller neither moves the flow nor starts a calculation');
  await step.run('cancel-stock');
  assert.equal(sent[1].cancel.runId, sent[0].runId);
  assert.equal(step.model().status.action.disabled, true);
  host.finish({ ok: true, cancelled: true, stoppedReason: 'Stopped by you.' });
  await started;
  assert.deepEqual([flow, data.loaded], [['restart-sync', 'finish-sync'], 1], 'stopping shows the plan, once its stock is loaded');
  assert.equal(step.model().status.action.label, 'Read the other 12');
}
{
  // Another cart was read meanwhile: its own check is not done.
  const { step, flow, data, host } = controller();
  await step.init();
  const started = step.run('check-stock');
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
  await step.run('check-stock');
  assert.deepEqual(flow, ['restart-sync', back].filter(Boolean), phase);
  assert.equal(step.model().alerts[0].tone, 'danger');
}
{
  // Everything was read already: straight to the plan, without a request.
  const { step, sent, flow, data } = controller();
  data.captures = names.map(name => capture(name));
  await step.init();
  await step.run('check-stock');
  assert.deepEqual([sent, flow], [[], ['finish-sync']]);
}
{
  // Reloaded during a run: the panel follows the live run, also when the saved cart loads after it.
  const { step, data, flow, host, progress, lockChanged } = controller({ lock: { runId: 'live', tabId: 3, startedAt: NOW, heartbeatAt: NOW } });
  data.parsed = { sellers: [] };
  await step.init();
  data.parsed = wizard; data.captures = [capture('Shop01'), capture('Shop02')];
  assert.deepEqual([step.model().status.text, step.model().status.action.action], ['2 of 13 read', 'cancel-stock']);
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
  await own.step.run('check-stock');
  assert.deepEqual([own.step.model().running, own.flow.at(-1)], [false, 'finish-sync']);
  const { step, host } = controller({ runResult: () => { host.lock = { runId: 'x', tabId: 1 }; return { ok: true, stoppedReason: null }; } });
  await step.init();
  await step.run('check-stock');
  assert.equal(step.model().status.action.action, 'cancel-stock', 'another tab started its own check');
}
{
  const { step, sent, data } = controller();
  await step.init();
  data.page = { tabId: 1, url: 'https://example.com' };
  await step.run('check-stock');
  assert.equal(sent.length, 0);
  assert.match(step.model().alerts[0].text, /Open any Cardmarket tab/);
}

// ── more sellers: the table of the wants list ───────────────────────────────────────────────
const rich = Array.from({ length: 20 }, (_, index) => ({ sellerName: `Rich${index + 1}`, country: 'Germany', copies: 29 }));
const table = { state: 'loaded', found: 25, sellers: rich };
{
  view = model({ topSellers: table });
  assert.deepEqual([view.more.action.action, view.more.action.label, view.more.action.disabled], ['check-more', 'Check 20 more too', false]);
  assert.equal(view.more.text, '20 sellers with the most cards of your list and the 13 open ones of your order: up to 100 pages, about 2 to 7 min. Prices are known only after reading.');
  assert.deepEqual(view.more.plan.targets.map(target => target.sellerName), [...names, ...rich.map(seller => seller.sellerName)], 'the order comes first');
  assert.equal(view.targets.length, 13, 'the usual check stays as it is');
  const all = names.map(name => capture(name));
  view = model({ phase: 'done', captures: all, topSellers: table });
  assert.equal(view.more.action.label, 'Check 20 more');
  assert.match(view.more.text, /^20 sellers with the most cards of your list: up to 100 pages/);
  assert.equal(model({ phase: 'done', captures: all, topSellers: table, activePage: {} }).more.action.disabled, true, 'needs a Cardmarket tab');
  assert.match(model({ phase: 'done', captures: all, topSellers: { ...table, sellers: [] } }).more.text, /^Every seller .* was read/);
  // Not there yet, or too old: which button to press, then where to read it.
  view = model({ topSellers: { state: 'missing', found: 0, sellers: [] } });
  assert.deepEqual([view.more.action, view.more.link.href], [null, `https://www.cardmarket.com/en/Magic/Wants/${LIST}`]);
  assert.match(view.more.text, /^On your wants list page, press “Load sellers with most cards”/);
  const page = id => ({ type: 'wants-list', url: `https://www.cardmarket.com/en/Magic/Wants/${id}` });
  view = model({ topSellers: { state: 'old', found: 0, sellers: [] }, activePage: page(LIST) });
  assert.match(view.more.text, /over 24 hours ago/);
  assert.deepEqual([view.more.action.action, view.more.link], ['read-sellers', null]);
  assert.equal(model({ activePage: page(`${LIST}1`) }).more.action, null, 'another list');
  for (const hidden of [{ phase: 'skipped' }, { editable: false }, { wantsListId: '' }, { ending: true }]) assert.equal(model({ topSellers: table, ...hidden }).more, null);
}
{
  // 13 sellers of the order and 20 more, 5 pages each: 100 pages, every seller read, the rest named and read next.
  const fake = site({ pagesFor: () => 5 }), start = model({ topSellers: table }), seen = [];
  names.push(...rich.map(seller => seller.sellerName)); // article numbers of the fake site
  const { result, run } = await check(fake, { targets: start.more.plan.targets, onStep: (_progress, now) => seen.push(now) });
  names.length = 13;
  assert.deepEqual([result.pagesFetched, result.completedSellers, new Set(fake.requests).size], [100, 33, 33]);
  assert.deepEqual([seen[0].total, seen[0].status.text, seen[0].more], [33, '0 of 33 read', null]);
  const saved = capturesOf(fake.store), whole = saved.filter(one => one.complete).length;
  view = model({ phase: 'done', run, captures: saved, planNames: planNames(saved), topSellers: table });
  assert.equal(view.checked, whole);
  assert.match(`${view.status.text}; ${view.status.extra.text}`, /^\d+ of 13 sellers of your Wizard result fully read; \d+ of 20 extra sellers fully read$/);
  assert.deepEqual(view.status.stays, [], 'pages that are left are read by the next press, not named as unreadable');
  assert.match(view.alerts[0].text, new RegExp(`^One check reads at most 100 pages\\. ${33 - whole} sellers are not finished, with 65 more pages\\. The plan uses everything read so far\\.$`));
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
  assert.equal(before.more.action.label, 'Check 3 more');
  const { run, result } = await check(fake, { targets: before.more.plan.targets }), saved = [...own, ...capturesOf(fake.store)];
  assert.equal(result.stoppedReason, null);
  const shown = { phase: 'done', run, captures: saved, planNames: planNames(saved), topSellers: three };
  view = model(shown);
  assert.deepEqual([view.status.kind, view.status.text, view.status.extra], ['ok', 'All 13 sellers of your Wizard result read', { kind: 'warning', text: '0 of 3 extra sellers fully read' }]);
  assert.deepEqual(view.status.stays.map(({ name, detail }) => `${name}: ${detail}`), [
    'Rich1: The page lists 4 offers, KAIKATA could read 3. 1 offer was on two pages, so others were on none.',
    'Rich2: 1 offer was left out: the price, quantity or article number could not be read (Card 5: quantity).',
    'Rich3: Cardmarket only says that there are more than 2000 offers, so KAIKATA cannot tell whether it saw them all.'
  ]);
  assert.deepEqual([view.more.action, view.more.plan.targets.length], [null, 0], 'no button that reads the same pages to no effect');
  assert.equal(saved.at(-1).offers.length, 1, 'what was read stays in use');
  const root = new Node('div');
  drawStockStatus(root, view, () => {});
  assert.match(root.text, /3 sellers could not be read completely\. What was read is used:Rich1 The page lists 4 offers/);
  // A seller of the order in the same state has no button either; a day later all are read again.
  const mine = capture('Shop01', { complete: false, hits: 5, totalPages: 1, pagesFetched: 1, stoppedReason: 'The page lists 5 offers, KAIKATA could read 1.' });
  view = model({ phase: 'done', captures: [mine, ...own.slice(1)] });
  assert.deepEqual([view.status.text, view.status.action, view.status.stays.length], ['12 of 13 sellers of your Wizard result fully read', null, 1]);
  assert.equal(model({ phase: 'done', captures: [{ ...mine, capturedAt: old(25 * 60) }, ...own.slice(1)] }).status.action.label, 'Read the last one');
  // Under a filter the user can do something about it: named, and still offered.
  view = model({ phase: 'done', captures: [{ ...mine, filtered: true }, ...own.slice(1)] });
  assert.deepEqual([view.status.action.label, view.status.stays.length], ['Read the last one', 1]);
}
{
  // Stop, login and 429 during the additional sellers keep what was read.
  for (const status of [429, 403]) {
    const fake = site({ status: seller => (seller === 'Rich3' ? status : 200) }), { result, run } = await check(fake, { targets: model({ topSellers: table }).more.plan.targets });
    assert.match(result.stoppedReason, new RegExp(String(status)));
    assert.deepEqual([fake.requests.at(-1), capturesOf(fake.store).length], ['Rich3', 15]);
    view = model({ phase: 'done', run, captures: capturesOf(fake.store), topSellers: table });
    assert.equal(view.more.action.label, 'Check 18 more');
  }
}
{
  const { step, sent, flow, host } = controller({ topSellers: () => table });
  await step.init();
  const started = step.run('check-more');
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
  assert.match(step.model().alerts[0].text, /not loaded/);
  answer = '';
  await step.run('read-sellers');
  assert.deepEqual([step.model().alerts, asked, sent, flow], [[], [LIST, LIST], [], []]);
}
{
  const root = new Node('div'), calls = [];
  drawStockStatus(root, model({ topSellers: table }), action => calls.push(action));
  assert.match(root.text, /More sellers20 sellers with the most cards.*Check 20 more too/s);
  root.querySelectorAll('button')[0].fire('click');
  assert.deepEqual(calls, ['check-more']);
  drawStockStatus(root, model(), () => {});
  assert.match(root.text, /Open list/);
}
const source = read('../src/panel-step-stock.mjs');
assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML/);
console.log('✓ panel-step-stock: one count, seller states, status line, run control and DOM');
