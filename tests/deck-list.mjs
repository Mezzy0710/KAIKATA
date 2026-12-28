// Reading a pasted deck: the ways Archidekt and other deck sites write a line, and that nothing is dropped in silence.
import assert from 'node:assert/strict';
import { compactPriceGuide } from '../src/price-guide-loader.mjs';
import { cardFinder, readDeckList } from '../src/deck-list.mjs';

const day = '2026-12-28T02:00:00+0100';
const names = ['Sol Ring', 'Atraxa, Praetors\' Voice', 'Fire / Ice', 'Westvale Abbey / Ormendahl, Profane Prince', 'Lim-Dûl\'s Vault', 'Mountain', 'Henzie ""Toolbox"" Torre', 'B.F.M. (Big Furry Monster)', 'Treasure Token', 'Mirkwood Bats', 'Mirkwood Spider', 'Leering Emblem', 'Counterspell'];
const products = [...names.map((name, index) => ({ idProduct: index + 1, name, idExpansion: 990000 + index, idMetacard: 501 + index })), { idProduct: 50, name: 'Sol Ring', idExpansion: 990100, idMetacard: 600 }, { idProduct: 51, name: 'Sol Ring', idExpansion: 990101, idMetacard: 600 }];
const guide = compactPriceGuide({ savedAt: Date.parse(day), priceGuide: { createdAt: day, priceGuides: products.map(({ idProduct }) => ({ idProduct, trend: 1, low: 1 })) }, productList: { createdAt: day, products } });
const finder = cardFinder(guide), read = text => readDeckList(text, finder), short = result => result.cards.map(card => `${card.qty} ${card.name}`);

// One card, every way to write it.
for (const line of ['1 Sol Ring', '1x Sol Ring', '1 x Sol Ring', 'Sol Ring', 'sol ring x1', '1x Sol Ring (c21) 263 [Ramp]', '1x Sol Ring (plst) C21-263 *F* [Ramp,Artifacts] ^Have,#37d67a^', '1 Sol Ring (CMM) 396 #ramp #rocks', '1\tSol Ring', '1x Sol Ring [CMM]', '  1  Sol Ring  '])
  assert.deepEqual([short(read(line)), read(line).unknown], [['1 Sol Ring'], []], line);
assert.equal(read('Sol Ring').cards[0].id, '600', 'twice in the product list: the one with more versions');
// Accents, quotes and slashes; Cardmarket's spelling comes back.
for (const [line, name] of [['1 Atraxa, Praetors’ Voice', names[1]], ['1 Fire // Ice', names[2]], ['1 Fire/Ice (mh2) 290', names[2]], ['1 Westvale Abbey', names[3]], ['1 Lim-Dul\'s Vault', names[4]], ['1 Henzie "Toolbox" Torre', 'Henzie "Toolbox" Torre'], ['1 B.F.M. (Big Furry Monster)', names[7]], ['1 Leering Emblem', names[11]]])
  assert.deepEqual([short(read(line)), read(line).unknown], [[`1 ${name}`], []], line);
assert.deepEqual(short(read('2 Mountain (c21) 1\n3 Mountain (neo) 299')), ['5 Mountain'], 'any printing: one line');

// Archidekt by categories in the line, and by headings.
const inLine = read('1x Atraxa, Praetors\' Voice (2x2) 190 [Commander{top}]\n1x Sol Ring (c21) 263 [Ramp,Maybeboard{noDeck}]\n1x Counterspell (dmr) 45 [Maybeboard{noDeck}{noPrice},Draw]\n2x Mirkwood Bats (ltr) 95 [Sideboard]\n1x Fire // Ice [Tokens]');
assert.deepEqual([short(inLine), inLine.commander, inLine.left, inLine.unknown], [['1 Atraxa, Praetors\' Voice', '1 Sol Ring', '1 Fire / Ice'], ['Atraxa, Praetors\' Voice'], 3, []], 'the first category decides; "Tokens" may be a real part of the deck');
for (const [top, next, side] of [['Commander', 'Ramp', 'Maybeboard'], ['// Commander', '// Ramp', '// Sideboard'], ['[Commander{top}]', '[Ramp]', '[Maybeboard{noDeck}]'], ['Commander (1)', 'Ramp (1)', 'Considering (1)'], ['Commander:', 'Ramp:', 'Side board:']]) {
  const found = read(`${top}\n1 Atraxa, Praetors' Voice\n\n${next}\n1 Sol Ring\n\n${side}\n1 Counterspell\n`);
  assert.deepEqual([short(found), found.commander, found.left, found.unknown], [['1 Atraxa, Praetors\' Voice', '1 Sol Ring'], ['Atraxa, Praetors\' Voice'], 1, []], top);
}
assert.equal(read('1 Sol Ring\nSB: 2 Counterspell\n3 Treasure Token\n1 Goblin Token (Red 1/1)').left, 6);

// Everything else is named.
const odd = read('1 Sol Rng (c21) 263 [Ramp]\n1 Sol Ring\nMirkwood Bat\n\n4 Moutain');
assert.deepEqual([short(odd), odd.unknown], [['1 Sol Ring'], [{ qty: 1, text: 'Sol Rng' }, { qty: 1, text: 'Mirkwood Bat' }, { qty: 4, text: 'Moutain' }]]);
assert.deepEqual(read('Sol Ring\nMirkwood Bat').unknown, [{ qty: 1, text: 'Mirkwood Bat' }], 'a list without numbers');
assert.deepEqual(read('\n \n'), { cards: [], commander: [], left: 0, unknown: [] });
assert.equal(read('1000000 Mountain').cards[0].qty, 999);

assert.deepEqual(finder.startingWith('mirk'), ['Mirkwood Bats', 'Mirkwood Spider']);
assert.deepEqual([finder.startingWith('mi'), finder.startingWith('treasure')], [[], []], 'three letters at least, no tokens');
console.log('✓ Deck list: line formats, categories, headings, names, unknown lines');
