// "My decks": what is stored, what every press changes, the figures, the shopping list, and the screens themselves.
import assert from 'node:assert/strict';
import { fakeDocument } from './helpers/fake-dom.mjs';
import { compactPriceGuide } from '../src/price-guide-loader.mjs';
import { cardFinder, readDeckList } from '../src/deck-list.mjs';
import { DECKS_KEY, PROXIES, buyOriginal, choiceModel, choose, deckModel, decksStatus, listModel, markBought, newDeck, nextCard, readModel, repasted, restoreDecks, setOwn, shoppingModel, stayWith } from '../src/deck-model.mjs';
import { initDecks } from '../src/panel-decks.mjs';

const day = '2026-12-28T02:00:00+0100';
const prices = { 'Demonic Tutor': 40, 'Wishclaw Talisman': 2, 'Diabolic Tutor': 0.2, 'The One Ring': 60, 'Invented Relic': 12, 'Necromancy': 14, 'Animate Dead': 7.5, 'Sol Ring': 1.5, 'Swamp': 0.02, 'Forest': 0.02, 'Small Thing': 0.3, 'Other Small Thing': 0.4, 'Cheap Beater': 3, 'Unpriced Oddity': null };
const products = Object.keys(prices).map((name, index) => ({ idProduct: index + 1, name, idExpansion: 990000 + index, idMetacard: 501 + index }));
const guide = compactPriceGuide({ savedAt: Date.parse(day), priceGuide: { createdAt: day, priceGuides: products.filter(one => prices[one.name] !== null).map(one => ({ idProduct: one.idProduct, trend: prices[one.name], low: prices[one.name] })) }, productList: { createdAt: day, products } });
const finder = cardFinder(guide), read = text => readDeckList(text, finder), id = name => finder.find(name).id;
const LIST = '1 Demonic Tutor [Commander]\n1 The One Ring\n1 Necromancy\n1 Invented Relic\n2 Sol Ring\n10 Swamp\n1 Small Thing\n1 Other Small Thing\n1 Smal Thing';
const deck = newDeck('Test', read(LIST), 'd1'), card = name => deck.cards.find(one => one.name === name);
const view = (more, all = [deck]) => deckModel(guide, all, deck, more), row = name => [...view().rows, ...view({ small: true }).small.rows].find(one => one.name === name);

// A new deck: basic lands count as owned, everything else is to buy, dearest first, small cards behind one line.
assert.equal(card('Swamp').own, true);
assert.deepEqual(view().rows.map(one => one.name), ['The One Ring', 'Demonic Tutor', 'Necromancy', 'Invented Relic', 'Sol Ring']);
assert.deepEqual([view().total, view().count, row('Sol Ring').price], ['€129.70', 8, '€3.00']);
assert.deepEqual([view().small.title, view().small.text, view().small.all, view().small.rows], ['12 cards under €1', '€0.70 for the ones to buy', true, []]);
assert.deepEqual(view().unknown, [{ qty: 1, text: 'Smal Thing' }]);
// The recommended card is named with its price and has its camera; the others say nothing.
assert.deepEqual([row('Demonic Tutor').text, row('Demonic Tutor').camera], ['Try Wishclaw Talisman for €2.00', { name: 'Wishclaw Talisman', productId: '2' }]);
assert.deepEqual(['The One Ring', 'Invented Relic', 'Necromancy'].map(name => [row(name).text, row(name).camera]), [['', null], ['', null], ['', null]]);
assert.match(view().notes[0].text, /^KAIKATA knows a cheaper card to try first for 1 card\.$/);

