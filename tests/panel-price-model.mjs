// What the price screens show, on invented prices.
import assert from 'node:assert/strict';
import { compactPriceGuide } from '../src/price-guide-loader.mjs';
import { watchlistModel } from '../src/panel-watchlist.mjs?v=20261228a1';
import { priceViewModel, watchChart, guideModel, withToday, metacardByName, printingIds, printingNames, watchFor } from '../src/panel-price-model.mjs?v=20261228a1';

const DAY = 86400000;
const days = Array.from({ length: 95 }, (_, i) => new Date(Date.parse('2026-09-22') + i * DAY).toISOString().slice(0, 10));
const today = days.at(-1);

// Card 500: printing 1 (rising), 2 (flat, dearer), 3 (no offer), 4 (offered far over its trend). Card 501: one printing.
const series = {
  1: days.map((_, i) => 10 + i / 10), 2: days.map((_, i) => 30 + (i % 3) / 10), 3: days.map(() => 0.5), 4: days.map(() => 1),
  9: days.map((_, i) => 5 + (i % 2) / 10)
};
const metacard = { 1: 500, 2: 500, 3: 500, 4: 500, 9: 501 };
function guideOf(prices = {}) {
  const row = id => ({ idProduct: id, trend: series[id].at(-1), low: id === 3 ? null : id === 4 ? 30 : series[id].at(-1) * 0.8, ...prices[id] });
  return compactPriceGuide({
    savedAt: Date.parse(today),
    priceGuide: { createdAt: `${today}T02:00:00+0100`, priceGuides: [1, 2, 3, 4, 9].map(row) },
    productList: { createdAt: `${today}T02:00:00+0100`, products: [1, 2, 3, 4, 9].map(id => ({ idProduct: id, name: metacard[id] === 500 ? 'Invented Cavern (V.1)' : 'Plain Card', idExpansion: 990000 + id % 2, idMetacard: metacard[id] })) }
  });
}
const guide = guideOf();
const historyOf = (ids = [1, 2, 3, 4, 9], change = () => {}) => {
  const cards = Object.fromEntries(ids.map(id => [id, { normal: { trend: [...series[id]], low: days.map(() => null) }, foil: { trend: days.map(() => null), low: days.map(() => null) } }]));
  change(cards);
  return { days: [...days], cards };
};
const status = over => ({ state: 'ready', share: 0, firstDay: days[0], lastDay: today, missing: [], problem: '', daily: true, ...over });
const view = over => priceViewModel({ guide, metacardId: '500', name: 'Invented Cavern', history: historyOf(), status: status(), ...over });

// Cheapest of the printings: the set-aside ones are never the cheapest, and are listed with the reason.
let model = view({});
assert.equal(model.price, '€19.40');
assert.equal(model.offers, 'offers from €15.52');
assert.deepEqual(model.printings.map(row => [row.id, row.value]).slice(2), [['3', 'no offer now'], ['4', 'offers far dearer']]);
assert.deepEqual(model.printings.map(row => row.id), ['1', '2', '3', '4']);
assert.equal(model.options[0][1], 'Lowest offer of 4 printings');
assert.deepEqual(model.printings.map(row => row.change), ['shown', '+€10.70', '', '']);
assert.equal(model.options.length, 5, 'every printing can be chosen');
assert.equal(model.state, 'ok');
assert.equal(model.chart.values.at(-1), 19.4, 'the large number is the end of the line');
assert.equal(model.chart.own, null, 'no price of your own without a watch');
assert.equal(model.label, 'High');
assert.deepEqual(model.verdict, ['Higher than on most days', 'of the last 90.']);
assert.deepEqual(model.changes.map(row => row.label), ['Week', 'Month', '3 months']);
assert.deepEqual(model.changes[0], { label: 'Week', text: '+€0.70', share: '+3.7%', tone: 'up', said: 'up €0.70, 3.7% since a week ago' });
assert.match(model.swing.text, /^This week was normal\. In 4 of 5 weeks this price moves by €\d\.\d\d or less\.$/);
// One printing.
model = view({ scope: '2' });
assert.equal(model.price, '€30.10');
assert.deepEqual(model.printings.map(row => [row.id, row.change]), [['1', '−€10.70'], ['2', 'shown'], ['3', ''], ['4', '']], 'all are listed, measured from the shown one');
assert.equal(model.label, 'Normal');
assert.equal(model.swing.tone, 'good');
// A printing that is set aside can still be looked at.
assert.ok(view({ scope: '3' }).options.some(([id]) => id === '3'));
// A missing day is a gap in the line, not a zero.
const gap = view({ scope: '1', history: historyOf(undefined, cards => { cards[1].normal.trend[50] = null; }) });
assert.equal(gap.chart.values[50], null);

