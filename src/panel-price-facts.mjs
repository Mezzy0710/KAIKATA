// The facts of the price view beside the price line: what a copy costs delivered, the lowest and highest
// price of 90 days, why the card costs that much, what is coming up, and the four tiles. Pure; no advice.
import { guidePrices, shortDay } from './panel-price-model.mjs?v=20270101f1';
import { calculateShippingCost, calculateTrusteeFee } from './shipping.mjs?v=20270101a1';
import { createUpcomingLookup, releaseDayFact } from './upcoming-printings.mjs';
import { hasCardFacts } from './card-facts.mjs';
import { playedIn, rotationOf } from './price-play.mjs';
import { panelMoney } from './panel-view.mjs?v=20270101a1';
import { whyPrice } from './why-price.mjs';

const RANGE_DAYS = 90;
const SELLER_COUNTRY = 'Germany';
const MIN_PRICE_FOR_EFFECT = 2; // € per copy; what a new version did to older ones was only measured from here up
const RANKED_CARDS = '32,700';  // cards with a Commander rank at Scryfall, December 2026
const FAMILIAR_RANK = 2000;     // up to here the rank says more than a tournament share

const cents = value => Math.round(value * 100);
const longDate = day => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayAndMonth = day => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const inSet = printing => (printing.setName ? ` (${printing.setName})` : '');
const ranked = rank => (rank ? `No. ${rank.toLocaleString('en-US')}` : 'No rank');

// One copy, alone in its parcel, from a German seller who asks the usual price.
export function costFact(price, shippingRecords) {
  if (!(price > 0) || !shippingRecords?.length) return null;
  const shipping = calculateShippingCost({ shippingRecords, country: SELLER_COUNTRY, cardCount: 1, orderValue: price });
  if (!shipping.ok) return null;
  const { fee } = calculateTrusteeFee({ articleValue: price, shippingMethod: shipping.method, tracked: shipping.tracked, isRegistered: shipping.isRegistered });
  return {
    total: panelMoney((cents(price) + cents(shipping.cost) + cents(fee)) / 100),
    rows: [['Usual price', price], [shipping.tracked ? 'Tracked shipping' : 'Shipping', shipping.cost], ['Trustee fee', fee]]
      .filter(([, amount]) => amount > 0).map(([label, amount]) => ({ label, amount, value: panelMoney(amount) })),
    caveat: 'The usual price is for all countries and languages, so a copy from Germany can cost more or less.'
  };
}

// days and values: the line of the chart, one price per day, today last. at: today's place, 0 to 100.
export function rangeFact(days, values) {
  const from = Math.max(0, values.length - RANGE_DAYS);
  const seen = values.map((value, index) => ({ value, day: days[index], index })).filter(one => one.index >= from && Number.isFinite(one.value));
  const today = values.at(-1);
  if (seen.length < 2 || !Number.isFinite(today)) return null;
  // Of several days with the same price the latest one is named.
  const low = seen.reduce((a, b) => (cents(b.value) <= cents(a.value) ? b : a));
  const high = seen.reduce((a, b) => (cents(b.value) >= cents(a.value) ? b : a));
  if (cents(low.value) === cents(high.value)) return null;
  const end = one => ({ value: panelMoney(one.value), day: shortDay(one.day) });
  return { since: seen[0].index > from ? shortDay(seen[0].day) : '', low: end(low), high: end(high), at: Math.round((today - low.value) / (high.value - low.value) * 100) };
}

// The usual price of both finishes; over all printings each finish has its own cheapest one.
export function finishFact(guide, metacardId, scope) {
  const price = foil => guidePrices(guide, scope === 'any' ? { metacardId } : { productId: scope }, foil).trend;
  return { nonfoil: price(false) > 0 ? panelMoney(price(false)) : 'no price', foil: price(true) > 0 ? panelMoney(price(true)) : 'no price' };
}

/** card: the answer of card-facts.mjs. `day` is the date of the event, '' when nothing is announced. */
export function newsFact({ name, productId = '', price = null, foil = false, card, now = Date.now() }) {
  const printings = createUpcomingLookup({ schemaVersion: 1, savedAt: card.savedAt, printings: card.upcoming }, { now }).printingsOf(name);
  const own = productId && printings.find(one => String(one.idProduct) === String(productId));
  // Each date and set once: languages and finishes are not other versions.
  const events = [...new Map(printings.map(one => [`${one.releasedAt}|${one.setName}`, one])).values()];
  if (!events.length) return { day: '', title: 'No new version announced', text: `Checked ${shortDay(card.savedAt)} at Scryfall. That never means none will come.` };
  const notOut = !card.sets.length && printings.find(one => one.firstPrinting);
  const first = notOut || own || events[0];
  const text = [first.setName && `${first.setName}.`, ...events.filter(one => !(one.releasedAt === first.releasedAt && one.setName === first.setName))
    .slice(0, 2).map(one => `Also on ${longDate(one.releasedAt)}${inSet(one)}.`)];
  if (notOut) text.push(releaseDayFact(price, foil));
  if (!notOut && !own && price >= MIN_PRICE_FOR_EFFECT) text.push('Older versions got about 13 % cheaper in the one set measured.');
  return { day: first.releasedAt, title: `${notOut ? 'This card' : own ? 'This version' : 'A new version'} comes out`, text: text.filter(Boolean).join(' ') };
}

export function rotationFact(rotation) {
  if (!rotation) return null;
  return rotation.leaves
    ? { day: rotation.day, title: 'Leaves Standard', text: `In ${rotation.days} ${rotation.days === 1 ? 'day' : 'days'}. We don’t know yet what that does to prices. Our test of it ends in March 2027.` }
    : { day: '', title: 'Stays in Standard', text: `Not affected on ${dayAndMonth(rotation.day)}.` };
}