// The question about one card.
const choice = name => choiceModel(guide, deck, card(name));
assert.deepEqual(choice('Demonic Tutor').options.map(one => [one.value, one.price, one.camera?.productId]), [['buy', '€40.00', undefined], [`try-${id('Wishclaw Talisman')}`, '€2.00', '2'], [`try-${id('Diabolic Tutor')}`, '€0.20', '3'], ...(PROXIES ? [['proxy', '€0.00', undefined]] : []), ['own', '', undefined]]);
assert.equal(choice('Demonic Tutor').picked, '', 'nothing is chosen yet, and the text says that it will be bought');
assert.match(choice('Demonic Tutor').options[0].text, /on your shopping list unless/);
assert.equal(choice('The One Ring').tip.strong, 'Nothing cheaper comes close.');
assert.match(choice('Necromancy').tip.text, /more than half as much today/);
assert.match(choice('Invented Relic').tip.text, /not looked for/);
assert.match(choice('Sol Ring').tip.text, /mostly from €10/);
assert.equal(choice('The One Ring').similar, 'https://edhrec.com/cards/the-one-ring');

// Try first: the cheap card is on the list, the original comes back after the test.
choose(card('Demonic Tutor'), 'try', { id: id('Wishclaw Talisman'), name: 'Wishclaw Talisman' });
assert.deepEqual([row('Demonic Tutor').text, row('Demonic Tutor').price, row('Demonic Tutor').before, view().total], ['First Wishclaw Talisman', '€2.00', '€40.00', '€91.70']);
assert.deepEqual(view().notes[0], { tone: 'good', glyph: 'check', strong: '€38.00 less for now', text: 'because you test 1 card first.' });
assert.equal(choice('Demonic Tutor').say, 'You spend €38.00 less for now. If you buy the original later, the test has cost you €2.00.');
const shopping = shoppingModel(guide, deck);
assert.equal(shopping.parts[0], '1 The One Ring\n1 Wishclaw Talisman\n1 Necromancy\n1 Invented Relic\n2 Sol Ring\n1 Other Small Thing\n1 Small Thing');
assert.deepEqual(shopping.swaps, [{ id: id('Demonic Tutor'), name: 'Wishclaw Talisman', instead: 'Demonic Tutor', camera: { name: 'Wishclaw Talisman', productId: '2' } }]);
// An own pick, also twice for two cards: one line with both.
const beater = finder.find('Cheap Beater');
choose(card('Invented Relic'), 'try', beater); choose(card('Necromancy'), 'try', beater);
assert.match(shoppingModel(guide, deck).parts[0], /^2 Cheap Beater$/m);
assert.equal(choice('Invented Relic').options.find(one => one.value === `try-${beater.id}`).text, 'Your own pick.');
assert.equal(choice('Invented Relic').tip, null);
buyOriginal(card('Necromancy')); buyOriginal(card('Invented Relic'));
assert.equal(row('Necromancy').text, 'You decided to buy it');
if (PROXIES) {
  choose(card('The One Ring'), 'proxy');
  assert.doesNotMatch(shoppingModel(guide, deck).parts[0], /One Ring/);
  assert.deepEqual([row('The One Ring').price, row('The One Ring').before], ['€0.00', '€60.00']);
}
assert.equal(nextCard(guide, deck, id('Demonic Tutor')).name, 'Necromancy');

// A tick takes the row out of "To buy" only with the next filter.
setOwn(card('Invented Relic'), true);
const names = more => view(more).rows.map(one => one.name);
assert.ok(names({ filter: 'buy', sticky: new Set([id('Invented Relic')]) }).includes('Invented Relic'));
assert.ok(!names({ filter: 'buy' }).includes('Invented Relic') && names({ filter: 'own' }).includes('Invented Relic'));

// Pasted again: choices stay, numbers follow the list, cards that are gone leave.
const again = repasted(deck, read('1 Demonic Tutor\n3 Sol Ring\n1 Invented Relic\n1 Cheap Beater'));
assert.deepEqual(again.cards.map(one => [one.name, one.qty, one.own, one.plan]), [['Demonic Tutor', 1, false, 'try'], ['Sol Ring', 3, false, 'buy'], ['Invented Relic', 1, true, 'buy'], ['Cheap Beater', 1, false, 'buy']]);
const inDeck = newDeck('x', read('1 Demonic Tutor\n1 Wishclaw Talisman\n1 Diabolic Tutor'), 'x');
assert.match(choiceModel(guide, inDeck, inDeck.cards[0]).tip.text, /already in this deck/);

