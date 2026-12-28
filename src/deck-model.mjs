// "My decks": what is stored, what a press changes, and what each screen says. Pure: no DOM, no storage, no requests.
import { cheaperCards, priceOf } from './cheaper-cards.mjs';
import { guidePrices } from './price-hit.mjs';
import { isBasic } from './deck-list.mjs';

// An own key: the panel's saved state is dropped without a cart, and a deck needs none.
export const DECKS_KEY = 'kaikataDecksV1'; // { schemaVersion: 1, decks }
// The choice "Test it with a proxy". Set it to false to take it out everywhere; stored ones then count as "buy".
export const PROXIES = true;
export const LINES_PER_LIST = 150; // Cardmarket's limit for one wants list
const SMALL_EUR = 1;               // cards below stand behind one line

const money = value => `€${value.toFixed(2)}`;
const many = (number, one, more = `${one}s`) => `${number} ${number === 1 ? one : more}`;

// ── what is stored ────────────────────────────────────────────────────────────────────────
// A card: { id (Cardmarket's metacard), name, qty, own, plan: buy | try | proxy, alt: { id, name } | null,
//   decided: the user chose, got: bought, waits for the test, stay: the cheap one is good enough }.
const newCard = ({ id, name, qty }) => ({ id: String(id), name, qty, own: isBasic(name), plan: 'buy', alt: null, decided: false, got: false, stay: false });
export const newDeck = (name, read, id) => ({ id, name, commander: read.commander, unknown: read.unknown, cards: read.cards.map(newCard) });

/** The same deck pasted again: ticks and choices stay for every card that is still in it. */
export function repasted(deck, read) {
  const before = new Map(deck.cards.map(card => [card.id, card]));
  return { ...deck, commander: read.commander, unknown: read.unknown, cards: read.cards.map(card => (before.has(card.id) ? { ...before.get(card.id), qty: card.qty } : newCard(card))) };
}

const text = value => (typeof value === 'string' ? value : '');
const amount = value => (Number.isInteger(value) && value > 0 ? value : 1);
const cardFrom = one => {
  const alt = one.alt && text(one.alt.id) && text(one.alt.name) ? { id: one.alt.id, name: one.alt.name } : null;
  const plan = one.plan === 'try' && alt ? 'try' : one.plan === 'proxy' && PROXIES ? 'proxy' : 'buy';
  return { id: one.id, name: one.name, qty: amount(one.qty), own: one.own === true, plan, alt: plan === 'try' ? alt : null, decided: one.decided === true && plan === one.plan, got: one.got === true && plan !== 'buy', stay: one.stay === true };
};
/** Stored decks, whatever is in the storage: what cannot be used is left out. */
export function restoreDecks(stored) {
  if (stored?.schemaVersion !== 1 || !Array.isArray(stored.decks)) return [];
  return stored.decks.filter(deck => deck && text(deck.id) && Array.isArray(deck.cards)).map(deck => ({
    id: deck.id, name: text(deck.name) || 'Deck', commander: (Array.isArray(deck.commander) ? deck.commander : []).filter(text),
    unknown: (Array.isArray(deck.unknown) ? deck.unknown : []).filter(one => text(one?.text)).map(one => ({ qty: amount(one.qty), text: one.text })),
    cards: deck.cards.filter(one => one && text(one.id) && text(one.name)).map(cardFrom)
  }));
}

// ── presses ───────────────────────────────────────────────────────────────────────────────
export const setOwn = (card, own) => Object.assign(card, { own, stay: false, got: own && card.got });
/** choice: "buy", "try", "proxy" or "own". alt: the card to try first. */
export const choose = (card, choice, alt = null) => Object.assign(card, { decided: true, got: false, stay: false, own: choice === 'own' }, choice === 'own' ? {} : { plan: choice, alt: choice === 'try' ? alt : null });
export const buyOriginal = card => choose(card, 'buy');
export const stayWith = card => Object.assign(card, { own: true, stay: true });
/** After the order: bought cards are the user's, cards to try wait for their test. */
export function markBought(deck) {
  for (const card of deck.cards.filter(toBuy)) Object.assign(card, card.plan === 'buy' ? { own: true } : { got: true });
}
/** A line that was not understood becomes a card, or more copies of one that is there. */
export function addCard(deck, found, qty) {
  const there = deck.cards.find(card => card.id === found.id);
  if (there) there.qty += qty; else deck.cards.push(newCard({ ...found, qty }));
}

