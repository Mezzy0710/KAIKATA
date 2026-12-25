import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { homeTileStatus, renderPanelHome, suggestedTile, dataAge, loadHomeData } from '../src/panel-home.mjs?v=20261225z2';
import { stageNumber } from '../src/panel-steps.mjs?v=20261225z2';
const cart = { parsed: { sellers: [{}] }, activePage: 'cart' };
const pastLists = { ...cart, panelFlow: { listsAccepted: true } };
const pastStock = { ...cart, candidateSellers: [{}], panelFlow: { listsAccepted: true, syncDone: true } };
const plan = { ...pastStock, optimizationResult: { selectedTotal: 10 }, confirmedPlan: { selectedTotal: 10, addRows: [{ quantity: 1 }] } };
const cases = [
  ['cart', {}], ['cart', cart], ['plan', pastLists], ['plan', pastStock], ['apply', plan],
  ['apply', { ...plan, confirmedPlan: { selectedTotal: 10, addRows: [] } }]
];
assert.equal(homeTileStatus({ ...pastLists, candidateSellers: [{}] }).optimizer, 'Step 2 of 3', 'saved stock alone does not finish the step');
assert.equal(homeTileStatus().optimizer, 'No cart yet');
for (const [index, [id, state]] of cases.entries()) {
  assert.equal(homeTileStatus(state).optimizer, index === 0 ? 'No cart yet' : `Step ${stageNumber(id)} of 3`, id);
}
assert.equal(homeTileStatus({ ...plan, planDone: true, optimizationResult: { savings: 12.4 } }).optimizer, 'Plan done · €12.40 saved');
assert.equal(homeTileStatus({ ...plan, planDone: true, optimizationResult: { savings: 12.4, estimated: true } }).optimizer, 'Plan done · €12.40 saved (estimate)');
for (const savings of [null, undefined, NaN, -2, 0]) {
  assert.equal(homeTileStatus({ ...plan, planDone: true, optimizationResult: { savings } }).optimizer, 'Plan done');
}
assert.equal(homeTileStatus({ activePage: 'cart' }).optimizer, 'Ready for this page');
assert.equal(homeTileStatus({ activePage: 'other' }).optimizer, 'No cart yet');
{
  class Node {
    constructor(tag) { Object.assign(this, { tag, className: '', children: [], dataset: {}, attributes: {}, ownerDocument: doc }); }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) { return this.attributes[name] ?? null; }
    addEventListener(type, listener) { this[type] = listener; }
    set textContent(value) { this.children = [String(value)]; }
    get text() { return this.children.map(child => child instanceof Node ? child.text : child).join(' '); }
  }
  const doc = { createElement: tag => new Node(tag), createElementNS: (ns, tag) => new Node(tag) };
  const root = new Node('div'), opened = [];
  globalThis.document = doc;
  renderPanelHome(root, pastLists, { hits: 1, watches: 2 }, id => opened.push(id));
  const tiles = root.children[1].children;
  assert.match(tiles[0].text, /Cart Optimizer.*Step 2 of 3.*Fits this page/);
  assert.match(tiles[1].text, /Watchlist.*1 price hit/);
  assert.match(tiles[2].text, /Price Guide.*No prices yet/);
  assert.deepEqual([tiles[2].getAttribute('aria-disabled'), tiles[2].children.length], [null, 3], 'the tile opens');
  tiles[0].click(); tiles[2].click(); assert.deepEqual(opened, ['optimizer', 'guide']);
  assert.doesNotMatch(root.text, /of 6/);
}
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8'), css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
assert.match(html, /<button id="panelGoHome"[^>]*>Home<\/button>/, 'the word; panel-flow.mjs adds the icon');
assert.match(html, /<button id="panelReset" class="tool-btn"[^>]*>Start over<\/button>/);
assert.doesNotMatch(html, /Open in a tab|Start new cart/);
for (const file of ['captures', 'shell', 'flow', 'home', 'step-cart', 'step-lists', 'step-plan', 'step-apply', 'step-stock', 'step-views', 'watchlist']) {
  assert.doesNotMatch(readFileSync(new URL(`../src/panel-${file}.mjs`, import.meta.url), 'utf8'), /Send plan again|EX\+|Open in a tab|Start new cart|STEP 3|Wants lists and Wizard review/, file);
}
assert.match(css, /surface-panel \.tiles\{[^}]*grid-auto-rows:1fr/, 'all tiles are as high as the highest');
for (const [hits, watches, text] of [[0, 0, 'No watches yet'], [0, 1, '1 watch, no price hit'], [0, 5, '5 watches, no price hit'], [1, 5, '1 price hit'], [4, 5, '4 price hits']]) assert.equal(homeTileStatus({}, { hits, watches }).watchlist, text);
assert.equal(homeTileStatus({}, { failed: true }).watchlist, 'Could not be read');
const day = Date.parse('2026-12-25T08:00Z');
for (const [createdAt, text] of [['2026-12-25T02:00:00+0100', 'Prices from today'], ['2026-12-24T02:00:00+0100', 'Prices from yesterday'], ['2026-12-22T02:00:00+0100', 'Prices from 3 days ago'], [undefined, 'No prices yet']]) {
  assert.equal(homeTileStatus({ pricesCreatedAt: createdAt }, {}, day).guide, text);
}
const now = Date.parse('2026-12-21T12:00Z');
for (const [days, age] of [[0, 'today'], [1, 'yesterday'], [8, '8 days ago']]) {
  const savedAt = now - days * 86400000;
  assert.equal(dataAge(savedAt, now), age);
}
assert.equal(dataAge('bad', now), 'age unknown');
for (const type of ['cart', 'wizard', 'wants-list', 'seller-offers']) assert.equal(suggestedTile(type), 'optimizer');
assert.equal(suggestedTile('product'), 'watchlist');
assert.equal(suggestedTile({ type: 'other', url: 'https://www.cardmarket.com/en/Magic/Products/Singles/Test' }), 'watchlist');
assert.equal(suggestedTile({ type: 'other', url: 'https://evil.example/Products/Test' }), null);
assert.equal(suggestedTile('other'), null);
// Hit count is live, deduplicated by active rule; expired observations do not inflate it.
const entry = { id: 'a', cardName: 'Test', printing: { productId: '1' }, finish: 'nonfoil', quantity: 1, targetCents: 100, targetBasis: 'unit', filters: {}, paused: false, createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString() };
const data = { kaikataWatchlistV1: { schemaVersion: 1, entries: [entry, { ...entry, id: 'b', printing: { productId: '2' }, paused: true }] }, kaikataWatchAlertsV1: { crossings: { one: { ruleId: 'a', below: true, observedAt: now }, duplicate: { ruleId: 'a', below: true, observedAt: now }, paused: { ruleId: 'b', below: true, observedAt: now }, deleted: { ruleId: 'c', below: true, observedAt: now } } } };
const storage = { set: async () => {}, get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, data[key]])) };
assert.deepEqual((await loadHomeData(storage, now)).watchSummary, { watches: 2, hits: 1 });
assert.equal((await loadHomeData(storage, now + 86400000)).watchSummary.hits, 0);
{ // the guide has several MB: once the panel has it, another change does not read it again
  const asked = [], guide = { rows: [] }, counting = { ...storage, get: keys => { asked.push(...[].concat(keys)); return storage.get(keys); } };
  assert.equal((await loadHomeData(counting, now, guide)).guideMeta, guide);
  assert.ok(!asked.includes('kaikataPriceGuideV1'));
  assert.equal((await loadHomeData(counting, now, null)).guideMeta, null);
}
data.kaikataWatchAlertsV1 = { crossings: { [JSON.stringify(['a', 'guide', 'trend'])]: { ruleId: 'a', below: true, observedAt: now } } };
assert.equal((await loadHomeData(storage, now)).watchSummary.hits, 0, 'a trend alone is no price hit');
console.log('panel-home: flow statuses, completion, counts, ages, page suggestions, live storage passed');
