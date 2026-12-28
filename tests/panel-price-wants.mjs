// "My wants list" in the Price Guide, on invented prices: which printing a row of the list stands for, the ranking,
// the choice of the list, and what the section says while something is missing.
import assert from 'node:assert/strict';
import { fakeDocument } from './helpers/fake-dom.mjs';
import { compactPriceGuide } from '../src/price-guide-loader.mjs';
import { createWantsMoves, wantTarget, wantTargets, wantsRows } from '../src/panel-price-wants.mjs?v=20270101a1';
import { buildGuideStart } from '../src/panel-price-start.mjs?v=20270101a1';
import { GUIDE_VIEW_KEY, restoreGuideView, setSectionOpen } from '../src/panel-price-memory.mjs?v=20270101a1';

const { Node } = fakeDocument();
const DAY = 86400000, today = '2026-12-27', now = Date.parse(`${today}T12:00:00Z`);
const days = Array.from({ length: 95 }, (_, i) => new Date(Date.parse(today) - (94 - i) * DAY).toISOString().slice(0, 10));
// id: [card, trend, low, trend 30 days ago, foil trend, foil low, foil trend 30 days ago]
const PRODUCTS = {
  1: [500, 12, 9, 10], 2: [500, 8, 7, 10, 6, 5, 3], 3: [500, 1, 30, 1], // two real printings and one with a dead trend
  4: [501, 0.3, 0.2, 0.2], 5: [502, 50, 45, 50], 6: [503, 20, 18, null], 7: [504, 0, 0, 5], 8: [505, 30, 28, 40],
  9: [506, 4, 5, 4, 3, 2, 6]
};
const NAMES = { 500: 'Two Printings', 501: 'Penny Card', 502: 'Quiet Card', 503: 'New Card', 504: 'Priceless Card', 505: 'Falling Card', 506: 'Foil Cheaper' };
const ids = Object.keys(PRODUCTS).map(Number);
const guide = compactPriceGuide({
  savedAt: now,
  priceGuide: { createdAt: `${today}T02:00:00+0100`, priceGuides: ids.map(id => ({ idProduct: id, trend: PRODUCTS[id][1], low: PRODUCTS[id][2], 'trend-foil': PRODUCTS[id][4] ?? 0, 'low-foil': PRODUCTS[id][5] ?? 0 })) },
  productList: { createdAt: `${today}T02:00:00+0100`, products: ids.map(id => ({ idProduct: id, name: NAMES[PRODUCTS[id][0]], idExpansion: 990000 + id, idMetacard: PRODUCTS[id][0] })) }
});
const line = (before, end) => days.map((_, i) => (before == null ? null : i < 70 ? before : end || null));
const history = { days, jumps: null, play: null, cards: Object.fromEntries(ids.map(id => [id, {
  normal: { trend: line(PRODUCTS[id][3], PRODUCTS[id][1]), low: line(null) }, foil: { trend: line(PRODUCTS[id][6], PRODUCTS[id][4]), low: line(null) }
}])) };
const sets = new Map(ids.map(id => [990000 + id, `Set ${id}`]));
const want = (idProduct, over = {}) => ({ row: 1, idProduct, cardName: NAMES[PRODUCTS[idProduct]?.[0]] || 'Unheard Of', productPath: 'any', foil: 'no', warnings: [], ...over });

