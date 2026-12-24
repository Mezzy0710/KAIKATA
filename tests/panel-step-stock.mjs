// Stock step of the side panel (src/panel-step-stock.mjs): coverage, every row state, offer labels,
// the remaining sellers and the run itself, driven by the extension's own sync code on fake pages.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { __testing } from '../src/app.mjs';
import { mergeCandidateOffers } from '../src/candidates.mjs?v=20261224j';
import { offerContext, runPlanOptimization, setPlanCartOnly } from '../src/candidates-flow.mjs?v=20261224j';
import { parseExtractedCartPayload } from '../src/importer.mjs?v=20261224j';
import { wizardCaptureToCartPayload } from '../src/offer-demand-adapter.mjs?v=20261224j';
import { createStockComparer, createStockStep, drawStockStep, reduceStockRun, stockStepModel } from '../src/panel-step-stock.mjs?v=20261224j';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const LIST = '90000001', NOW = Date.parse('2026-12-23T12:00:00Z');
const CARDMARKET = { type: 'cart', url: 'https://www.cardmarket.com/en/Magic/ShoppingCart' };
const names = Array.from({ length: 13 }, (_, index) => `Shop${String(index + 1).padStart(2, '0')}`);
const wizard = { source: 'wizard-capture', sellers: names.map(sellerName => ({ sellerName, sellerCountry: 'Germany', items: [{ cardName: 'Sol Ring', quantity: 1, price: 1 }] })) };
const offer = (idArticle, cardName, price, extra = {}) => ({ idArticle: String(idArticle), cardName, price, available: 1, condition: 'Near Mint', language: 'English', expansion: 'Test Set', foil: false, wantsListId: LIST, ...extra });
const capture = (sellerName, extra = {}) => ({ sellerName, sellerCountry: 'Germany', wantsListId: LIST, capturedAt: new Date(NOW - 3600000).toISOString(), complete: true, hits: 1, offers: [offer(1, 'Sol Ring', 2)], ...extra });
const model = extra => stockStepModel({ parsed: wizard, wantsListId: LIST, captures: [], activePage: CARDMARKET, now: NOW, ...extra });
const states = view => view.rows.map(row => row.status);

// ── coverage: only complete, fresh, same-list captures of the sellers in this result count ──
let view = model();
assert.deepEqual([view.checked, view.total, view.remaining], [0, 13, 13]);
assert.equal(view.title, '0 of 13 sellers checked');
assert.deepEqual(view.rows.map(row => row.name), names, 'one row per seller, in the order of the result');
assert.ok(states(view).every(status => status === 'waiting'));
assert.deepEqual([view.primary.label, view.primary.action, view.primary.disabled], ['Check seller stock', 'check-stock', false]);
assert.deepEqual(view.actions.map(action => action.action), ['skip-sync']);
assert.equal(view.actions[0].label, 'Skip, plan with the cart only');

view = model({ captures: [capture('shop03')] });
assert.equal(view.title, '1 of 13 sellers checked', 'one old capture is one seller, not the whole step');
assert.equal(view.rows[2].status, 'checked');
assert.equal(view.primary.label, 'Check the remaining 12 sellers');
assert.ok(view.actions.some(action => action.action === 'finish-sync'));
assert.equal(view.primary.note, '12 sellers not checked');

view = model({ captures: [capture('Elsewhere')] });
assert.deepEqual([view.title, view.others.length, view.others[0].name], ['0 of 13 sellers checked', 1, 'Elsewhere'], 'a seller outside the result is listed separately');
assert.equal(view.primary.label, 'Check seller stock');
for (const [what, extra] of [['old', { capturedAt: new Date(NOW - 25 * 3600000).toISOString() }], ['another wants list', { wantsListId: '5' }], ['incomplete', { complete: false, hits: 40 }]]) {
  assert.equal(model({ captures: [capture('Shop01', extra)] }).checked, 0, `${what}: not checked`);
}
assert.equal(model({ captures: [capture('Shop01', { wantsListId: '5' })] }).others.length, 1, 'stock from another list the plan may use stays visible');
assert.equal(model({ captures: [capture('Shop01', { complete: false, hits: 40, stoppedReason: 'Stopped at the 1-page limit (3 pages).' })] }).rows[0].status, 'partial');

