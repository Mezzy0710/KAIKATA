import assert from 'node:assert/strict';
import { homeTileStatus, suggestedTile, dataAge, loadHomeData } from '../src/panel-home.mjs?v=20261223c';
import { STEP_COPY } from '../src/panel-steps.mjs?v=20261223c';
const cart = { parsed: { sellers: [{}] }, activePage: 'cart' };
const pastLists = { ...cart, panelFlow: { listsAccepted: true } };
const pastStock = { ...cart, candidateSellers: [{}], panelFlow: { listsAccepted: true, syncDone: true } };
const plan = { ...pastStock, optimizationResult: { selectedTotal: 10 }, confirmedPlan: { selectedTotal: 10, addRows: [{ quantity: 1 }] } };
const cases = [
  ['cart', {}], ['lists', cart], ['sync', pastLists], ['plan', pastStock], ['walk', plan],
  ['verify', { ...plan, confirmedPlan: { selectedTotal: 10, addRows: [] } }]
];
assert.equal(homeTileStatus({ ...pastLists, candidateSellers: [{}] }).optimizer, 'Step 3 of 6 · Seller stock', 'saved stock alone does not finish the step');
assert.equal(homeTileStatus().optimizer, 'No cart yet');
for (const [index, [id, state]] of cases.entries()) {
  assert.equal(homeTileStatus(state).optimizer, index === 0 ? 'No cart yet' : `Step ${index + 1} of 6 · ${STEP_COPY[id].title}`);
}
assert.equal(homeTileStatus({ ...plan, planDone: true, optimizationResult: { savings: 12.4 } }).optimizer, 'Plan done · €12.40 saved');
assert.equal(homeTileStatus({ ...plan, planDone: true, optimizationResult: { savings: 12.4, estimated: true } }).optimizer, 'Plan done · €12.40 saved (estimate)');
for (const savings of [null, undefined, NaN, -2, 0]) {
  assert.equal(homeTileStatus({ ...plan, planDone: true, optimizationResult: { savings } }).optimizer, 'Plan done');
}
for (const hits of [0, 1, 4]) assert.equal(homeTileStatus({}, { hits, watches: 5 }).watchlist, `${hits} price ${hits === 1 ? 'hit' : 'hits'} · 5 watches`);
const now = Date.parse('2026-12-21T12:00Z');
for (const [days, age] of [[0, 'today'], [1, 'yesterday'], [8, '8 days ago']]) {
  const savedAt = now - days * 86400000;
  assert.equal(dataAge(savedAt, now), age);
  assert.equal(homeTileStatus({}, {}, { savedAt, now }).guide, `Daily prices loaded ${age}`);
}
assert.equal(dataAge('bad', now), 'age unknown');
assert.equal(homeTileStatus().guide, 'Daily prices not loaded');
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
console.log('panel-home: flow statuses, completion, counts, ages, page suggestions, live storage passed');