// Which printing: the cheapest offer among those the row allows. An offer far above its trend is no cheap copy.
const shown = (one, past = history) => { const { ranked, rest } = wantsRows(guide, wantTargets(guide, [one]), past, sets); return [...ranked, ...rest][0]; };
const brief = one => [one.productId, one.finish, one.place, one.price, one.change?.share];
assert.deepEqual(brief(shown(want(1))), ['2', 'nonfoil', 'Cheapest: Set 2', '€8.00', '−20%'], 'the picture shows printing 1, the cheapest is 2');
assert.deepEqual(brief(shown(want(1, { productPath: 'product' }))), ['1', 'nonfoil', 'Set 1', '€12.00', '+20%'], 'a chosen printing stays, also when another is cheaper');
assert.deepEqual(brief(shown(want(1, { foil: 'yes' }))), ['2', 'foil', 'Cheapest: Set 2, foil', '€6.00', '+100%']);
assert.deepEqual(brief(shown(want(9, { foil: 'any' }))), ['9', 'foil', 'Set 9, foil', '€3.00', '−50%'], 'foil or not: the cheaper one, and it says so');
assert.deepEqual(brief(shown(want(5, { foil: 'any' }))), ['5', 'nonfoil', 'Set 5', '€50.00', '']);
assert.equal(wantTarget(guide, want(null, { cardName: 'Quiet Card' })).metacardId, '502', 'without a picture the name finds the card');
// What is unknown is named, never guessed.
for (const [one, why] of [
  [want(null, { cardName: 'Quiet Card', productPath: 'product' }), 'Printing could not be read'], [want(5, { productPath: null }), 'Printing could not be read'],
  [want(5, { foil: null }), 'Foil or not could not be read'], [want(777), 'Not in the price guide'], [want(777, { productPath: 'product' }), 'Not in the price guide']
]) assert.equal(wantTarget(guide, one).why, why);
assert.match(shown(want(6)).place, /^Set 6\. No price from 30 days ago$/);
assert.match(shown(want(7)).place, /^No price today$/);

// The ranking: percent, not euros; the biggest rise first, the biggest drop last. The same row twice is one card.
const wants = [8, 5, 4, 1, 6, 7, 777, 4].map(id => want(id));
const ranking = wantsRows(guide, wantTargets(guide, wants), history, sets);
assert.deepEqual(ranking.ranked.map(one => [one.name, one.change.text, one.change.share]),
  [['Penny Card', '+€0.10', '+50%'], ['Quiet Card', 'same', ''], ['Two Printings', '−€2.00', '−20%'], ['Falling Card', '−€10.00', '−25%']]);
assert.deepEqual(ranking.rest.map(one => one.name), ['New Card', 'Priceless Card', 'Unheard Of']);

// The section with its choice of list.
const capture = (id, name, rows, over = {}) => ({ schemaVersion: 1, kind: 'wants-list', capturedAt: new Date(now - 3 * DAY).toISOString(), data: { id, name, wants: rows, wantCount: rows.length, lists: [], warnings: [], ...over } });
const lists = [{ id: '11', name: 'Deck B', capture: capture('11', 'Deck B', wants) }, { id: '12', name: 'Deck A', capture: capture('12', 'Deck A', [want(5)], { wantCount: 3 }) }, { id: '13', name: 'Never read', capture: null }];
let view, draws = 0; const saved = {}, reads = [];
const store = { get: async key => saved[key] ?? null, set: async (key, value) => { saved[key] = value; } };
await restoreGuideView(store);
const make = () => createWantsMoves({
  captures: () => view, address: id => `https://www.cardmarket.com/en/Magic/Wants${id ? `/${id}` : ''}`,
  prices: { status: () => ({ firstDay: days[0], lastDay: today }), historyFor: async wanted => { reads.push(wanted); return history; } }, redraw: () => { draws++; }
});
const settle = () => new Promise(resolve => setImmediate(resolve));
let moves = make();
const pressed = [];
const draw = () => { const root = new Node('div'); root.append(...buildGuideStart({ searching: false, watched: [], cart: [], moves: [], wants: moves.model(guide, () => sets, now) }, one => pressed.push(one), new Set(), moves).filter(Boolean)); return root; };
const byKey = (root, key) => [...root.querySelectorAll('button'), ...root.querySelectorAll('select')].find(node => node.dataset.key === key);
assert.equal(moves.model(guide), null, 'nothing is said before the lists are loaded');
view = { lists: [], selectedId: '', readErrors: [], loadError: false };
assert.match(draw().text, /My wants list.*Open one of your wants lists on Cardmarket.*My wants lists/);
view = { ...view, readErrors: [{ url: 'https://www.cardmarket.com/en/Magic/Wants/99', text: 'This wants list could not be read. Reload it.' }] };
assert.match(draw().text, /could not be read\. Reload it/);
view = { ...view, readErrors: [], lists, selectedId: '11' };
// Closed: no reading and no calculation. Opened: both.
setSectionOpen('wants', false);
assert.equal(draw().querySelector('details').open, false);
await settle(); assert.equal(reads.length, 0);
setSectionOpen('wants', true);
assert.match(draw().text, /Reading the older prices/);
await settle();
assert.deepEqual([reads.length, draws > 0], [1, true]);
let root = draw();
assert.match(root.text, /biggest rise in percent first.*Penny Card.*Quiet Card.*Two Printings Cheapest: Set 2.*Falling Card.*Show 3 cards without a comparison.*Read 3 days ago/);
assert.deepEqual(root.querySelectorAll('option').map(one => one.text), ['Deck A', 'Deck B', 'Never read (not read yet)']);
await byKey(root, 'wants-rest').fire('click'); root = draw();
assert.match(root.text, /Hide 3 cards without a comparison.*New Card Set 6\. No price from 30 days ago.*Unheard Of Not in the price guide/);
await byKey(root, 'want-500-any-nonfoil').fire('click');
assert.deepEqual([pressed[0].metacardId, pressed[0].scope, pressed[0].finish], ['500', 'any', 'nonfoil']);
await settle(); assert.equal(reads.length, 1, 'a redraw reads nothing again');
// Another list: kept across restarts, in a place of its own.
const pick = byKey(root, 'wants-list'); pick.value = '12'; await pick.fire('change'); draw(); await settle();
assert.deepEqual(saved, { [GUIDE_VIEW_KEY]: { schemaVersion: 1, closed: [], listId: '12' } });
assert.match(draw().text, /Only 1 of 3 entries of this list could be read\..*Quiet Card/);
setSectionOpen('moves', false); await settle(); setSectionOpen('moves', true); moves = make(); await settle(); await restoreGuideView(store);
assert.equal(moves.model(guide, () => sets, now).name, 'Deck A');
moves.choose('13');
assert.match(draw().text, /has not read this list yet.*Open this list/);
view = { ...view, loadError: true };
assert.match(draw().text, /could not be loaded/);