view = model({ parsed: { ...wizard, sellers: [...wizard.sellers, { sellerName: 'Wizard seller 14', items: [] }] } });
assert.deepEqual([view.total, view.remaining, view.rows[13].status], [14, 13, 'skipped']);
assert.match(view.rows[13].detail, /name/);
assert.deepEqual([model({ wantsListId: '' }).primary.disabled, model({ wantsListId: '' }).primary.note], [true, 'Read your wants list on the Cart screen first']);
assert.deepEqual([model({ activePage: { url: 'https://example.com' } }).primary.disabled, model({ activePage: { url: '' } }).primary.note], [true, 'Open any Cardmarket tab first']);
assert.deepEqual(model({ editable: false }).actions, [], 'a finished step has no actions');
view = model({ captures: names.map(name => capture(name)) });
assert.deepEqual([view.title, view.primary.label, view.primary.note, view.remaining], ['13 of 13 sellers checked', 'Prepare buying plan →', '', 0]);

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
    parser: sandbox.CartforgeWantsParser, capture: sandbox.CartforgeStockCapture, targets: list, maxPages: 40, now: NOW,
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
  assert.deepEqual([first.title, first.rows[0].status], ['1 of 13 sellers checked', 'checked']);
  assert.equal(first.primary.action, 'cancel-stock', 'a running check offers Stop, never the plan');
  assert.equal(seen[0].now.rows[0].detail, 'Reading page 1', 'the first seller is shown before its first page arrives');
  const pages = seen.map(step => step.now.rows[1].detail).filter(text => /^Reading/.test(text));
  assert.deepEqual([...new Set(pages)], ['Reading page 1', 'Reading page 2 of 3', 'Reading page 3 of 3']);
  assert.ok(seen.every(step => step.now.rows.filter(row => row.status === 'reading').length <= 1));
  assert.match(seen.find(step => step.now.rows[1].status === 'reading').now.live, /^Reading Shop02\. 1 of 13 sellers checked\.$/);
  view = model({ run, captures: capturesOf(fake.store) });
  assert.deepEqual([view.title, view.primary.label, view.primary.note], ['13 of 13 sellers checked', 'Prepare buying plan →', '']);
}
{
  // Cancel after five: five results stay, eight are not checked, and only those are read next.
  const fake = site(), { run, result } = await check(fake, { stopAfter: 5 });
  assert.equal(result.cancelled, true);
  view = model({ run, captures: capturesOf(fake.store) });
  assert.equal(view.title, '5 of 13 sellers checked');
  assert.deepEqual(states(view), [...Array(5).fill('checked'), ...Array(8).fill('skipped')]);
  assert.equal(view.rows[5].detail, 'You stopped the check.');
  assert.deepEqual([view.primary.label, view.primary.disabled, view.primary.note, view.primary.noteAbove], ['Prepare buying plan →', false, '8 sellers not checked', true]);
  assert.deepEqual(view.actions[0], { action: 'check-stock', label: 'Check the remaining 8 sellers', style: 'btn btn-outline', disabled: false });
  assert.deepEqual(view.targets.map(target => target.sellerName), names.slice(5));
  fake.requests.length = 0;
  await check(fake);
  assert.deepEqual([...new Set(fake.requests)], names.slice(5), 'fresh captures are not read again');
  // After a reload there is no run in memory, only the captures.
  view = model({ captures: capturesOf(site({ store: fake.store }).store).slice(0, 5) });
  assert.deepEqual([view.title, view.primary.label], ['5 of 13 sellers checked', 'Check the remaining 8 sellers']);
}
{
  // Cardmarket slows us down on the second page of the third seller.
  const fake = site({ pagesFor: seller => seller === 'Shop03' ? 2 : 1, status: (seller, page) => seller === 'Shop03' && page === 2 ? 429 : 200 });
  const { run } = await check(fake);
  view = model({ run, captures: capturesOf(fake.store) });
  assert.deepEqual(states(view).slice(0, 4), ['checked', 'checked', 'partial', 'skipped']);
  assert.match(view.rows[2].detail, /slow down/);
  assert.equal(view.rows[3].detail, 'The check stopped before this seller.');
  assert.equal(view.primary.note, '11 sellers not fully checked');
  assert.ok(view.alerts.some(alert => alert.tone === 'warning' && /slow down/.test(alert.text)));
  const blocked = site({ status: () => 429 }), refused = await check(blocked);
  view = model({ run: refused.run, captures: [] });
  assert.deepEqual(states(view).slice(0, 2), ['failed', 'skipped']);
  assert.match(view.rows[0].detail, /HTTP 429/);
  assert.equal(view.primary.action, 'finish-sync', 'the user can always go on');
}
{
  // The run could not start: nothing is marked as skipped and the check can be tried again.
  let run = reduceStockRun(null, { type: 'start', runId: 'r', tabId: 1, wantsListId: LIST, targets: model().targets, startedAt: NOW });
  run = reduceStockRun(run, { type: 'finish', result: { ok: false, error: 'Reload the tab.' } });
  view = model({ run });
  assert.deepEqual([view.primary.action, view.alerts[0].tone, view.alerts[0].text, states(view)[0]], ['check-stock', 'danger', 'Reload the tab.', 'waiting']);
  assert.equal(reduceStockRun(run, { type: 'progress', progress: { phase: 'page', sellerName: 'Shop01' } }), run, 'late progress cannot revive a finished run');
}

