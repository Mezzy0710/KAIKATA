// Why a card costs what it costs, from facts only: who plays it, how it was sold, and what cards sold the same way
// cost. Pure. Print runs are not public, so a small supply is only ever concluded from how a card was sold, and when
// the facts do not explain a price, that is what the answer says. No advice.
import { lookupFor, guidePrices, playable } from './price-hit.mjs';
import { roleFact } from './card-roles.mjs';
import { panelMoney } from './panel-view.mjs?v=20261231a1';

const TOP_RANK = 500, STRONG_RANK = 3000, KNOWN_RANK = 8000; // Commander: one of the most played, played a lot, played
const STRONG_SHARE = 5;         // of 100 tournament decks of a format
const CHEAP = 5;                // € below which nothing needs explaining
const VERSION_FACTOR = 1.5;     // from here on the price is about the version, not the card
const FAR = 3;                  // times the typical price of the cards compared with
const DEAR_TYPICAL = 10;        // €: when even the typical card costs this, the supply is small
const OLD_YEARS = 10;
const MAX_PEERS_ASKED = 75;      // Scryfall answers about this many cards in one question

const NUMBERS = ['no', 'one', 'two', 'three'];
const RARITIES = { common: 'commons', uncommon: 'uncommons', rare: 'rares', mythic: 'mythic rares' };
const month = day => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const inBoosters = way => way.kind === 'booster' || way.kind === 'collector';
const upper = text => text[0].toUpperCase() + text.slice(1);

// "Secret Lair Drop Ghost of Tsushima Foil" is “Ghost of Tsushima”: the foil and the non-foil are one product to a reader.
export const productName = name => name.replace(/^Secret Lair (Drop |Commander Deck |Bundle )?(Secret Lair )?(x )?/, '').replace(/ (Rainbow |Galaxy |Confetti |Etched )?Foil( Edition)?$/, '').trim() || name;
function nounOf({ kind }, name) {
  if (kind === 'deck') return /Commander Deck/.test(name) ? 'Commander deck' : 'ready-made deck';
  return { secretlair: 'Secret Lair', bundle: 'bundle', box: 'special box', kit: 'kit', promo: 'promo pack' }[kind];
}

// The products of both finishes in words: "one Secret Lair", "two special products".
function placeOf(ways) {
  const found = new Map(ways.flatMap(way => way.products.map(product => [productName(product.name), nounOf(way, product.name)])));
  const nouns = [...new Set(found.values())];
  if (found.size === 1) return `one ${nouns[0]}`;
  const many = ways.some(way => way.products.length > 3) || !NUMBERS[found.size] ? 'several' : NUMBERS[found.size];
  return `${many} ${nouns.length === 1 ? `${nouns[0]}s` : 'special products'}`;
}

function demandOf(card, played) {
  const { rank } = card, best = played?.formats[0];
  const tournament = best && Math.round(best.share) >= STRONG_SHARE ? best : null;
  const commander = card.banned || !rank ? 'none' : rank <= TOP_RANK ? 'top' : rank <= STRONG_RANK ? 'strong' : rank <= KNOWN_RANK ? 'some' : 'none';
  return { commander, tournament, strong: Boolean(tournament) || commander === 'top' || commander === 'strong' };
}

// The cards to compare with, each with its cheapest printing sold that way: [{ card, price }].
function peerCards(guide, way, foil) {
  const lookup = lookupFor(guide), cards = new Map(), { ids = [], inKind = null } = way?.peers || {};
  for (const id of ids) {
    const row = lookup?.productFor(id), price = Number(row?.[foil ? 'trend-foil' : 'trend']) || 0;
    if (!(price > 0)) continue;
    const card = String(row.idMetacard), known = cards.get(card);
    if (known) known.price = Math.min(known.price, price);
    else if (!inKind || playable(guide, card).every(one => inKind.has(Number(one.idProduct)))) cards.set(card, { card, price });
  }
  return [...cards.values()];
}

// The cards (metacard IDs) whose Commander ranks the answer needs: those that, like this one, were never in boosters.
function peersToRank(guide, sold, productId) {
  const cards = [...new Set(['nonfoil', 'foil'].flatMap(finish => {
    const way = sold?.[productId]?.[finish];
    return way?.only ? peerCards(guide, way, finish === 'foil').map(one => one.card) : [];
  }))];
  return cards.length > 1 && cards.length <= MAX_PEERS_ASKED ? cards : [];
}

const median = sorted => (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2);