// A long list shows both ends; the middle opens on a press. Every card keeps its place in the ranking.
{
  const row = i => ({ key: `k${i}`, metacardId: String(i), name: `Card ${i}`, place: 'Set', price: '€1.00', line: [], change: null });
  const model = between => ({ state: 'ready', name: 'Long', listId: '1', options: [], href: 'https://www.cardmarket.com/en/Magic/Wants/1', error: '', missing: '', age: 'Read just now', ranked: Array.from({ length: 20 }, (_, i) => row(i)), rest: [], between, others: false });
  const names = between => { const box = new Node('div'); box.append(...buildGuideStart({ searching: false, watched: [], cart: [], moves: [], wants: model(between) }, () => {}, new Set(), moves).filter(Boolean)); return [box.querySelectorAll('.pg-nm').map(node => Number(node.text.slice(5))), box.text]; };
  assert.deepEqual(names(false)[0], [0, 1, 2, 3, 4, 5, 14, 15, 16, 17, 18, 19]);
  assert.match(names(false)[1], /Show the 8 cards between/);
  assert.deepEqual(names(true)[0], Array.from({ length: 20 }, (_, i) => i));
}

// 150 cards with 20 printings each: fast enough to open the Price Guide with them.
{
  const many = Array.from({ length: 3000 }, (_, i) => i + 1);
  const big = compactPriceGuide({ savedAt: now, priceGuide: { createdAt: `${today}T02:00:00+0100`, priceGuides: many.map(id => ({ idProduct: id, trend: 5 + id % 7, low: 4 + id % 5 })) },
    productList: { createdAt: `${today}T02:00:00+0100`, products: many.map(id => ({ idProduct: id, name: `Card ${id % 150}`, idExpansion: 990000 + id, idMetacard: 1 + id % 150 })) } });
  const past = { days, jumps: null, cards: Object.fromEntries(many.map(id => [id, { normal: { trend: days.map((_, i) => 5 + (id + i) % 9), low: line(null) }, foil: { trend: line(null), low: line(null) } }])) };
  const start = performance.now();
  const { ranked, rest } = wantsRows(big, wantTargets(big, many.slice(0, 150).map(id => want(id, { cardName: `Card ${id % 150}` }))), past);
  const took = performance.now() - start;
  assert.equal(ranked.length + rest.length, 150);
  assert.ok(took < 3000, `${Math.round(took)} ms`);
  if (process.env.SHOW_TIME) console.log(`${Math.round(took)} ms`);
}
console.log('✓ price guide: my wants list');
