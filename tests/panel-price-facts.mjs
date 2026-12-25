// The buying facts under a card's price: new versions, cost delivered, 90 days, foil.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { costFact, finishFact, newsFact, rangeFact } from '../src/panel-price-facts.mjs?v=20261225m9';
import { buildShippingIndex } from '../src/parser.mjs?v=20261225m9';
import { compactPriceGuide } from '../src/price-guide-loader.mjs';

const records = buildShippingIndex(JSON.parse(readFileSync(new URL('../shipping_data.json', import.meta.url))));
const now = Date.parse('2026-12-25T12:00:00Z');

// With shipping: below 25 € untracked and no fee, from 25 € tracked plus the fee.
const cheap = costFact(2, records);
assert.equal(cheap.total, 'About €3.25 with shipping');
assert.equal(cheap.parts, 'Bought alone from a German seller: €2.00 usual price + €1.25 shipping.');
assert.match(cheap.caveat, /all countries/);
const dear = costFact(30, records);
assert.equal(dear.total, 'About €34.25 with shipping');
assert.match(dear.parts, /€3\.95 tracked shipping \+ €0\.30 trustee fee/);
assert.equal(costFact(null, records), null, 'no price, no figure');
assert.equal(costFact(2, []), null, 'no shipping table, no figure');

// The lowest and highest price of 90 days, with the latest day of each.
const days = Array.from({ length: 95 }, (_, i) => new Date(now - (94 - i) * 86400000).toISOString().slice(0, 10));
const values = days.map(() => 3);
values[0] = 1; // older than 90 days: not counted
values[20] = 2; values[30] = 2; values[40] = 5;
const range = rangeFact(days, values);
assert.equal(range.title, 'Last 90 days');
assert.deepEqual(range.rows.map(row => [row.label, row.value]), [['Lowest', '€2.00'], ['Highest', '€5.00']]);
assert.match(range.rows[0].day, /^22 Oct$/);
assert.equal(range.sentence, 'Today is €1.00 above the lowest and €2.00 below the highest.');
assert.match(rangeFact(days, days.map((_, i) => (i < 60 ? null : 3))).title, /^Since /, 'a shorter history is named');
assert.equal(rangeFact(days, days.map(() => 3)).sentence, 'The price has not changed in this time.');
assert.equal(rangeFact(days, days.map((_, i) => (i === 94 ? null : 3))), null, 'no price today, no figure');

// New versions. Nothing stored: says so and offers the press; never reads as "none announced".
const unchecked = newsFact({ name: 'Invented Cavern', now });
assert.equal(unchecked.text, 'New versions have not been checked.');
assert.equal(unchecked.action.label, 'Check for new versions');
const printing = (extra = {}) => ({ name: 'Invented Cavern', setName: 'Invented Set', releasedAt: '2027-02-05', finishes: ['nonfoil'], language: 'en', firstPrinting: false, ...extra });
const stored = (printings, savedAt = now) => ({ schemaVersion: 1, savedAt, printings });
const coming = newsFact({ name: 'Invented Cavern', price: 5, upcoming: stored([printing(), printing({ language: 'de' })]), now });
assert.equal(coming.text, 'A new version comes out on 5 February 2027 (Invented Set).');
assert.equal(coming.more.length, 1);
assert.match(coming.more[0], /13 %/);
assert.equal(coming.action, null, 'a fresh answer needs no press');
assert.equal(newsFact({ name: 'Invented Cavern', price: 1, upcoming: stored([printing()]), now }).more.length, 0, 'not measured below 2 €');
assert.match(newsFact({ name: 'Invented Cavern', upcoming: stored([printing({ firstPrinting: true })]), now }).text, /^This card comes out/);
assert.match(newsFact({ name: 'Invented Cavern', productId: '7', upcoming: stored([printing({ idProduct: 7 })]), now }).text, /^This version comes out/);
const none = newsFact({ name: 'Invented Cavern', upcoming: stored([]), now });
assert.match(none.text, /^No new version announced \(checked 25 Dec\)/);
const old = newsFact({ name: 'Invented Cavern', upcoming: stored([], now - 8 * 86400000), now });
assert.equal(old.action.label, 'Check for new versions');
assert.equal(newsFact({ name: 'Forest', upcoming: stored([]), now }), null, 'basic lands are not in the list');

// Foil beside non-foil; over all printings the sets are named.
const guide = compactPriceGuide({
  savedAt: now,
  priceGuide: { createdAt: '2026-12-25T02:00:00+0100', priceGuides: [{ idProduct: 1, trend: 2, low: 1.5, 'trend-foil': 9, 'low-foil': 8 }, { idProduct: 2, trend: 4, low: 3, 'trend-foil': 6, 'low-foil': 5 }, { idProduct: 3, trend: 4, low: 3 }] },
  productList: { createdAt: '2026-12-25T02:00:00+0100', products: [1, 2, 3].map(id => ({ idProduct: id, name: id === 3 ? 'Plain Card' : 'Invented Cavern', idExpansion: 990000 + id, idMetacard: id === 3 ? 600 : 500 })) }
});
const names = new Map([['1', 'Set A'], ['2', 'Set B']]);
const both = finishFact(guide, '500', 'any', names);
assert.deepEqual(both.rows, [{ label: 'Non-foil', set: 'Set A', value: '€2.00' }, { label: 'Foil', set: 'Set B', value: '€6.00' }]);
assert.equal(both.sentence, 'Foil costs €4.00 more.');
assert.equal(finishFact(guide, '500', '1', names).sentence, 'Foil costs €7.00 more.');
assert.equal(finishFact(guide, '500', '1', names).rows[0].set, '');
assert.equal(finishFact(guide, '600', 'any', names), null, 'no foil, no section');
console.log('✓ buying facts of the price view');