// What the cards sold the same way cost, and how many of them are played more. ranks: { [metacardId]: rank } or null.
function comparisonOf({ guide, way, foil, price, metacardId, ranks, rank }) {
  if (!way) return null;
  let cards = peerCards(guide, way, foil);
  const enough = ranks && rank && cards.filter(one => ranks[one.card]).length >= cards.length / 2;
  // Secret Lairs also hold jokes, stickers and cards nobody may play: they would only lower the typical price.
  if (enough && way.peers.scope === 'kind') cards = cards.filter(one => ranks[one.card] || one.card === String(metacardId));
  const others = cards.filter(one => one.card !== String(metacardId));
  if (others.length < 4) return null;
  const typical = median(cards.map(one => one.price).sort((a, b) => a - b));
  const known = enough ? others.filter(one => ranks[one.card]) : [], more = known.filter(one => ranks[one.card] < rank);
  return {
    scope: way.peers.scope, count: others.length + 1, typical, ratio: price / typical, few: others.filter(one => one.price > price).length <= others.length * 0.1,
    ranked: known.length > 0 && known.length >= others.length * 0.8, more: more.length, moreAndCheaper: more.filter(one => one.price < price).length
  };
}

function compareTitle(way, count) {
  if (way.peers.scope === 'boosters') return `${count} ${RARITIES[way.rarity] || 'cards'} from the same ${way.kind === 'collector' ? 'collector boosters' : 'boosters'}${way.special ? ', also a special version' : ''}`;
  if (way.peers.scope === 'kind') return `${count} cards that were only sold in ${way.kind === 'secretlair' ? 'Secret Lairs' : 'products like this'}`;
  if (new Set(way.products.map(one => productName(one.name))).size > 1) return `${count} cards from the same products`;
  const noun = nounOf(way, way.products[0].name);
  return `${count} cards from the same ${noun}${way.only ? ' that were never in boosters' : ''}`;
}

function compareText(way, found, demand) {
  const { typical, ratio, ranked, more, moreAndCheaper } = found;
  if (ratio < 0.8) return 'This card costs less than most of them.';
  if (ratio < VERSION_FACTOR) return 'This card costs about as much as the others.';
  if (way.peers.scope === 'boosters') {
    if (typical >= DEAR_TYPICAL) return `Most of them are expensive, which points to a small supply.${ratio < FAR ? '' : demand.strong ? ' This one is also wanted more than most cards.' : ' Why this one costs far more than the others, our facts don’t show.'}`;
    if (ratio < FAR) return 'This card costs more than most of them.';
    return demand.strong ? 'Same boosters, same rarity, so about as hard to get. The higher price points to demand.' : 'Same boosters, same rarity, so about as hard to get. Why this one costs more, our facts don’t show.';
  }
  const most = ranked && more === 0 ? 'This one is in more Commander decks than any of them, which points to demand.' : '';
  if (way.peers.scope === 'product') {
    const start = 'The others were just as hard to get, so the small supply is only part of the reason.';
    return `${start} ${most || (demand.strong ? 'The other part is most likely demand.' : 'What the other part is, our facts don’t show.')}`;
  }
  if (most) return most;
  if (!ranked || !moreAndCheaper) return 'What sets this one apart, our facts don’t show.';
  const all = more === moreAndCheaper ? (more === 1 ? 'it costs' : more === 2 ? 'both cost' : `all ${more} cost`) : `${moreAndCheaper} of those cost`;
  return `${more} of them ${more === 1 ? 'is' : 'are'} in more Commander decks, and ${all} less. So play is not the whole reason. Either more people want this card than these figures show, or fewer copies were sold.`;
}

// The short answer at the top. Every sentence must make sense without the facts below it.
function answerOf({ price, cheapest, card, demand, place, collectorOnly, found, mostPlayed, year }) {
  const { commander, tournament } = demand, sets = card.sets.length;
  const last = Number(card.sets.at(-1)?.day.slice(0, 4)) || year, old = sets > 0 && year - last >= OLD_YEARS;
  if (cheapest && price >= cheapest * VERSION_FACTOR && price - cheapest >= 2) return `You pay for this version. The same card starts at ${panelMoney(cheapest)}.`;
  const played = commander === 'top' ? 'one of the most played Commander cards' : commander === 'strong' ? 'played a lot in Commander' : tournament ? 'played in many tournament decks' : '';
  if (price < CHEAP) return played ? `It is cheap, although it is ${played}.` : 'It is cheap, and not many decks play it.';
  if (place) {
    const start = `Only sold in ${place}`;
    if (mostPlayed) return `${start}, and more Commander decks play it than any other card ${found.scope === 'kind' ? 'that was only sold like that' : 'from there'}.`;
    if (played) return `${start}. It is also ${played}.`;
    if (found?.ranked && found.ratio >= 2 && found.moreAndCheaper) return `${start}. ${found.few ? 'Few such cards cost this much' : 'Most such cards are cheaper'}, and Commander play explains only part of it.`;
    return `${start}, never in boosters. We found no other clear reason.`;
  }
  if (card.reserved) return demand.strong ? 'It can never be printed again, and many players want it.' : 'It can never be printed again. Not many decks play it.';
  if (collectorOnly) return `Only sold in collector boosters, never in normal ones${played ? `, and ${played}` : ''}.`;
  if (old) return demand.strong ? `Many players want it, and it was last printed in ${last}.` : `Old, and ${sets === 1 ? 'never printed again' : `last printed in ${last}`}. Not many decks play it.`;
  if (tournament && commander !== 'top' && commander !== 'strong') return `A tournament card: ${Math.round(tournament.share)} of 100 ${tournament.name} decks play it.`;
  if (tournament) return 'Wanted in Commander and in tournaments.';
  if (played) return `${upper(played.replace(/^played/, 'It is played'))}.${sets >= 4 ? ` Printing it in ${sets} sets has not made it cheap.` : ''}`;
  if (card.banned) return 'It is banned in Commander, and our facts don’t explain this price.';
  return commander === 'some' ? 'Commander players use it, but that alone doesn’t explain this price.' : 'Our facts don’t explain this price.';
}

