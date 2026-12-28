// The Price Guide screens on a tiny document: start, search, card, printing, watch, back, chart keys.
import assert from 'node:assert/strict';
import { fakeDocument } from './helpers/fake-dom.mjs';
import { compactPriceGuide } from '../src/price-guide-loader.mjs';
import { initPriceGuide } from '../src/panel-price-guide.mjs?v=20270101e1';
import { buildGuideStart } from '../src/panel-price-start.mjs?v=20270101a1';
import { buildPriceView, chartNode, chartGeometry } from '../src/panel-price-view.mjs?v=20270101e1';
import { GUIDE_VIEW_KEY } from '../src/panel-price-memory.mjs?v=20270101a1';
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
const play = { from: '2025-12-01', to: '2026-12-01', decks: { legacy: 2000 }, cards: { 'oracle-1': { legacy: 220 } }, rotation: { day: '2027-01-29', staying: ['two'] } };
const history = { days, play, jumps: { rulesSince: '', jumps: [{ card: 500, day: days.at(-13), from: days.at(-16), up: true, moved: 2, versions: 2, reasons: [] }] }, cards: Object.fromEntries([[1, 20], [2, 30]].map(([id, price]) => [id, { normal: { trend: days.map((_, i) => price - (i < 80 ? 1 : 0)), low: days.map(() => null) }, foil: { trend: days.map(() => null), low: days.map(() => null) } }])) };
const calls = [], listeners = [];
const prices = {
  status: () => ({ state: 'ready', share: 0, firstDay: days[0], lastDay: today, missing: [], problem: '', daily: true }),
  historyFor: async () => history, soldFor: async ids => Object.fromEntries(ids.map(id => [id, { foil: null, nonfoil: { kind: 'booster', products: [], day: '2013-09-27', rarity: 'rare', special: false, only: false, peers: { scope: 'boosters', ids: [] } } }])), update: async options => calls.push(['update', options]), open: async () => {},
  setDaily: async value => calls.push(['daily', value]), onChange: listener => listeners.push(listener)
};
const pictures = { ready: Promise.resolve(), enabled: true, setEnabled: async value => { pictures.enabled = value; calls.push(['pictures', value]); } };
const stored = {};
const storage = { get: async () => ({ [WATCHLIST_KEY]: undefined, ...stored }), set: async values => { Object.assign(stored, values); } };
const asked = [];
globalThis.fetch = async url => { asked.push(String(url)); return { ok: true, status: 200, json: async () => ({ data: [
  { name: 'Invented Cavern', released_at: '2013-09-27', set: 'abc', set_name: 'Set ABC', oracle_id: 'oracle-1', edhrec_rank: 163, reserved: true, legalities: { standard: 'legal' } },
  { name: 'Invented Cavern', released_at: '2099-02-05', set: 'inv', set_name: 'Invented Set', reprint: true }], has_more: false }) }; };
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
assert.match(view.text, /Price Guide.*In your last cart.*Invented Cavern Too few sales€20\.00 up €1\.00, 5\.3%\+€1\.00\+5\.3%.*Prices are from today.*Card pictures and facts.*Update prices once a day.*MTGJSON/);
const search = find('input', node => node.type === 'search');
search.value = 'invent'; await search.fire('input'); await settle();
assert.match(view.text, /1 card.*Invented Cavern.*€20\.00/);
for (const [id, value] of [['panelCardPictures', false], ['panelPricesDaily', false]]) {
  const input = find('input', node => node.id === id);
  input.checked = value; await input.fire('change');
}
assert.deepEqual(calls.splice(0), [['pictures', false], ['daily', false]]);

