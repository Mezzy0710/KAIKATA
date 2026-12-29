// Cheaper cards that do the same job: the list itself, today's prices, the words, and the way there and back.
import assert from 'node:assert/strict';
import { fakeDocument } from './helpers/fake-dom.mjs';
import { compactPriceGuide } from '../src/price-guide-loader.mjs';
import { REPLACEMENTS, NOTHING, CHECKED_ON } from '../src/cheaper-cards-list.mjs';
import { cheaperCards, replacementsOf } from '../src/cheaper-cards.mjs';
import { swapModel } from '../src/panel-price-swap.mjs?v=20270101e1';
import { createGroupRanks } from '../src/group-ranks.mjs';
import { initPriceGuide } from '../src/panel-price-guide.mjs?v=20270101f1';

// The list: one or two cards each, never the card itself, a sentence for each, no card both listed and without one.
for (const [name, picks] of Object.entries(REPLACEMENTS)) {
  assert.ok(picks.length === 1 || picks.length === 2, name);
  assert.equal(new Set([name, ...picks.map(one => one[0])]).size, picks.length + 1, name);
  for (const [, worse, needs] of picks) {
    assert.equal(/fits only \w+ decks/.test(worse), Boolean(needs), `${name}: colors in the sentence and for the deck section`);
    assert.match(worse, /^[A-Z].*\.$/, `${name}: ${worse}`);
    assert.doesNotMatch(worse, /€|cheaper than|recommend|should/i, `${name}: a price or advice in "${worse}"`);
  }
  assert.ok(!NOTHING.has(name), name);
}
assert.match(CHECKED_ON, /^\d{4}-\d\d-\d\d$/);

const today = '2026-12-28', cards = [
  [1, 'Demonic Tutor', 40, 38], [2, 'Wishclaw Talisman', 2, 1.5], [3, 'Diabolic Tutor', 0.2, 0.02],
  [4, 'The One Ring', 60, 55], [5, 'Invented Relic', 12, 11], [6, 'Invented Pebble', 2, 1],
  [7, 'Necromancy', 14, 13], [8, 'Animate Dead', 7.5, 6], [9, 'Malakir Rebirth / Malakir Mire', 12, 11], [10, 'Undying Malice', 0.6, 0.3],
  [11, 'Damnation', 15, 14], [12, 'Toxic Deluge', 4, 9]
];
const guide = compactPriceGuide({
  savedAt: Date.parse(today),
  priceGuide: { createdAt: `${today}T02:00:00+0100`, priceGuides: cards.map(([idProduct, , trend, low]) => ({ idProduct, trend, low })) },
  productList: { createdAt: `${today}T02:00:00+0100`, products: cards.map(([id, name]) => ({ idProduct: id, name, idExpansion: 990000 + id, idMetacard: 500 + id })) }
});
const ask = id => cheaperCards(guide, { metacardId: String(500 + id), name: guide.names[500 + id] });
assert.deepEqual([ask(1).state, ask(1).cards.map(one => [one.metacardId, one.name, one.price])], ['cards', [['502', 'Wishclaw Talisman', 2], ['503', 'Diabolic Tutor', 0.2]]]);
assert.deepEqual([4, 5, 7].map(id => ask(id).state), ['none', 'unchecked', 'dear']);
assert.equal(ask(6), null, 'a cheap card that was not checked: nothing to say');
assert.equal(ask(9).cards[0].name, 'Undying Malice', 'Cardmarket writes both sides with one slash');
assert.ok(replacementsOf('Malakir Rebirth').length, 'or only the front');
assert.equal(ask(11).state, 'dear', 'an old trend below the lowest offer does not make a card cheap');
assert.equal(cheaperCards(null, { metacardId: '501', name: 'Demonic Tutor' }), null);

const words = (id, more) => swapModel(guide, { metacardId: String(500 + id), name: guide.names[500 + id] }, more);
assert.match(words(1).lead, /^These cards do the same job for at most half the price, and this is what they do worse:$/);
assert.match(words(9).lead, /^This card does .* what it does worse:$/);
assert.deepEqual(words(1).cards.map(one => one.rank), ['', '']);
const ranked = words(1, { ranks: { 502: 1234, 503: 0 }, rank: 20 });
assert.deepEqual(ranked.cards.map(one => one.rank), ['No. 1,234 in Commander', '']);
assert.match(ranked.note, /In Commander, Demonic Tutor is No\. 20; number 1 is played most\.$/);
assert.match(words(4).lead, /^Nothing cheaper comes close\.$/);
assert.match(words(5).lead, /^Not checked yet\.$/);
assert.match(words(7).note, /cost more than half of this one: Animate Dead \(€7\.50\)\.$/);