// ── what the stock means for the plan, on the real 2026-12 cart ─────────────────────────────
const state = __testing.state;
state.shippingData = JSON.parse(read('../shipping_data.json'));
state.variantPreferences = {};
const compare = (parsed, captures, { groups = __testing.buildOfferGroups(parsed.sellers), eligible = () => true } = {}) => {
  state.desiredQuantityByCard = Object.fromEntries(groups.map(group => [group.cardName, group.requiredQuantity]));
  let runs = 0;
  const queue = [];
  const comparer = createStockComparer({
    read: () => ({ parsed, key: '', offerGroups: () => groups, unresolved: false }),
    merge: (sellers, offerGroups, subset) => mergeCandidateOffers({ cartSellers: sellers, offerGroups, candidateSellers: subset, cardKey: name => __testing.normalizeOfferKey(name), variantKey: __testing.makeVariantKey, variantPreferences: {}, candidateEligible: eligible }),
    optimize: (...args) => { runs += 1; return __testing.optimizeCart(...args); },
    defer: work => queue.push(work)
  });
  assert.equal(comparer.update(captures).full, null, 'drawing never waits for the optimizer');
  while (queue.length) { queue.shift()(); comparer.update(captures); }
  return { comparison: comparer.update(captures), runs: () => runs, view: extra => stockStepModel({ parsed, wantsListId: LIST, captures, comparison: comparer.update(captures), activePage: CARDMARKET, now: NOW, ...extra }) };
};
const cart = parseExtractedCartPayload(read('fixtures/real-cart-2026-12.txt'), state.shippingData).parsed;
const rowOf = (shown, name) => [...shown.rows, ...shown.others].find(row => row.name === name);
const labels = row => row.offers.map(item => item.label);
{
  const own = cart.sellers.find(seller => seller.sellerName === 'Seller01').items[0];
  const dear = Array.from({ length: 33 }, (_, index) => offer(100 + index, ['Hardened Scales', 'Swamp (V.1)', ...Array.from({ length: 7 }, (_, n) => `Wanted ${n}`)][index % 9], 500 + index));
  const stock = [
    capture('Seller04', { hits: 33, offers: dear }),
    capture('Seller02', { offers: [offer(900, 'Hardened Scales', 15)] }),
    capture('Seller05', { hits: 0, offers: [] }),
    capture('Seller01', { offers: [offer(own.articleId, own.cardName, own.price, { condition: own.condition }), offer(902, 'Hardened Scales', 700, { language: 'French' }), offer(903, 'Not wanted here', 1, { foil: true, available: 3 })] })
  ];
  const result = compare(cart, stock, { eligible: ({ offer: item }) => item.language !== 'French' });
  view = result.view();
  let row = rowOf(view, 'Seller04');
  assert.equal(row.summary, '33 offers for 9 cards on your list');
  assert.equal(row.outcome, "Doesn't lower your total");
  assert.equal(row.offers.length, 33, 'every offer is listed');
  assert.deepEqual([...new Set(labels(row))].sort(), ["Doesn't lower your total", 'Not in your cart']);
  row = rowOf(view, 'Seller02');
  assert.equal(row.amount, '−€0.63');
  assert.match(row.outcome, /dearer, but Seller01 and its shipping drop out/);
  assert.deepEqual([labels(row), row.estimate], [['Used in the plan'], false]);
  assert.deepEqual([rowOf(view, 'Seller05').summary, rowOf(view, 'Seller05').outcome], ['Nothing from your list', '']);
  row = rowOf(view, 'Seller01');
  assert.deepEqual(labels(row), ['Already in your cart', "Doesn't match your list settings", 'Not in your cart']);
  assert.deepEqual(row.offers[2], { key: '903', name: 'Not wanted here', meta: 'Test Set · Near Mint · English · Foil', price: '€1.00', quantity: '3 available', label: 'Not in your cart', tone: 'muted' });
  assert.ok(view.alerts.some(alert => /You can probably save about €0\.63\. Stock at 1 of 4 sellers/.test(`${alert.strong} ${alert.text}`)));
  assert.ok(result.runs() <= 6, `each plan is optimized once (${result.runs()} runs)`);
}
{
  // Two sellers with the same card: one is used, the other would lower the total only on its own.
  const both = compare(cart, [capture('Seller02', { offers: [offer(1, 'Hardened Scales', 1)] }), capture('Seller04', { offers: [offer(2, 'Hardened Scales', 1.5)] })]);
  assert.deepEqual([rowOf(both.view(), 'Seller02'), rowOf(both.view(), 'Seller04')].map(row => labels(row)[0]).sort(), ['Not needed in the plan', 'Used in the plan']);
  // Trustee fees missing, as in a Wizard result: the saving is an estimate.
  const estimate = compare({ ...cart, sellers: cart.sellers.map(seller => ({ ...seller, trusteeUnknown: true })) }, [capture('Seller02', { offers: [offer(900, 'Hardened Scales', 15)] })]);
  assert.equal(rowOf(estimate.view(), 'Seller02').estimate, true);
}
{
  // A Wizard result is compared like a cart: only the same printing and finish count, fees are estimated.
  const raw = parseExtractedCartPayload(read('fixtures/real-cart-2026-12.txt'), state.shippingData).parsed;
  const payload = wizardCaptureToCartPayload({ data: { sellers: raw.sellers.map(seller => ({ sellerName: seller.sellerName, country: seller.sellerCountry, articleValue: 1, shipping: 1, total: 2, articles: seller.items.map(item => ({ idArticle: item.articleId, idProduct: item.productId || '7', cardName: item.cardName, quantity: item.quantity, unitPrice: item.price, foil: false, extras: [] })) })) } });
  const parsed = parseExtractedCartPayload(JSON.stringify(payload), state.shippingData).parsed;
  const productId = raw.sellers.flatMap(seller => seller.items).find(item => item.cardName === 'Hardened Scales').productId;
  view = compare(parsed, [capture('Seller04', { offers: [
    offer(1, 'Hardened Scales', 0.01, { productId }), offer(2, 'Elsewhere', 1), offer(3, 'Hardened Scales', 0.01, { productId: '1' }), offer(4, 'Hardened Scales', 0.01, { productId, foil: true })
  ] })]).view();
  const row = rowOf(view, 'Seller04');
  assert.deepEqual(labels(row), ['Used in the plan', 'Not in your cart', 'No exact printing match', 'No exact printing match']);
  assert.equal(row.estimate, true);
  const alert = view.alerts.find(item => /save/i.test(item.strong));
  assert.deepEqual([alert.tone, /\(estimate\)/.test(alert.strong), /trustee fees of this result/.test(alert.text)], ['success', true, false]);
}
{
  // Stock of a list that is not applied is not in the plan, for a cart and for a Wizard result.
  const names = new Set(['shop02']);
  for (const parsed of [wizard, { ...wizard, source: 'extension' }]) {
    assert.equal(model({ parsed, captures: [capture('Shop01')], planNames: names }).rows[0].outcome, 'Not used: read for another wants list');
  }
  // A page whose offers could not all be read says so.
  const reason = 'The page lists 5 offers, KAIKATA could read 4.';
  const partial = model({ captures: [capture('Shop01', { complete: false, hits: 5, stoppedReason: reason })] }).rows[0];
  assert.deepEqual([partial.status, partial.detail], ['partial', reason]);
}