// ── figures ───────────────────────────────────────────────────────────────────────────────
export const toBuy = card => !card.own && !card.got && card.plan !== 'proxy';
export const toTest = card => !card.own && card.plan !== 'buy';
const open = card => !card.own && !card.got;
const copies = cards => cards.reduce((sum, card) => sum + card.qty, 0);

const known = new WeakMap(); // guide → prices already asked: a deck asks for the same 100 with every press
function priceIn(guide, id) {
  if (!known.has(guide)) known.set(guide, new Map());
  const prices = known.get(guide);
  if (!prices.has(id)) prices.set(id, priceOf(guide, id));
  return prices.get(id);
}
const worth = (guide, card) => (priceIn(guide, card.id) ?? 0) * card.qty;
const costNow = (guide, card) => (!toBuy(card) ? 0 : card.plan === 'try' ? (priceIn(guide, card.alt.id) ?? 0) * card.qty : worth(guide, card));
const dearestFirst = (guide, deck) => [...deck.cards].sort((a, b) => worth(guide, b) - worth(guide, a) || a.name.localeCompare(b.name));
const totalOf = (guide, deck) => deck.cards.reduce((sum, card) => sum + costNow(guide, card), 0);
const shown = price => (price === null ? 'No price' : money(price));

/** The camera of a card: the version its price is from. */
const cameraFor = (guide, { id, name }) => ({ name, productId: guidePrices(guide, { metacardId: id }).productId || guidePrices(guide, { metacardId: id }, true).productId });

// Colors the deck surely has, by its basic lands. The price list knows no colors.
const LANDS = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
const hasColors = (deck, needs) => [...needs].every(color => deck.cards.some(card => isBasic(card.name) && card.name.endsWith(LANDS[color])));

/** Cheaper cards to try first: { state, cards, first }. first: the one a row may name without a word on what it does worse. */
export function tryFirst(guide, deck, card) {
  const found = isBasic(card.name) ? null : cheaperCards(guide, { metacardId: card.id, name: card.name });
  const cards = found?.state === 'cards' ? found.cards.filter(one => !deck.cards.some(other => other.id === one.metacardId)) : [];
  return {
    state: !found ? 'cheap' : found.state === 'cards' && !cards.length ? 'there' : found.state,
    cards: cards.map(one => ({ id: one.metacardId, name: one.name, worse: one.worse, price: one.price })),
    first: cards.filter(one => hasColors(deck, one.needs)).map(one => ({ id: one.metacardId, name: one.name, price: one.price }))[0] ?? null
  };
}

// ── screens ───────────────────────────────────────────────────────────────────────────────
export const decksStatus = decks => {
  const left = decks.filter(deck => deck.cards.some(toBuy)).length;
  return left ? `${many(left, 'deck')} with cards to buy` : decks.length ? many(decks.length, 'deck') : 'Paste a deck and see what it costs';
};

export const listModel = (guide, decks) => decks.map(deck => {
  const left = copies(deck.cards.filter(toBuy)), tests = deck.cards.filter(toTest).length;
  return { id: deck.id, name: deck.name, text: `${left ? `${many(left, 'card')} to buy` : 'Nothing left to buy'}${tests ? `, ${tests} to test` : ''}`, total: left ? money(totalOf(guide, deck)) : '' };
});

/** What the pasted text gave, while the user is still on that screen. */
export function readModel(read) {
  const all = copies(read.cards), lines = read.unknown.length;
  return {
    ready: all > 0,
    lines: [
      all > 0 && { tone: 'good', glyph: 'check', strong: `${many(all, 'card')} understood${read.commander.length ? '.' : ''}`, text: read.commander.length ? `Commander: ${read.commander.join(' and ')}` : '' },
      read.left > 0 && { tone: '', glyph: 'info', strong: '', text: `${many(read.left, 'card')} from the maybeboard or sideboard, or tokens, left out` },
      lines > 0 && { tone: 'warn', glyph: 'alert', strong: `${many(lines, 'line')} not understood:`, text: `${read.unknown.slice(0, 3).map(one => one.text).join(', ')}${lines > 3 ? ' …' : ''}. You can fix ${lines === 1 ? 'it' : 'them'} on the next screen.` }
    ].filter(Boolean)
  };
}