// Two questions at once: the second waits, so no rank is lost.
{
  const kept = {}, storage = { get: async key => kept[key], set: async (key, value) => { kept[key] = value; } };
  const ranksOf = createGroupRanks({ storage, fetchImpl: async (url, { body }) => ({ ok: true, json: async () => ({ data: JSON.parse(body).identifiers.map(({ name }) => ({ name, edhrec_rank: name.length })) }) }) });
  assert.deepEqual(await Promise.all([ranksOf({ 1: 'Aaa' }), ranksOf({ 2: 'Bbbb' })]), [{ 1: 3 }, { 2: 4 }]);
  assert.equal(Object.keys(kept.kaikataGroupRanksV1.ranks).length, 2);
}

// On the screen: a press opens the cheaper card, Back returns to the first card, then to the start.
{
  const { Node } = fakeDocument();
  const view = new Node('section'), stored = {}, posts = [];
  view.clientWidth = 360;
  globalThis.fetch = async (url, options) => {
    if (options?.body) { posts.push(JSON.parse(options.body).identifiers.map(one => one.name)); return { ok: true, json: async () => ({ data: posts.at(-1).map(name => ({ name, edhrec_rank: 77 })) }) }; }
    return { ok: true, status: 200, json: async () => ({ data: [{ name: 'Demonic Tutor', released_at: '2013-09-27', set: 'abc', set_name: 'Set ABC', oracle_id: 'o', edhrec_rank: 20, legalities: {} }], has_more: false }) };
  };
  const history = { days: [today], jumps: { rulesSince: '', jumps: [] }, cards: {} };
  const pictures = { ready: Promise.resolve(), enabled: false, setEnabled: async () => {} };
  const screens = initPriceGuide({
    host: { storage: { get: async () => stored, set: async values => { Object.assign(stored, values); } } }, view, toast() {}, pictures, show() {}, openWatch() {}, leave() {},
    prices: { status: () => ({ state: 'ready', firstDay: today, lastDay: today, missing: [], problem: '', daily: true }), historyFor: async () => history, soldFor: async () => null, update: async () => {}, open: async () => {}, setDaily: async () => {}, onChange() {} }
  });
  const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve)); };
  const press = async test => { await view.querySelectorAll('button').find(test).fire('click'); await settle(); };
  const heading = () => view.querySelector('h2').text;
  screens.update({ guide, entries: [] });
  await screens.openStart(); await settle();
  screens.openCard({ metacardId: '501', name: 'Demonic Tutor' }); await settle();
  assert.match(view.text, /Is there a cheaper card like it\?.*Wishclaw Talisman€2\.00.*It costs 1 more mana in total\..*Diabolic Tutor€0\.20It costs 4 mana instead of 2\./);
  assert.deepEqual(posts, [], 'switched off: Scryfall hears nothing');
  await press(node => node.dataset.key === 'facts-retry');
  assert.deepEqual(posts, [['Wishclaw Talisman', 'Diabolic Tutor']], 'one question for the ranks');
  assert.match(view.text, /No\. 77 in Commander.*Demonic Tutor is No\. 20/);
  const camera = view.querySelectorAll('button').find(node => node.dataset.pic === '2');
  assert.match(camera.getAttribute('aria-label'), /Wishclaw Talisman/);
  assert.ok(!view.querySelectorAll('button').find(node => node.dataset.key === 'swap-502').all().includes(camera), 'the camera is a press of its own');
  await press(node => node.dataset.key === 'swap-502');
  assert.equal(heading(), 'Wishclaw Talisman');
  assert.doesNotMatch(view.text, /Is there a cheaper card like it/);
  await press(node => node.text === 'Back');
  assert.equal(heading(), 'Demonic Tutor');
  await press(node => node.text === 'Back');
  assert.equal(heading(), 'Price Guide');
}
console.log('✓ Cheaper cards: list, prices, words, there and back');
