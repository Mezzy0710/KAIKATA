// The facts under a card's price: cost delivered, 90 days, foil, new versions, printings, tournaments, tiles.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { costFact, finishFact, newsFact, playFact, priceFacts, printedFact, rangeFact, rotationFact, tilesFor } from '../src/panel-price-facts.mjs?v=20270101b1';
import { buildShippingIndex } from '../src/parser.mjs?v=20270101a1';
import { rotationOf } from '../src/price-play.mjs';
import { compactPriceGuide } from '../src/price-guide-loader.mjs';

const records = buildShippingIndex(JSON.parse(readFileSync(new URL('../shipping_data.json', import.meta.url))));
const now = Date.parse('2026-12-25T12:00:00Z');

// With shipping: below 25 € untracked and no fee, from 25 € tracked plus the fee.
const cheap = costFact(2, records);
assert.equal(cheap.total, '€3.25');
assert.deepEqual(cheap.rows.map(row => [row.label, row.value]), [['Usual price', '€2.00'], ['Shipping', '€1.25']]);
assert.match(cheap.caveat, /all countries/);
const dear = costFact(30, records);
assert.equal(dear.total, '€34.25');
assert.deepEqual(dear.rows.map(row => [row.label, row.value]), [['Usual price', '€30.00'], ['Tracked shipping', '€3.95'], ['Trustee fee', '€0.30']]);
assert.equal(costFact(null, records), null, 'no price, no figure');
assert.equal(costFact(2, []), null, 'no shipping table, no figure');

// The lowest and highest price of 90 days, with the latest day of each, and where today lies.
const days = Array.from({ length: 95 }, (_, i) => new Date(now - (94 - i) * 86400000).toISOString().slice(0, 10));
const values = days.map(() => 3);
values[0] = 1; // older than 90 days: not counted
values[20] = 2; values[30] = 2; values[40] = 5;
assert.deepEqual(rangeFact(days, values), { since: '', low: { value: '€2.00', day: '22 Oct' }, high: { value: '€5.00', day: '1 Nov' }, at: 33 });
assert.match(rangeFact(days, days.map((_, i) => (i < 60 ? null : i))).since, /^2\d Nov$/, 'a shorter history is named');
assert.equal(rangeFact(days, days.map(() => 3)), null, 'nothing to compare when the price never changed');
assert.equal(rangeFact(days, days.map((_, i) => (i === 94 ? null : 3))), null, 'no price today, no figure');

// New versions, from Scryfall's answer about the card.
const set = (code, day, name = '') => ({ code, name, day });
const printing = (extra = {}) => ({ name: 'Invented Cavern', setName: 'Invented Set', releasedAt: '2027-02-05', finishes: ['nonfoil'], language: 'en', firstPrinting: false, ...extra });
const answer = (upcoming = [], over = {}) => ({ savedAt: now, found: true, oracleId: 'a', rank: 163, reserved: false, standard: false, sets: [set('one', '2013-09-27', 'Set One')], upcoming, ...over });
const news = (card, over = {}) => newsFact({ name: 'Invented Cavern', price: 5, card, now, ...over });
assert.deepEqual(news(answer([printing(), printing({ language: 'de' })])), { day: '2027-02-05', title: 'A new version comes out', text: 'Invented Set. Older versions got about 13 % cheaper in the one set measured.' });
assert.equal(news(answer([printing()]), { price: 1 }).text, 'Invented Set.', 'not measured below 2 €');
const unreleased = over => news(answer([printing({ firstPrinting: true })], { sets: [] }), over);
assert.equal(unreleased().title, 'This card comes out');
assert.match(unreleased().text, /new cards of €5 or more together were 42 to 62 % cheaper on release day/);
assert.equal(unreleased({ price: 4.99 }).text, 'Invented Set.', 'not measured below 5 €');
assert.equal(unreleased({ foil: true }).text, 'Invented Set.', 'foils were not measured');
assert.doesNotMatch(news(answer([printing()])).text, /release day/, 'a new version of an older card was not measured');
assert.equal(news(answer([printing({ idProduct: 7 }), printing({ setName: 'Other Set', releasedAt: '2027-03-05' })]), { productId: '7' }).title, 'This version comes out');
assert.match(news(answer([printing(), printing({ setName: 'Other Set', releasedAt: '2027-03-05' })])).text, /Also on 5 March 2027 \(Other Set\)\./);
assert.deepEqual(news(answer()), { day: '', title: 'No new version announced', text: 'Checked 25 Dec at Scryfall. That never means none will come.' });