function rowModel(guide, decks, deck, card) {
  const price = priceIn(guide, card.id), full = price === null ? null : price * card.qty;
  const row = { id: card.id, name: card.name, qty: card.qty, own: card.own, price: shown(full), before: '', glyph: '', tone: '', text: '', camera: null };
  const swap = (glyph, words, tone = '') => Object.assign(row, { glyph, text: words, tone }, card.alt && { camera: cameraFor(guide, card.alt), price: shown(priceIn(guide, card.alt.id) === null ? null : priceIn(guide, card.alt.id) * card.qty), before: shown(full) });
  if (card.stay) return swap('check', card.alt ? `Staying with ${card.alt.name}` : 'You don’t need it');
  if (card.own) return Object.assign(row, { text: 'You own it' });
  if (card.plan === 'try') return swap('swap', `${card.got ? 'Testing' : 'First'} ${card.alt.name}`, 'teal');
  if (card.plan === 'proxy') return Object.assign(swap('swap', 'Testing with a proxy', 'teal'), { price: money(0), before: shown(full) });
  if (card.decided) return Object.assign(row, { glyph: 'check', text: 'You decided to buy it' });
  const { first } = tryFirst(guide, deck, card);
  if (first) return Object.assign(row, { glyph: 'swap', tone: 'teal', text: `Try ${first.name} for ${money(first.price)}`, camera: cameraFor(guide, first) });
  const other = decks.find(one => one !== deck && one.cards.some(same => same.id === card.id && same.own && !same.stay && !isBasic(same.name)));
  return other ? Object.assign(row, { text: `You own it in ${other.name}` }) : row;
}

const testModel = (guide, card) => ({
  id: card.id, name: card.name, price: shown(priceIn(guide, card.id)), camera: cameraFor(guide, card),
  now: card.alt ? { name: card.alt.name, price: shown(priceIn(guide, card.alt.id)), camera: cameraFor(guide, card.alt) } : { name: 'Proxy', price: 'Free', camera: null },
  asks: card.got || card.plan === 'proxy', stay: card.alt ? 'Stay with the cheap one' : 'I don’t need it'
});

const FILTERS = { all: () => true, buy: toBuy, test: toTest, own: card => card.own };
/**
 * filter: all, buy, test or own. sticky: ids that stay in the list although a press took them out of the filter,
 * so that no row disappears under the pointer. small: the cards under €1 are shown.
 */
export function deckModel(guide, decks, deck, { filter = 'all', sticky = new Set(), small = false } = {}) {
  const all = dearestFirst(guide, deck), left = all.filter(open), buying = all.filter(toBuy), total = totalOf(guide, deck);
  const testing = left.filter(card => card.plan !== 'buy'), less = testing.reduce((sum, card) => sum + worth(guide, card) - costNow(guide, card), 0);
  let sum = 0, half = 0;
  const costs = left.map(card => costNow(guide, card)).sort((a, b) => b - a);
  while (half < costs.length && sum < total / 2) sum += costs[half++];
  const hints = left.filter(card => card.plan === 'buy' && !card.decided && tryFirst(guide, deck, card).first).length;
  const unpriced = buying.filter(card => priceIn(guide, card.plan === 'try' ? card.alt.id : card.id) === null).length;
  const rows = filter === 'test' ? [] : all.filter(card => FILTERS[filter](card) || sticky.has(card.id));
  const isSmall = card => priceIn(guide, card.id) !== null && worth(guide, card) < SMALL_EUR, low = rows.filter(isSmall), lowOpen = low.filter(toBuy);
  const row = card => rowModel(guide, decks, deck, card);
  return {
    name: deck.name, total: money(total), count: copies(buying), filter,
    notes: [
      less > 0.005 && { tone: 'good', glyph: 'check', strong: `${money(less)} less for now`, text: `because you test ${many(testing.length, 'card')} first.` },
      total > 0 && half < left.length / 3 && { tone: '', glyph: 'info', strong: `${many(half, 'card')} ${half === 1 ? 'makes' : 'make'} up half of it.`, text: hints ? `KAIKATA knows a cheaper card to try first for ${many(hints, 'card')}.` : 'They stand at the top.' },
      unpriced > 0 && { tone: 'warn', glyph: 'alert', strong: `${many(unpriced, 'card')} without a price today.`, text: 'The total does not count them.' }
    ].filter(Boolean),
    unknown: deck.unknown,
    tabs: [['all', 'All', copies(deck.cards)], ['buy', 'To buy', copies(buying)], ['test', 'To test', deck.cards.filter(toTest).length], ['own', 'Own', copies(deck.cards.filter(card => card.own))]],
    rows: rows.filter(card => !isSmall(card)).map(row),
    small: low.length ? { open: small, title: `${many(copies(low), 'card')} under €1`, text: lowOpen.length ? `${money(lowOpen.reduce((one, card) => one + costNow(guide, card), 0))} for the ones to buy` : '', all: lowOpen.length > 1, rows: small ? low.map(row) : [] } : null,
    tests: filter === 'test' ? all.filter(toTest).map(card => testModel(guide, card)) : [],
    empty: filter === 'test' ? !deck.cards.some(toTest) : !rows.length
  };
}
/** The open cards under €1, for "I own all of these". */
export const smallCards = (guide, deck) => deck.cards.filter(card => toBuy(card) && priceIn(guide, card.id) !== null && worth(guide, card) < SMALL_EUR);