// A rise far beyond its ups and downs is said.
assert.match(view({ metacardId: '500', scope: '1', history: historyOf(undefined, cards => { cards[1].normal.trend = days.map((_, i) => (i < 93 ? 10 + (i % 2) / 10 : 19.4)); }) }).swing.text, /^This week moved more than usual\./);
assert.equal(view({ scope: '1', history: historyOf(undefined, cards => { cards[1].normal.trend = days.map((_, i) => (i === 40 ? 19.5 : 19.4)); }) }).swing.tone, 'warn', 'hardly any sales');
// Too few sales: no label, and the sentence says so.
const weak = view({ scope: '2', history: historyOf(undefined, cards => { cards[2].normal.trend = days.map((_, i) => (i < 80 ? 30 : 30.1)); }) });
assert.deepEqual([weak.label, weak.verdict, weak.swing.text], ['', null, 'Too few sales: the price changed on only 1 of 90 days.']);
// Days of prices so far: no label below 90 days.
const sixty = historyOf();
sixty.days = sixty.days.slice(-60);
for (const card of Object.values(sixty.cards)) for (const finish of Object.values(card)) for (const key of Object.keys(finish)) finish[key] = finish[key].slice(-60);
const young = view({ scope: '1', history: sixty, status: status({ firstDay: sixty.days[0] }) });
assert.deepEqual([young.label, young.swing.text], ['', '60 days of prices so far, 90 make it complete.']);
assert.deepEqual(young.changes.map(row => row.text), ['+€0.70', '+€3.00', 'unknown']);

// The cheapest printing is new in the data: the line shows the others, without a label or older prices.
const fresh = view({ history: historyOf(undefined, cards => { cards[1].normal.trend = days.map(() => null); }) });
assert.match(fresh.note, /new here/);
assert.deepEqual([fresh.label, fresh.changes.length, fresh.swing, fresh.price], ['', 0, null, '€19.40']);
assert.equal(fresh.chart.values.at(-1), 30.1, 'no price drop is drawn');
// A single printing with almost no days.
const short = view({ scope: '1', history: historyOf(undefined, cards => { cards[1].normal.trend = days.map((_, i) => (i > 80 ? 19 : null)); }) });
assert.deepEqual([short.state, short.chart, short.since], ['short', null, '12 Dec']);

// History loading, not reachable the first time, and not loaded yet.
const empty = { days: [], cards: {} };
const none = { firstDay: '', lastDay: '' };
assert.equal(view({ history: empty, status: status({ ...none, state: 'loading', share: 0.4 }) }).state, 'loading');
assert.equal(view({ history: empty, status: status({ ...none, state: 'failed' }) }).state, 'unreachable');
assert.equal(view({ history: empty, status: status({ ...none, state: 'empty' }) }).state, 'none');
const without = view({ history: empty, status: status({ ...none, state: 'failed' }) });
assert.deepEqual([without.price, without.chart, without.label, without.printings.length], ['€19.40', null, '', 4], 'today’s price and all printings stay');
assert.equal(view({ history: null }).state, 'reading');
// Days that could not be loaded: today still comes from the guide.
const behind = withToday(guide, { days: days.slice(0, -2), cards: {} }, ['1'], 'nonfoil');
assert.equal(behind.days.at(-1), today);
assert.deepEqual(behind.cards[1].normal.trend.slice(-3), [null, null, 19.4]);

// Foil.
const foiled = guideOf({ 2: { 'trend-foil': 80, 'low-foil': 70 } });
assert.equal(view({}).foil, false);
assert.equal(view({ guide: foiled }).foil, true);
const foil = view({ guide: foiled, finish: 'foil', history: historyOf(undefined, cards => { cards[2].foil.trend = days.map(() => 80); }) });
assert.deepEqual([foil.price, foil.offers, foil.printings.map(row => [row.id, row.change])], ['€80.00', 'offers from €70.00', [['2', 'shown']]]);

// Your own price: a watch of this scope, and for the cheapest of all any watch of the card.
const watch = { id: 'w', cardName: 'Invented Cavern', printing: { productId: '2' }, finish: 'nonfoil', targetCents: 2500, targetBasis: 'unit' };
assert.equal(view({ entries: [watch], scope: '2' }).chart.own, 25);
assert.equal(view({ entries: [watch], scope: '1' }).chart.own, null);
assert.equal(view({ entries: [watch] }).chart.own, 25);
assert.equal(view({ entries: [watch], scope: '2' }).watched, 'w');
assert.equal(view({ entries: [watch] }).watched, '', 'that watch is for one printing');
assert.equal(watchFor([{ ...watch, printing: { metacardId: '500' } }], ['1', '2'], '500', 'any', 'nonfoil').id, 'w');