{
  // "Skip, plan with the cart only" means it: saved stock stays out of the plan until the user prepares one with it.
  state.parsed = cart; state.activeDemandGroups = null;
  state.candidateSellers = [capture('Seller02', { offers: [offer(900, 'Hardened Scales', 15)] })];
  const adds = () => runPlanOptimization().selectedOffers.filter(item => item.source === 'candidate').length;
  assert.deepEqual([setPlanCartOnly(true), offerContext().stats, adds()], [true, null, 0]);
  assert.deepEqual([setPlanCartOnly(true), setPlanCartOnly(false), offerContext().stats.received, adds()], [false, true, 1, 1]);
  state.candidateSellers = [];
}

// ── DOM: text stays text, rows keep their nodes, one polite live region ─────────────────────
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
  const evil = capture('Shop01', { offers: [offer(1, '<img src=x>', 2)] });
  drawStockStep(root, model({ captures: [evil] }), run);
  assert.match(root.text, /1 of 13 sellers checked.*Shop01.*Checked.*1 offer for 1 card on your list.*<img src=x>.*Shop02.*Waiting.*Skip, plan with the cart only/s);
  assert.equal(root.querySelectorAll('img').length, 0);
  const live = root.all().filter(node => node.attributes['aria-live'] === 'polite');
  assert.equal(live.length, 1);
  const list = root.all().find(node => node.attributes.role === 'list'), firstRow = list.children[0];
  const bar = root.all().find(node => node.attributes.role === 'progressbar');
  assert.deepEqual([bar.attributes['aria-valuenow'], bar.attributes['aria-valuemax']], ['1', '13']);
  let active = reduceStockRun(null, { type: 'start', runId: 'r', tabId: 1, wantsListId: LIST, targets: model().targets, startedAt: NOW });
  active = reduceStockRun(active, { type: 'progress', progress: { phase: 'waiting', sellerName: 'Shop09', waitingMs: 2000 } });
  drawStockStep(root, model({ captures: [evil], run: active }), run);
  assert.equal(list.children[0], firstRow, 'rows keep their nodes, so scrolling and open offers survive');
  assert.equal(list.children[8].dataset.state, 'reading');
  assert.ok(list.scrollTop > 0, 'the seller being read is scrolled into view inside the list');
  assert.match(live[0].text, /Reading Shop09/);
  drawStockStep(root, model(), run);
  root.querySelectorAll('button').find(button => /^Skip/.test(button.text)).fire('click');
  assert.deepEqual(calls, ['skip-sync']);
  drawStockStep(root, model({ editable: false }), run);
  assert.equal(root.querySelectorAll('button').length, 0);
}