/** The list for Cardmarket's "Add Deck List": a number and Cardmarket's own name per line, in parts of 150 lines. */
export function shoppingModel(guide, deck) {
  const lines = new Map(), buying = dearestFirst(guide, deck).filter(toBuy);
  for (const card of buying) {
    const { id, name } = card.plan === 'try' ? card.alt : card, there = lines.get(id);
    lines.set(id, { name, qty: (there?.qty ?? 0) + card.qty });
  }
  const all = [...lines.values()].map(one => `${one.qty} ${one.name}`);
  return {
    total: money(totalOf(guide, deck)), count: copies(buying),
    parts: Array.from({ length: Math.ceil(all.length / LINES_PER_LIST) }, (_, part) => all.slice(part * LINES_PER_LIST, (part + 1) * LINES_PER_LIST).join('\n')),
    swaps: buying.filter(card => card.plan === 'try').map(card => ({ id: card.id, name: card.alt.name, instead: card.name, camera: cameraFor(guide, card.alt) }))
  };
}

const NO_TIP = {
  none: ['Nothing cheaper comes close.', 'KAIKATA compared this card and found no cheaper one that does the same job.'],
  dear: ['', 'The cards that do the same job cost more than half as much today, so they save too little.'],
  unchecked: ['', 'KAIKATA has not looked for cheaper cards like this one yet.'],
  cheap: ['', 'KAIKATA names cheaper cards for expensive ones, mostly from €10.'],
  there: ['', 'The cheaper cards KAIKATA knows are already in this deck.']
};
const slugOf = name => name.split(/ \/+ /)[0].normalize('NFD').replace(/[^\w\s-]/g, '').trim().toLowerCase().replace(/\s+/g, '-');

/** "What do you want to do?" for one card of a deck. */
export function choiceModel(guide, deck, card) {
  const tip = tryFirst(guide, deck, card), price = priceIn(guide, card.id), { alt } = card;
  const own = alt && !tip.cards.some(one => one.id === alt.id) ? [{ ...alt, worse: 'Your own pick.', price: priceIn(guide, alt.id) }] : [];
  const picked = card.own ? 'own' : card.plan === 'try' ? `try-${alt.id}` : card.plan === 'proxy' ? 'proxy' : card.decided ? 'buy' : '';
  const less = alt && price !== null && priceIn(guide, alt.id) !== null ? price - priceIn(guide, alt.id) : null;
  const say = picked === 'proxy' && price !== null ? `You spend ${money(price)} less for now. The deck asks you later whether you want the real one.`
    : picked.startsWith('try-') && less > 0 ? `You spend ${money(less)} less for now. If you buy the original later, the test has cost you ${money(price - less)}.` : '';
  return {
    picked, say,
    options: [
      { value: 'buy', title: 'Buy it', price: shown(price), text: picked ? '' : 'It is on your shopping list unless you choose something else.' },
      ...[...tip.cards, ...own].map(one => ({ value: `try-${one.id}`, title: `Try ${one.name} first`, price: shown(one.price), text: one.worse, camera: cameraFor(guide, one), alt: { id: one.id, name: one.name } })),
      ...(PROXIES ? [{ value: 'proxy', title: 'Test it with a proxy', price: money(0), text: 'A printed stand-in for games with friends. Not on the shopping list.' }] : []),
      { value: 'own', title: 'I own it', price: '', text: '' }
    ],
    tip: tip.cards.length || own.length ? null : { strong: NO_TIP[tip.state][0], text: NO_TIP[tip.state][1] },
    similar: `https://edhrec.com/cards/${slugOf(card.name)}`
  };
}
/** The next dearest card that is still to buy, for "Next". */
export function nextCard(guide, deck, id) {
  const all = dearestFirst(guide, deck);
  return all.slice(all.findIndex(card => card.id === id) + 1).find(card => open(card) && !isBasic(card.name)) ?? null;
}