// In which sets and years it came out. Promos have sets of their own.
export function printedFact(sets, year) {
  if (!sets.length) return { value: 'Not yet', text: 'It is not out yet.', years: [] };
  const years = sets.map(set => Number(set.day.slice(0, 4))), first = years[0], last = years.at(-1), newest = sets.at(-1).name;
  return {
    value: `${sets.length} ${sets.length === 1 ? 'set' : 'sets'}`,
    text: `${first === last ? first === year ? `First printed in ${first}.` : `Only in ${first}, not since then.` : `First in ${first}, last in ${last}${newest && `: ${newest}`}.`} Promos count too.`,
    years: Array.from({ length: Math.max(year, last) - first + 1 }, (_, i) => ({ year: first + i, count: years.filter(one => one === first + i).length }))
  };
}

// What the tournament files say; null before they are loaded.
export function playFact(play, oracleId) {
  const played = playedIn(play, oracleId);
  if (!played?.measured) return null;
  return {
    rows: played.formats.map(({ name, share }) => ({ name, width: Math.round(share), value: `${Math.round(share)} in 100` })),
    none: played.formats.length ? '' : `Hardly played in ${played.measured}.`,
    note: `Paper tournaments of the last 12 months.${played.unmeasured ? ` Too few published decks for ${played.unmeasured}.` : ''}`
  };
}

const TILE_WITHOUT = {
  basic: ['Basic land', 'part of nearly every set'], asking: ['Loading…', 'from Scryfall'], off: ['Not asked', 'Scryfall is switched off'],
  error: ['Unknown', 'Scryfall did not answer'], none: ['Unknown', 'not found on Scryfall']
};

/** The four answers under the price: [strong, small] for each section. */
export function tilesFor({ model, cost, german = null, language = '', card, state, play, news, rotation }) {
  const price = model.label ? [model.label, 'over 90 days'] : model.lead ? ['New here', 'no older prices'] : ['loading', 'reading'].includes(model.state) ? ['Loading…', 'price history'] : ['Unclear', 'too little to compare'];
  const pay = german?.proven && german.offer ? [panelMoney(german.offer.total), language ? `${language}, from Germany` : 'lowest from Germany'] : cost ? [cost.total, language ? 'estimate, all languages' : 'estimate with shipping'] : ['No price', 'for this printing'];
  if (state !== 'ready') return { price, pay, why: TILE_WITHOUT[state], next: state === 'basic' ? ['Every set', 'brings new ones'] : TILE_WITHOUT[state] };
  const best = play?.rows[0];
  const why = best && !(card.rank && card.rank <= FAMILIAR_RANK) ? [best.value, `${best.name} decks`] : [ranked(card.rank), 'in Commander'];
  const next = rotation?.leaves ? ['Leaves Standard', `on ${dayAndMonth(rotation.day)}`] : news.day ? [news.title.replace(' comes out', '').replace(/^A n/, 'N'), `on ${dayAndMonth(news.day)}`] : ['Nothing new', 'announced so far'];
  return { price, pay, why, next };
}

/**
 * german: germanOffer() of the same card or null. language: the one chosen on screen, '' for all; it only changes words.
 * model: priceViewModel() of the same card. card: its stored answer from Scryfall or null; asking, error and
 * allowed (the switch) say why there is none. play: the stored play.json or null.
 * sold: how its printings were sold (price-sold.mjs) or null. ranks: see why-price.mjs.
 */
export function priceFacts({ guide, model, german = null, language = '', shippingRecords = null, card = null, asking = false, error = '', allowed = true, play = null, sold = null, ranks, now = Date.now() }) {
  const price = guidePrices(guide, model.scope === 'any' ? { metacardId: model.metacardId } : { productId: model.scope }, model.finish === 'foil').trend;
  const today = new Date(now).toISOString().slice(0, 10), cost = costFact(price, shippingRecords);
  const state = !hasCardFacts(model.name) ? 'basic' : card ? (card.found ? 'ready' : 'none') : error ? 'error' : asking || allowed ? 'asking' : 'off';
  const facts = {
    state, error, cost, range: model.chart && !model.lead ? rangeFact(model.chart.days, model.chart.values) : null,
    finishes: finishFact(guide, model.metacardId, model.scope), why: null, next: null
  };
  let news = null, rotation = null, played = null;
  if (state === 'ready') {
    news = newsFact({ name: model.name, productId: model.scope === 'any' ? '' : model.scope, price, foil: model.finish === 'foil', card, now });
    rotation = rotationOf(play, { standard: card.standard, sets: card.sets.map(set => set.code) }, today);
    played = playFact(play, card.oracleId);
    facts.why = {
      ...(sold && whyPrice({ guide, metacardId: model.metacardId, productId: model.camera.productId, finish: model.finish, price, card, played: playedIn(play, card.oracleId), sold, ranks, year: Number(today.slice(0, 4)) })),
      leads: card.leads && !card.banned ? `https://edhrec.com/route/?cc=${encodeURIComponent(model.name)}` : '',
      rank: card.banned ? { value: 'Banned', text: 'It may not be played in Commander.' } : { value: ranked(card.rank), text: card.rank ? `of about ${RANKED_CARDS} cards by how many decks play it. Number 1 is played most.` : 'No Commander rank is known for it.' },
      play: played, printed: printedFact(card.sets, Number(today.slice(0, 4))), reserved: card.reserved
    };
    facts.next = [rotationFact(rotation), news].filter(Boolean);
  }
  return { ...facts, tiles: tilesFor({ model, cost, german, language, card, state, play: played, news, rotation }) };
}