// "Any printing": the Watchlist row, the price view and the Price Guide show the same printing and
// usual price, the one with the lowest offer. An offer above twice its trend does not count.
{
  const anyWatch = { ...watch, filters: {}, printing: { metacardId: '500', name: 'Invented Cavern' } };
  for (const [prices, productId] of [[{}, '1'], [{ 2: { low: 12 } }, '2'], [{ 4: { low: 3 } }, '1'], [{ 3: { low: 0.4 } }, '3']]) {
    const other = guideOf(prices);
    const row = watchlistModel({ guide: other, entries: [anyWatch] }).watches[0];
    const seen = view({ guide: other, entries: [anyWatch] });
    const listed = guideModel({ guide: other, entries: [anyWatch], history: historyOf() }).watched[0];
    assert.deepEqual([row.productId, seen.camera.productId, listed.productId], [productId, productId, productId]);
    assert.deepEqual([seen.price, listed.price], [row.trend, row.trend]);
    assert.equal(seen.offers, `offers from ${row.low}`);
    assert.equal(seen.chart.values.at(-1).toFixed(2), row.trend.slice(1), 'the line is of that printing');
  }
}

// A watch on a collector edition: the row, the Price Guide list and the price view show its own price
// (audit of 25 Dec 2026: 6.00 € in the row, "Unknown" in the list, 10.00 € of another printing in the view).
{
  const products = [[21, 1], [22, 2], [23, 61]].map(([idProduct, idExpansion]) => ({ idProduct, name: 'Invented Lotus', idExpansion, idMetacard: 700 }));
  const priceOf = { 21: 10, 22: 14, 23: 6 };
  const withCollector = compactPriceGuide({ savedAt: Date.parse(today),
    priceGuide: { createdAt: `${today}T02:00:00+0100`, priceGuides: [21, 22, 23].map(idProduct => ({ idProduct, low: priceOf[idProduct] - 1, trend: priceOf[idProduct], ...(idProduct === 23 ? { 'low-foil': 50, 'trend-foil': 60 } : {}) })) },
    productList: { createdAt: `${today}T02:00:00+0100`, products } });
  const past = { days: [...days], cards: Object.fromEntries([21, 22, 23].map(id => [id, { normal: { trend: days.map((_, i) => priceOf[id] - (i < 80 ? 1 : 0)), low: days.map(() => null) } }])) };
  const collector = { ...watch, filters: {}, printing: { productId: '23' } };
  const at = over => view({ guide: withCollector, metacardId: '700', name: 'Invented Lotus', history: past, entries: [collector], ...over });
  const row = watchlistModel({ guide: withCollector, entries: [collector] }).watches[0];
  const listed = guideModel({ guide: withCollector, entries: [collector], history: past }).watched[0];
  const seen = at({ scope: '23', opened: '23' });
  assert.deepEqual([row.trend, listed.price, seen.price], ['€6.00', '€6.00', '€6.00']);
  assert.deepEqual([listed.change.text, seen.scope, seen.offers, seen.watched, seen.foil, seen.chart.values.at(-1), seen.chart.own], ['+€1.00', '23', 'offers from €5.00', 'w', true, 6, 25]);
  assert.equal(watchChart(withCollector, collector, past).values.at(-1), 6);
  assert.deepEqual(seen.options.map(([id]) => id), ['any', '21', '22', '23']);
  assert.match(seen.options[3][1], /Collectors' Edition/);
  // It stays in the choice, and never counts as a cheaper copy of the card.
  const all = at({ opened: '23' });
  assert.deepEqual([all.price, all.options[0][1], all.options.at(-1)[0], all.printings.map(item => item.id), all.chart.own], ['€10.00', 'Lowest offer of 2 printings', '23', ['21', '22'], null]);
  assert.deepEqual([at({}).options.map(([id]) => id), at({}).foil], [['any', '21', '22'], false], 'opened from the search: not offered');
  assert.deepEqual([printingIds(withCollector, '700'), printingIds(withCollector, '700', '23'), printingIds(withCollector, '700', '1')], [[21, 22], [21, 22, 23], [21, 22]], 'its history is read too');
}

// A printing that only exists in foil is not counted among the others, and the other way round.
{
  const foilOnly = view({ guide: guideOf({ 3: { trend: null, low: null, 'trend-foil': 12 } }), history: empty });
  assert.equal(foilOnly.options[0][1], 'Lowest offer of 3 printings');
  assert.deepEqual(foilOnly.printings.map(row => row.id).sort(), ['1', '2', '4']);
  const unpriced = view({ guide: guideOf({ 3: { trend: null, low: null } }), history: empty });
  assert.deepEqual([unpriced.options[0][1], unpriced.printings.find(row => row.id === '3').value], ['Lowest offer of 4 printings', 'no price']);
}

// The small chart of a watch.
assert.equal(watchChart(guide, watch, historyOf()).values.at(-1), 30.1);
assert.equal(watchChart(guide, watch, empty), null);
assert.equal(watchChart(guide, watch, null), null);

// The Price Guide: watched cards, then the last cart without them, and the search.
const lists = guideModel({ guide, entries: [watch], cartNames: ['Plain Card', 'Invented Cavern', 'Plain Card', 'Unknown'], history: historyOf() });
assert.deepEqual(lists.watched.map(row => [row.name, row.price, row.scope]), [['Invented Cavern', '€30.10', '2']]);
assert.match(lists.watched[0].change.text, /€|same/);
assert.deepEqual([lists.watched[0].place, lists.watched[0].line.length, lists.watched[0].line.at(-1)], ['Normal over 90 days', 31, 30.1]);
assert.deepEqual(lists.moves, [], 'no jumps loaded');
assert.deepEqual(lists.cart.map(row => row.name), ['Plain Card']);
assert.equal(guideModel({ guide, query: 'plain' }).results[0].name, 'Plain Card');
assert.equal(guideModel({ guide, entries: [watch] }).watched[0].change, null, 'no change without a history');
assert.equal(guideModel({ guide: null }).names, false);
assert.equal(metacardByName(guide, 'invented cavern (V.3)'), '500');
assert.deepEqual([...printingNames(guide, '500').values()], ['Set unknown, print 1', 'Set unknown, print 2', 'Set unknown, print 3', 'Set unknown, print 4']);

// A card with 100 printings opens fast.
const many = Array.from({ length: 100 }, (_, i) => i + 1);
const bulk = compactPriceGuide({
  savedAt: 1, priceGuide: { createdAt: `${today}T02:00:00+0100`, priceGuides: many.map(id => ({ idProduct: id, trend: id, low: id })) },
  productList: { createdAt: `${today}T02:00:00+0100`, products: many.map(id => ({ idProduct: id, name: 'Forest', idExpansion: 990000 + id, idMetacard: 7 })) }
});
const bulkHistory = { days: [...days], cards: Object.fromEntries(many.map(id => [id, { normal: { trend: days.map((_, i) => id + (i % 4) / 10), low: days.map(() => null) } }])) };
const started = performance.now();
assert.equal(priceViewModel({ guide: bulk, metacardId: '7', name: 'Forest', history: bulkHistory, status: status() }).printings.length, 100);
assert.ok(performance.now() - started < 300, `100 printings took ${performance.now() - started} ms`);

// Sudden moves on the start screen: the last two weeks, only what the line shows, from 2 € on, newest first.
{
  const jump = (card, back, reasons = [], up = true) => ({ card, day: days.at(-1 - back), from: days.at(-4 - back), up, moved: 2, versions: 2, reasons });
  const jumped = historyOf([1, 9], cards => { cards[1].normal.trend = days.map((_, i) => (i < 88 ? 10 : 19.4)); });
  const model = jumps => guideModel({ guide, history: { ...jumped, jumps: { rulesSince: '', jumps } } }).moves;
  const [move, ...none] = model([jump(500, 4, [{ kind: 'unbanned', format: 'commander', day: days.at(-9) }]), jump(501, 2), jump(77777, 1)]);
  assert.deepEqual([move.name, move.place, move.change, move.price], ['Invented Cavern', 'Unbanned in Commander', { text: '+€9.40', share: '+94%', tone: 'up', said: 'up €9.40, 94%' }, '€19.40']);
  assert.match(move.details.join(' '), /^Likely reason: it was unbanned in Commander.*From €10\.00 to €19\.40/);
  assert.deepEqual([move.source, move.productId], [null, '1']);
  assert.deepEqual(none, [], 'a move the price does not show, and an unknown card, are left out');
  assert.match(model([jump(500, 4)])[0].place, /^No known reason, \d+ Dec$/);
  assert.deepEqual(model([jump(500, 20)]), [], 'older than two weeks');
}
console.log('✓ price view model');