// Bought: cards to buy are owned, the cheap one waits for the answer.
markBought(deck);
assert.deepEqual([view().total, view().count, card('Necromancy').own, card('Demonic Tutor').own], ['€0.00', 0, true, false]);
const test = view({ filter: 'test' }).tests.find(one => one.name === 'Demonic Tutor');
assert.deepEqual([test.asks, test.now.camera.productId, test.camera.productId], [true, '2', '1']);
assert.equal(row('Demonic Tutor').text, 'Testing Wishclaw Talisman');
stayWith(card('Demonic Tutor'));
assert.deepEqual([row('Demonic Tutor').text, view({ filter: 'test' }).tests.length], ['Staying with Wishclaw Talisman', PROXIES ? 1 : 0]);
buyOriginal(card('Demonic Tutor'));
assert.deepEqual([view().total, view().count], ['€40.00', 1], 'the original is on the list after all');
const other = newDeck('Other', read('1 Necromancy'), 'd2');
assert.equal(deckModel(guide, [other, deck], other).rows[0].text, 'You own it in Test');

// Without a price the total says what it leaves out. 150 lines per wants list.
const odd = newDeck('Odd', read('1 Unpriced Oddity\n1 Sol Ring'), 'd3'), oddView = deckModel(guide, [odd], odd);
assert.deepEqual([oddView.total, oddView.rows.at(-1).price, oddView.notes.at(-1).strong], ['€1.50', 'No price', '1 card without a price today.']);
const many = { ...odd, cards: Array.from({ length: 151 }, (_, index) => ({ ...odd.cards[0], id: `n${index}`, name: `Card ${index}` })) };
assert.deepEqual(shoppingModel(guide, many).parts.map(part => part.split('\n').length), [150, 1]);

// Storage: the same after a restart, and nothing broken comes back.
assert.deepEqual(restoreDecks(JSON.parse(JSON.stringify({ schemaVersion: 1, decks: [deck, other] }))), [deck, other]);
assert.deepEqual([restoreDecks(null), restoreDecks({ schemaVersion: 2, decks: [deck] }), restoreDecks({ schemaVersion: 1, decks: [null, { id: 'x' }, { id: 'y', name: 'Y', cards: [null, { id: '1' }, { id: '1', name: 'A', qty: -2, plan: 'try' }] }] })[0].cards],
  [[], [], [{ id: '1', name: 'A', qty: 1, own: false, plan: 'buy', alt: null, decided: false, got: false, stay: false }]]);
assert.deepEqual([decksStatus([]), decksStatus([deck, other]), decksStatus([{ ...deck, cards: [] }])], ['Paste a deck and see what it costs', '2 decks with cards to buy', '1 deck']);
assert.equal(listModel(guide, [other])[0].text, '1 card to buy');
assert.deepEqual(readModel(read(LIST)).lines.map(one => one.strong), ['18 cards understood.', '1 line not understood:']);