// ── the controller: a run never touches the open step; only the user's clicks do ────────────
function controller({ lock = null, runResult } = {}) {
  const sent = [], flow = [], data = { captures: [], page: { tabId: 7, ...CARDMARKET } };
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
    host, read: () => ({ parsed: wizard, captures: data.captures, activePage: CARDMARKET, now: NOW }),
    dispatchFlow: action => flow.push(action.type), redraw() {}, onProgress: listener => { progressListener = listener; },
    comparer: { update: () => ({ entries: new Map(), full: null }) }
  });
  return { step, sent, flow, data, host, progress: (runId, progress) => progressListener({ type: 'KAIKATA_SELLER_STOCK_SYNC_PROGRESS', runId, progress }), lockChanged: () => lockListener() };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
{
  const { step, sent, flow, data, host, progress } = controller();
  await step.init();
  const started = step.run('check-stock');
  await settle();
  assert.equal(sent[0].targets.length, 13);
  assert.equal(sent[0].maxPages, 40);
  await step.run('check-stock');
  assert.equal(sent.length, 1, 'one run at a time');
  assert.deepEqual(flow, ['restart-sync']);
  progress(sent[0].runId, { phase: 'started' });
  progress(sent[0].runId, { phase: 'seller-complete', sellerName: 'Shop01', savedSellerCount: 1 });
  data.captures = [capture('Shop01')];
  progress('another-run', { phase: 'seller-complete', sellerName: 'Shop05', savedSellerCount: 2 });
  progress(sent[0].runId, { phase: 'waiting', sellerName: 'Shop02', waitingMs: 2000 });
  assert.deepEqual(states(step.model(true)).slice(0, 5), ['checked', 'reading', 'waiting', 'waiting', 'waiting']);
  assert.deepEqual(flow, ['restart-sync'], 'the first finished seller does not move the flow');
  await step.run('cancel-stock');
  assert.equal(sent[1].cancel.runId, sent[0].runId);
  assert.equal(step.model(true).primary.disabled, true);
  host.finish({ ok: true, cancelled: true, stoppedReason: 'Stopped by you.' });
  await started;
  assert.deepEqual(flow, ['restart-sync'], 'the end of a run does not move the flow either');
  assert.equal(step.model(true).primary.action, 'finish-sync');
  await step.run('finish-sync');
  assert.deepEqual(flow, ['restart-sync', 'finish-sync']);
}
{
  // Reloaded during a run: the panel follows the live run and lets go when its lock is gone.
  const { step, data, host, progress, lockChanged } = controller({ lock: { runId: 'live', tabId: 3, startedAt: NOW, heartbeatAt: NOW } });
  data.captures = [capture('Shop01'), capture('Shop02')];
  await step.init();
  assert.deepEqual([step.model(true).title, step.model(true).primary.action], ['2 of 13 sellers checked', 'cancel-stock']);
  progress('live', { phase: 'page', sellerName: 'Shop03', page: 1, sellerPages: 2, pagesFetched: 3 });
  assert.equal(step.model(true).rows[2].detail, 'Reading page 2 of 2');
  host.lock = null; lockChanged(); await settle();
  assert.notEqual(step.model(true).primary.action, 'cancel-stock');
}
{
  // The tab answers before it releases its lock: the panel must not follow its own finished run.
  const own = controller({ runResult: request => { own.host.lock = { runId: request.runId, tabId: 7 }; return { ok: true, stoppedReason: null }; } });
  await own.step.init();
  await own.step.run('check-stock');
  assert.equal(own.step.model(true).primary.action, 'finish-sync');
  const { step, host } = controller({ runResult: () => { host.lock = { runId: 'x', tabId: 1 }; return { ok: true, stoppedReason: null }; } });
  await step.init();
  await step.run('check-stock');
  assert.equal(step.model(true).primary.action, 'cancel-stock', 'another tab started its own check');
}
{
  const { step, sent, data } = controller();
  await step.init();
  data.page = { tabId: 1, url: 'https://example.com' };
  await step.run('check-stock');
  assert.equal(sent.length, 0);
  assert.match(step.model(true).alerts[0].text, /Open any Cardmarket tab/);
}
const source = read('../src/panel-step-stock.mjs');
assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML/);
console.log('✓ panel-step-stock: coverage, row states, offer labels, remaining sellers, run control and DOM');