await byKey('card-500').fire('click'); await settle();
assert.match(view.text, /Invented Cavern.*€20\.00.*offers from €15\.50.*Is today a good price\?.*Month.*up €1\.00, 5\.3% since a month ago.*Which printing\?/);
assert.match(view.text, /Watch this card/);
// Pictures and facts are switched off: Scryfall hears nothing until the press.
assert.match(view.text, /Not asked Scryfall is switched off.*€19\.00lowest.*€20\.00highest.*Together.*Estimate€\d+\.\d\d.*You switched it off/);
assert.deepEqual([asked.length, view.querySelectorAll('img').length], [0, 0]);
await byKey('facts-retry').fire('click'); await settle();
assert.equal(asked.length, 1);
assert.match(asked[0], /q=%21%22Invented\+Cavern%22/);
assert.match(view.text, /No\. 163 in Commander.*It can never be printed again, and many players want it\..*Legacy11 in 100.*TopDeck\.gg.*Normal boosters.*Only in 2013.*On the Reserved List\..*Leaves Standard.*Feb5A new version comes outInvented Set\./);
await byKey('tile-why').fire('click');
assert.equal(document.activeElement.text, 'Why does it cost this much?', 'a tile leads to its section');
// Every section closes with a press on its head. That is kept for the next card, and a tile opens it again.
{
  const sectionOf = key => view.querySelectorAll('details').find(node => node.dataset.section === key);
  assert.deepEqual(['price', 'pay', 'why', 'next', 'printings'].map(key => sectionOf(key).open), [true, true, true, true, true]);
  sectionOf('why').open = false; await sectionOf('why').fire('toggle');
  await settle(); assert.deepEqual(stored[GUIDE_VIEW_KEY], { schemaVersion: 1, closed: ['why'], listId: '' });
  guideScreens.openCard({ metacardId: '500', name: 'Invented Cavern' }); await settle();
  assert.deepEqual(['price', 'why'].map(key => sectionOf(key).open), [true, false]);
  await byKey('tile-why').fire('click'); await sectionOf('why').fire('toggle'); await settle();
  assert.deepEqual([sectionOf('why').open, stored[GUIDE_VIEW_KEY].closed], [true, []]);
}
// The finishes: no foil here, so no choice.
assert.equal(byKey('finish-foil'), undefined);
await byKey('printing-2').fire('click'); await settle();
assert.match(view.text, /€30\.00.*offers from €25\.00.*€30\.00shown/);
await find('button', node => /btn-primary/.test(node.className) && /Watch this card/.test(node.text)).fire('click');
assert.deepEqual(opened[0][0], { metacardId: '500', name: 'Invented Cavern', productId: '2', finish: 'nonfoil', price: '25.00' });
opened[0][1]();
assert.match(view.text, /€30\.00shown/, 'the form returns to the same view');
const back = () => find('button', node => node.text === 'Back').fire('click');
await back(); await settle();
assert.match(view.text, /Price Guide.*1 card/, 'Back goes to the start, with the search kept');
// Opened from a watch: Back gives that screen back, and "Change my price" edits it.
const entry = { id: 'w1', cardName: 'Invented Cavern', printing: { productId: '2' }, finish: 'nonfoil', targetCents: 2400, targetBasis: 'unit' };
guideScreens.update({ guide, entries: [entry] });
assert.equal(guideScreens.openScope(entry, 'watchlist'), true);
await settle();
assert.equal(asked.length, 1, 'the stored answer is used, no matter how the switch stands');
assert.match(view.text, /No\. 163 in Commander/);
assert.match(view.text, /Change my price/);
assert.match(view.text, /your price/);
await find('button', node => /Change my price/.test(node.text)).fire('click');
assert.deepEqual(opened[1][0], { id: 'w1' });
await back();
assert.deepEqual(left, ['watchlist']);
// Switched on: the picture is there when a card opens, one node for all redraws.
pictures.enabled = true;
await guideScreens.openStart(); await settle(); await settle();
search.value = ''; await search.fire('input'); await settle(); await settle();
guideScreens.openCard({ metacardId: '500', name: 'Invented Cavern' }); await settle();
const image = view.querySelector('img');
assert.match(image.src, /cards\/cardmarket\/1\?format=image/);
prices.status = () => ({ state: 'ready', share: 0, firstDay: days[0], lastDay: today, missing: [], problem: '', daily: false });
for (const listener of listeners) listener();
assert.equal(view.querySelector('img'), image);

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
// No figure to show leaves no stray "0" behind.
{
  const facts = { tiles: { price: ['', ''], pay: ['', ''], why: ['', ''], next: ['', ''] }, state: 'ready', cost: null, range: null, next: [],
    why: { rank: { value: 'No. 1', text: '' }, play: { rows: [], none: 'Hardly played.', note: '' }, printed: { value: '1 set', text: '', years: [] }, reserved: false } };
  const jump = { text: 'Rose suddenly', details: ['Possible reason: Invented.', 'Second line.'], source: { site: 'example.com', url: 'https://example.com/an-article', when: '10 April' } };
  const nodes = buildPriceView({ options: [], price: '', offers: '', state: 'ok', changes: [], printings: [], jump, facts }, { act() {}, width: 328 });
  const page = new Node('div'); page.append(...nodes.filter(Boolean));
  const article = page.querySelectorAll('a').find(node => node.href === jump.source.url);
  assert.deepEqual([article.text, article.target, article.rel], ['example.com (new tab)', '_blank', 'noopener noreferrer']);
  assert.match(page.text, /Rose suddenly\. Possible reason: Invented\.Source: example\.com \(new tab\), 10 April\.More/);
  assert.ok(!nodes.filter(Boolean).flatMap(node => [node, ...node.all()]).some(node => node.children.includes(0)));
}
// A sudden move opens in place and stays open when the list is built again; the camera and the card are presses of their own.
{
  const move = { metacardId: '500', name: 'Invented Cavern', productId: '1', price: '€20.00', change: { text: '+€5.00', share: '+33%', tone: 'up', said: 'up €5.00, 33%' }, place: 'Possibly: Invented', jumped: '', line: [1, 2], details: ['Possible reason: Invented.', 'From €15.00 to €20.00.'], source: { site: 'example.com', url: 'https://example.com/an-article', when: '10 April' } };
  const unfolded = new Set(), pressed = [], build = () => { const box = new Node('div'); box.append(...buildGuideStart({ searching: false, watched: [], cart: [], moves: [move] }, one => pressed.push(one), unfolded).filter(Boolean)); return box; };
  let box = build();
  const moveOf = () => box.querySelectorAll('details').find(node => node.dataset.key === 'move-more-500');
  const details = moveOf();
  assert.equal(details.open, false);
  assert.match(details.text, /Invented Cavern.*€20\.00.*Possibly: Invented.*up €5\.00, 33%\+€5\.00\+33%.*Possible reason: Invented\.Source: example\.com \(new tab\), 10 April\.From €15\.00 to €20\.00\.Show price details/);
  assert.equal(box.querySelectorAll('button').find(node => node.dataset.pic === '1').parentNode, details.parentNode, 'the camera is not inside the summary');
  details.open = true; await details.fire('toggle');
  box = build();
  assert.equal(moveOf().open, true);
  await box.querySelectorAll('button').find(node => node.dataset.key === 'move-card-500').fire('click');
  assert.equal(pressed[0], move);
}
console.log('✓ price guide screens');