// Printings, tournaments and the Standard rotation.
assert.deepEqual(printedFact([set('a', '1993-08-05', 'Alpha')], 2026).text, 'Only in 1993, not since then. Promos count too.');
const printed = printedFact([set('a', '2024-01-01', 'A'), set('b', '2026-01-01', 'B'), set('c', '2026-05-01', 'C')], 2026);
assert.deepEqual([printed.value, printed.text, printed.years], ['3 sets', 'First in 2024, last in 2026: C. Promos count too.', [{ year: 2024, count: 1 }, { year: 2025, count: 0 }, { year: 2026, count: 2 }]]);
const play = { from: '2025-12-01', to: '2026-12-01', decks: { legacy: 2000, pauper: 3000 }, cards: { a: { legacy: 220, pauper: 900 } }, rotation: { day: '2027-01-29', staying: ['two'] } };
assert.deepEqual(playFact(play, 'a').rows, [{ name: 'Pauper', width: 30, value: '30 in 100' }, { name: 'Legacy', width: 11, value: '11 in 100' }]);
assert.equal(playFact(play, 'b').none, 'Hardly played in Legacy and Pauper.');
assert.match(playFact(play, 'b').note, /Too few published decks for Standard, Pioneer, Modern, Vintage and Premodern\.$/);
assert.equal(playFact(null, 'a'), null, 'not loaded: no claim');
const rotation = (over, today = '2026-12-26') => rotationOf(play, { standard: true, sets: ['one'], ...over }, today);
assert.match(rotationFact(rotation()).text, /^In 34 days\./);
assert.equal(rotationFact(rotation({ sets: ['one', 'two'] })).title, 'Stays in Standard');
assert.deepEqual([rotation({ standard: false }), rotation({}, '2027-01-29'), rotationFact(null)], [null, null, null]);

// The four tiles, and what they say without an answer.
const model = { name: 'Invented Cavern', label: 'High', state: 'ok', lead: false };
const tiles = over => tilesFor({ model, cost: cheap, card: answer(), state: 'ready', play: null, news: news(answer()), rotation: null, ...over });
assert.deepEqual(tiles(), { price: ['High', 'over 90 days'], pay: ['€3.25', 'estimate with shipping'], why: ['No. 163', 'in Commander'], next: ['Nothing new', 'announced so far'] });
assert.deepEqual(tiles({ card: answer([], { rank: 5000 }), play: playFact(play, 'a') }).why, ['30 in 100', 'Pauper decks']);
assert.deepEqual(tiles({ card: answer([], { rank: null }) }).why, ['No rank', 'in Commander']);
assert.deepEqual(tiles({ rotation: rotation() }).next, ['Leaves Standard', 'on 29 January']);
assert.deepEqual(tiles({ news: news(answer([printing()])) }).next, ['New version', 'on 5 February']);
for (const [state, word] of [['off', 'Not asked'], ['error', 'Unknown'], ['asking', 'Loading…'], ['basic', 'Basic land']]) assert.equal(tiles({ state }).why[0], word);

// Foil beside non-foil.
const guide = compactPriceGuide({
  savedAt: now,
  priceGuide: { createdAt: '2026-12-25T02:00:00+0100', priceGuides: [{ idProduct: 1, trend: 2, low: 1.5, 'trend-foil': 9, 'low-foil': 8 }, { idProduct: 2, trend: 4, low: 3, 'trend-foil': 6, 'low-foil': 5 }, { idProduct: 3, trend: 4, low: 3 }] },
  productList: { createdAt: '2026-12-25T02:00:00+0100', products: [1, 2, 3].map(id => ({ idProduct: id, name: id === 3 ? 'Plain Card' : 'Invented Cavern', idExpansion: 990000 + id, idMetacard: id === 3 ? 600 : 500 })) }
});
assert.deepEqual(finishFact(guide, '500', 'any'), { nonfoil: '€2.00', foil: '€6.00' }, 'each finish has its own cheapest printing');
assert.deepEqual(finishFact(guide, '500', '1'), { nonfoil: '€2.00', foil: '€9.00' });
assert.deepEqual(finishFact(guide, '600', 'any'), { nonfoil: '€4.00', foil: 'no price' });

// Put together: why there is no answer, and that nothing here is advice.
const facts = over => priceFacts({ guide, model: { ...model, metacardId: '500', scope: 'any', finish: 'nonfoil', chart: null }, shippingRecords: records, now, ...over });
assert.deepEqual([facts().state, facts({ allowed: false }).state, facts({ error: 'x' }).state, facts({ card: answer([], { found: false }) }).state], ['asking', 'off', 'error', 'none']);
assert.equal(facts({ model: { ...model, name: 'Forest', metacardId: '500', scope: 'any', finish: 'nonfoil' } }).state, 'basic');
const full = facts({ card: answer([printing()], { reserved: true, standard: true }), play });
assert.deepEqual([full.state, full.why.rank.value, full.why.reserved, full.next.map(one => one.title)], ['ready', 'No. 163', true, ['Leaves Standard', 'A new version comes out']]);
assert.doesNotMatch(JSON.stringify(full), /should|better to|\bbuy\b|\bsell\b|\bwait\b/i, 'no advice');
console.log('✓ facts of the price view');