// The screens: from the pasted list to the shopping list, and again after a restart.
{
  const { Node } = fakeDocument(), stored = {}, said = [];
  Node.prototype.select = () => {};
  let opened = null, copied = '', shows = 0;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async text => { copied = text; } } } });
  const start = async () => {
    const root = new Node('section');
    const screens = initDecks({ host: { storage: { get: async () => structuredClone(stored), set: async values => { Object.assign(stored, structuredClone(values)); } } }, view: root, toast: (text, undo) => said.push([text, undo]),
      prices: { open() {} }, openCard: (...values) => { opened = values; }, openWatch() {}, show: () => { shows += 1; }, wantsAddress: () => 'https://www.cardmarket.com/en/Magic/Wants' });
    await screens.ready;
    return { root, screens };
  };
  const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve)); };
  let { root, screens } = await start();
  const key = name => root.all().find(node => node.dataset.key === name), press = async node => { assert.ok(node, 'the button is there'); await node.fire('click'); await settle(); };
  const main = () => root.querySelectorAll('button').filter(node => node.className === 'btn btn-primary').at(-1), heading = () => root.querySelector('h2').text;
  screens.open();
  assert.match(root.text, /KAIKATA needs the daily prices/);
  screens.update(guide); screens.open();
  assert.equal(heading(), 'Add a deck', 'no deck yet: straight to the form');
  assert.equal(main().disabled, true);
  const area = root.querySelectorAll('textarea')[0];
  area.value = LIST; await area.fire('input');
  assert.match(root.text, /18 cards understood\. Commander: Demonic Tutor.*1 line not understood: Smal Thing/);
  await press(main());
  assert.equal(heading(), 'Demonic Tutor', 'named after its commander');
  assert.match(root.text, /€129\.70.*Try Wishclaw Talisman for €2\.00/);
  const cam = key(`pic-try-${id('Demonic Tutor')}`);
  assert.deepEqual([cam.dataset.pic, cam.getAttribute('aria-label'), cam.parent.tagName], ['2', 'Show picture of Wishclaw Talisman', 'DIV'], 'the camera is no part of another button');
  const own = key(`pic-own-${id('Demonic Tutor')}`);
  assert.deepEqual([own.dataset.pic, own.getAttribute('aria-label'), own.parent.className], ['1', 'Show picture of Demonic Tutor', 'd-row'], 'the deck card has its own camera');
  // An unknown line: a wrong name says so, the right one becomes a card.
  await press(key('fix-0')); assert.match(said.at(-1)[0], /No card with this name/);
  key('fix-Smal Thing').value = 'Cheap Beater'; await press(key('fix-0'));
  assert.match(root.text, /Cheap Beater€3\.00/); assert.equal(key('fix-0'), undefined);
  said.at(-1)[1](); await settle();
  assert.ok(key('fix-0'), 'Undo');
  await press(key('leave-out'));
  // The card opens with the question on top.
  await press(key(`card-${id('Demonic Tutor')}`));
  const [target, back, beside] = opened;
  assert.deepEqual([target, beside.model().next], [{ metacardId: id('Demonic Tutor'), name: 'Demonic Tutor' }, 'Necromancy']);
  const block = new Node('div'); block.append(...beside.nodes(beside.model(), () => {}));
  assert.equal(block.querySelectorAll('button').filter(node => node.className === 'cam').length, 2, 'a camera at both cheaper cards');
  await block.all().find(node => node.value === `try-${id('Wishclaw Talisman')}`).fire('change'); await settle();
  back(); await settle();
  assert.ok(shows > 2);
  assert.match(root.text, /€91\.70.*€38\.00 less for now.*First Wishclaw Talisman/);
  await press(main());
  assert.match(root.text, /Shopping list.*To try firstWishclaw Talisman instead of Demonic Tutor/);
  await press(key('copy-0'));
  assert.match(copied, /^1 The One Ring\n1 Wishclaw Talisman\n/);
  await press(main());
  assert.match(root.text, /NowWishclaw Talisman.*OriginalDemonic Tutor.*How did it play\?/);
  ({ root, screens } = await start());
  screens.update(guide);
  assert.equal(screens.status(), '1 deck');
  screens.open();
  assert.match(root.text, /Demonic TutorNothing left to buy, 1 to test/);
  await press(key(`deck-${stored[DECKS_KEY].decks[0].id}`)); await press(key('delete'));
  assert.deepEqual(stored[DECKS_KEY].decks, []);
  said.at(-1)[1](); await settle();
  assert.equal(stored[DECKS_KEY].decks.length, 1);
}
console.log('✓ My decks: figures, choices, shopping list, storage, screens');
