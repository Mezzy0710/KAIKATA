// The Price Guide screens on a tiny document: start, search, card, printing, watch, back, chart keys.
import assert from 'node:assert/strict';
import { fakeDocument } from './helpers/fake-dom.mjs';
import { compactPriceGuide } from '../src/price-guide-loader.mjs';
import { initPriceGuide } from '../src/panel-price-guide.mjs?v=20261225p1';
import { chartNode, chartGeometry } from '../src/panel-price-view.mjs?v=20261225p1';
import { WATCHLIST_KEY } from '../src/watchlist.mjs';

const { Node } = fakeDocument();
const today = '2026-12-25';
Date.now = () => Date.parse(`${today}T12:00:00Z`); // the prices below are "from today" on this day only
const guide = compactPriceGuide({
  savedAt: Date.parse(today),
  priceGuide: { createdAt: `${today}T02:00:00+0100`, priceGuides: [{ idProduct: 1, trend: 20, low: 15.5 }, { idProduct: 2, trend: 30, low: 25 }] },
  productList: { createdAt: `${today}T02:00:00+0100`, products: [1, 2].map(id => ({ idProduct: id, name: 'Invented Cavern', idExpansion: 990000 + id, idMetacard: 500 })) }
});
const days = Array.from({ length: 95 }, (_, i) => new Date(Date.parse(today) - (94 - i) * 86400000).toISOString().slice(0, 10));
const history = { days, cards: Object.fromEntries([[1, 20], [2, 30]].map(([id, price]) => [id, { normal: { trend: days.map((_, i) => price - (i < 80 ? 1 : 0)), low: days.map(() => null) }, foil: { trend: days.map(() => null), low: days.map(() => null) } }])) };
const calls = [], listeners = [];
const prices = {
  status: () => ({ state: 'ready', share: 0, firstDay: days[0], lastDay: today, missing: [], problem: '', daily: true }),
  historyFor: async () => history, update: async options => calls.push(['update', options]), open: async () => {},
  setDaily: async value => calls.push(['daily', value]), onChange: listener => listeners.push(listener)
};
const pictures = { ready: Promise.resolve(), enabled: true, setEnabled: async value => calls.push(['pictures', value]) };
const stored = {};
const storage = { get: async () => ({ [WATCHLIST_KEY]: undefined, ...stored }), set: async values => { Object.assign(stored, values); } };
const asked = [];
globalThis.fetch = async url => { asked.push(String(url)); return { ok: true, status: 200, json: async () => ({ data: [{ name: 'Invented Cavern', released_at: '2099-02-05', set_name: 'Invented Set', reprint: true }], has_more: false }) }; };
const view = new Node('section');
view.clientWidth = 360;
const opened = [], left = [];
const guideScreens = initPriceGuide({
  host: { storage }, shippingRecords: () => [{ country: 'Germany', method: 'Letter', price: 1.25, tracked: false }, { country: 'Germany', method: 'Registered', price: 3.95, tracked: true }], view, toast() {}, prices, pictures, cartNames: () => ['Invented Cavern'], show: () => {},
  openWatch: (prefill, done) => opened.push([prefill, done]), leave: from => left.push(from)
});
const settle = () => new Promise(resolve => setImmediate(resolve));
const find = (tag, test) => view.querySelectorAll(tag).find(node => test(node));
const byKey = key => find('button', node => node.dataset.key === key);

guideScreens.update({ guide, entries: [] });
await guideScreens.openStart();
await settle();
assert.match(view.text, /Price Guide.*In your last cart.*Invented Cavern€20\.00\+€1\.00.*Prices from today.*Card pictures.*Update prices once a day.*MTGJSON/);
const search = find('input', node => node.type === 'search');
search.value = 'invent'; await search.fire('input'); await settle();
assert.match(view.text, /1 card.*Invented Cavern€20\.00/);
for (const [id, value] of [['panelCardPictures', false], ['panelPricesDaily', false]]) {
  const input = find('input', node => node.id === id);
  input.checked = value; await input.fire('change');
}
assert.deepEqual(calls.splice(0), [['pictures', false], ['daily', false]]);

await byKey('card-500').fire('click'); await settle();
assert.match(view.text, /Invented Cavern.*€20\.00.*offers from €15\.50.*A week ago.*All printings/);
assert.match(view.text, /Watch this card/);
// The buying facts: nothing about new versions is asked until the button is pressed.
assert.match(view.text, /New versions have not been checked\..*About €\d+\.\d\d with shipping.*Last 90 days.*Lowest.*Highest/);
assert.equal(asked.length, 0);
await byKey('news-check').fire('click'); await settle();
assert.equal(asked.length, 1);
assert.ok(!asked[0].includes('Cavern'), 'no card is named');
assert.match(view.text, /A new version comes out on 5 February 2099 \(Invented Set\)\./);
assert.equal(byKey('news-check'), undefined);
await byKey('printing-2').fire('click'); await settle();
assert.match(view.text, /€30\.00.*offers from €25\.00.*Other printings/);
await find('button', node => /btn-primary/.test(node.className) && /Watch this card/.test(node.text)).fire('click');
assert.deepEqual(opened[0][0], { metacardId: '500', name: 'Invented Cavern', productId: '2', finish: 'nonfoil', price: '25.00' });
opened[0][1]();
assert.match(view.text, /Other printings/, 'the form returns to the same view');
const back = () => find('button', node => node.text === 'Back').fire('click');
await back(); await settle();
assert.match(view.text, /Price Guide.*1 card/, 'Back goes to the start, with the search kept');
// Opened from a watch: Back gives that screen back, and "Change my price" edits it.
const entry = { id: 'w1', cardName: 'Invented Cavern', printing: { productId: '2' }, finish: 'nonfoil', targetCents: 2400, targetBasis: 'unit' };
guideScreens.update({ guide, entries: [entry] });
assert.equal(guideScreens.openScope(entry, 'watchlist'), true);
await settle();
assert.match(view.text, /Change my price/);
assert.match(view.text, /your price/);
await find('button', node => /Change my price/.test(node.text)).fire('click');
assert.deepEqual(opened[1][0], { id: 'w1' });
await back();
assert.deepEqual(left, ['watchlist']);

// The chart reads single days with the arrow keys.
const chart = chartNode({ days, values: days.map((_, i) => (i === 93 ? null : i)), own: null }, 328);
const keys = async key => { for (const listener of chart.listeners.keydown) listener({ key, preventDefault() {} }); };
await keys('ArrowLeft');
const spoken = chart.children.at(-1);
assert.equal(spoken.text, '23 Dec: €92.00', 'the missing day is skipped');
await keys('Home');
assert.equal(spoken.text, '22 Sept: €0.00'.replace('Sept', new Date(days[0]).toLocaleDateString('en-GB', { month: 'short' })));
assert.equal(chartGeometry([1, null, 2], 0, 328).path.match(/M/g).length, 1, 'one missing day is bridged');
assert.equal(chartGeometry([1, null, null, 2], 0, 328).path.match(/M/g).length, 2, 'a longer gap breaks the line');
console.log('✓ price guide screens');