function soldText(ways) {
  if (!ways.length) return { value: 'Not known', text: 'Our list doesn’t say how this version was sold. That is mostly so for event promos.' };
  if (ways.some(way => way.kind === 'booster')) return { value: 'Normal boosters', text: 'The usual way to get a card.' };
  if (ways.some(way => way.kind === 'collector')) return { value: 'Collector boosters', text: 'This version was never in normal boosters.' };
  const where = ({ products }) => `${products.slice(0, 3).map(one => `“${productName(one.name)}”`).join(', ')}${products.length > 3 ? ' and others' : ''}, ${month(products[0].day)}.${products[0].pick ? ` Each one holds only 1 of ${products[0].pick} such cards.` : ''}`;
  const names = new Set(ways.map(way => way.products.map(one => productName(one.name)).join()));
  const text = names.size === 1 ? where(ways[0]) : ways.map(way => `The ${way.finish === 'foil' ? 'foil' : 'non-foil'} is only in ${where(way)}`).join(' ');
  return { value: upper(placeOf(ways).replace(/^several /, '')), text: `${text} ${ways.every(way => way.only) ? 'Never in boosters.' : 'Other versions of this card were sold elsewhere.'}` };
}

// What the card does, only where such cards clearly cost more and this one is not cheap itself: on a cheap card the
// line would read like advice to buy it. It is an average and part of the demand, never a reason of its own.
function doesText(card, cheapest) {
  const fact = cheapest >= CHEAP && Number.isFinite(cheapest) ? roleFact(card.does) : null;
  return fact && {
    value: upper(fact.text), text: `Cards that do this cost about ${fact.times} times as much as similar cards.`,
    note: 'This is an average. Similar means the same rarity, age, mana cost and number of sets. Such cards are also played more, so it is part of the same demand, not an extra reason.'
  };
}

/**
 * card: the answer of card-facts.mjs. played: playedIn() or null. sold: soldAbout() of all printings, or null while the
 * file is not there. ranks: { [metacardId]: Commander rank } of the cards in `ask`; null = Scryfall did not answer,
 * where one is missing, `ask` names them and there is no answer yet.
 * Returns { answer, sold: { value, text }, does: { value, text, note } or null, compare, ask }, or null without a price or without the file.
 */
export function whyPrice({ guide, metacardId, productId, finish, price, card, played, sold, ranks, year }) {
  if (!sold || !(price > 0)) return null;
  const own = Object.entries(sold[productId] || {}).filter(([, way]) => way).map(([key, way]) => ({ ...way, finish: key }));
  const way = own.find(one => one.finish === finish) || null;
  const cheapest = Math.min(...[false, true].map(foil => guidePrices(guide, { metacardId }, foil).trend).filter(one => one > 0));
  const about = { sold: soldText(own.some(inBoosters) && way ? [way] : own), does: doesText(card, cheapest) };
  const needed = price >= CHEAP && card.rank && ranks !== null ? peersToRank(guide, sold, productId) : [];
  const ask = needed.every(id => ranks?.[id] !== undefined) ? [] : needed;
  if (ask.length) return { ...about, answer: '', compare: null, ask };
  const compare = one => comparisonOf({ guide, way: one, foil: one?.finish === 'foil', price, metacardId, ranks, rank: card.rank });
  const found = price >= CHEAP ? compare(way) : null, demand = demandOf(card, played);
  const mostPlayed = Boolean(found) && own.every(one => { const its = compare(one); return its?.ranked && its.more === 0; });
  const everywhere = playable(guide, metacardId).flatMap(row => Object.values(sold[row.idProduct] || {})).filter(Boolean);
  const share = part => Math.max(1, Math.round(part / Math.max(price, found.typical) * 100));
  return {
    ...about, ask: [],
    answer: answerOf({
      price, cheapest: Number.isFinite(cheapest) ? cheapest : null, card, demand, found, mostPlayed, year,
      place: everywhere.length && everywhere.every(one => one.only) ? placeOf(everywhere) : '',
      collectorOnly: everywhere.some(one => one.kind === 'collector') && !everywhere.some(one => one.kind === 'booster')
    }),
    compare: found && {
      title: compareTitle(way, found.count), text: compareText(way, found, demand),
      rows: [['This card', price], ['Typical', found.typical]].map(([name, amount]) => ({ name, value: panelMoney(amount), width: share(amount) }))
    }
  };
}
