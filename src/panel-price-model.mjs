// What the price screens show: the price of a card, the Price Guide lists and the small chart of a
// watch. Pure: the stored price guide gives today's prices, price-history.mjs the days before.
import { hasCardNames } from './price-guide.mjs';
import { guidePrices, lookupFor, playable } from './price-hit.mjs';
import { editionName } from './edition-names.mjs';
import { scopeFacts } from './insights.mjs';
import { cardStatistics } from './market-stats.mjs';
import { withoutBlips } from './blips.mjs';
import { RECENT_DAYS, jumpDetails, jumpHeadline, jumpIn, jumpReason, jumpSource, recentJumps } from './price-jumps.mjs';
import { searchAddress } from './jump-search.mjs';
import { panelMoney } from './panel-view.mjs?v=20270101a1';

const MAX_RESULTS = 8;
const HISTORY_WINDOW = 94;   // days in the line of the cheapest of several printings
const MIN_LINE_DAYS = 30;    // below this there is no line
export const LINE_DAYS_NEEDED = 90;
const MAX_MOVES = 6, MIN_MOVE_PRICE = 2; // the sudden moves on the start screen
const SPARK_DAYS = 31;

export { guidePrices, lookupFor };
const nameLists = new WeakMap();

export function searchCards(guide, query) {
  const wanted = String(query || '').trim().toLowerCase();
  if (wanted.length < 2 || !hasCardNames(guide)) return [];
  if (!nameLists.has(guide)) nameLists.set(guide, Object.entries(guide.names).map(([metacardId, name]) => ({ metacardId, name, lower: name.toLowerCase() })));
  const rank = card => card.lower === wanted ? 0 : card.lower.startsWith(wanted) ? 1 : 2;
  return nameLists.get(guide).filter(card => card.lower.includes(wanted))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .slice(0, MAX_RESULTS).map(({ metacardId, name }) => ({ metacardId, name }));
}

// The metacard of a card name from the cart, "Swamp (V.2)" included; null if the guide has none.
const byName = new WeakMap();
export function metacardByName(guide, name) {
  if (!hasCardNames(guide)) return null;
  if (!byName.has(guide)) byName.set(guide, new Map(Object.entries(guide.names).map(([id, card]) => [card.toLowerCase(), id])));
  return byName.get(guide).get(String(name || '').replace(/\s*\(V\.\d+\)\s*$/i, '').trim().toLowerCase()) ?? null;
}

export const guideDay = guide => String(guide?.priceGuideCreatedAt || '').slice(0, 10);
const nextDay = day => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
export const shortDay = day => new Date(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const finishKey = finish => (finish === 'foil' ? 'foil' : 'normal');
const column = (key, finish) => (finish === 'foil' ? `${key}-foil` : key);
const positive = value => (Number(value) > 0 ? Number(value) : null);

// The printings that count as the card. A collector edition, gold-bordered or oversized version never
// counts as a cheaper copy, but whoever watches one sees its own price: `asked` names the product IDs
// (or 'any') that were chosen themselves, and those of this card come after the others.
function printings(guide, metacardId, asked = []) {
  const rows = playable(guide, metacardId);
  const own = [...new Set(asked.map(String))].map(id => lookupFor(guide)?.productFor(id))
    .filter(row => row && String(row.idMetacard) === String(metacardId) && !rows.includes(row));
  return [...rows, ...own];
}
export const hasFoil = (guide, metacardId, ...asked) => printings(guide, metacardId, asked).some(row => positive(row['trend-foil']) !== null);
export const printingIds = (guide, metacardId, ...asked) => printings(guide, metacardId, asked).map(row => row.idProduct);

// Set name and, when the set has several versions, "print 2"; the guide knows no collector numbers.
export function printingParts(guide, metacardId, setNames = null, ...asked) {
  const main = playable(guide, metacardId).sort((a, b) => a.idProduct - b.idProduct);
  const rows = [...main, ...printings(guide, metacardId, asked).slice(main.length)];
  const set = row => editionName(row.idExpansion) || setNames?.get(row.idExpansion) || 'Set unknown';
  const totals = new Map();
  for (const row of rows) totals.set(set(row), (totals.get(set(row)) || 0) + 1);
  const count = new Map();
  return new Map(rows.map(row => {
    const name = set(row), at = (count.get(name) || 0) + 1;
    count.set(name, at);
    return [String(row.idProduct), { set: name, version: totals.get(name) > 1 ? `print ${at}` : '' }];
  }));
}
export const printingNames = (guide, metacardId, setNames = null, ...asked) =>
  new Map([...printingParts(guide, metacardId, setNames, ...asked)].map(([id, { set, version }]) => [id, version ? `${set}, ${version}` : set]));

// The stored history with today's prices from the guide as its last day, so the large number is
// the end of the line. Returns what scopeFacts reads: { days, cards: { id: { <finish>: { trend, low } } } }.
export function withToday(guide, history, ids, finish) {
  const today = guideDay(guide), key = finishKey(finish), lookup = lookupFor(guide);
  let days = history?.days?.length ? [...history.days] : [today];
  if (today) {
    while (days.at(-1) < today) days.push(nextDay(days.at(-1)));
    days = days.filter(day => day <= today);
    if (!days.length) days = [today];
  }
  const cards = {};
  for (const id of ids) {
    const stored = history?.cards?.[id]?.[key]?.trend || [];
    const trend = days.map((_, i) => stored[i] ?? null), low = days.map(() => null);
    const row = lookup?.productFor(id);
    trend[trend.length - 1] = positive(row?.[column('trend', finish)]);
    low[low.length - 1] = positive(row?.[column('low', finish)]);
    cards[id] = { [key]: { trend, low } };
  }
  return { days, cards };
}

const observed = series => series.filter(Number.isFinite).length;

// The line and the numbers of one scope: 'any' (the printing with the lowest offer, as in the
// Watchlist) or one product.
export function scopeData(guide, metacardId, scope, finish, history, excluded = []) {
  const ids = printingIds(guide, metacardId).map(String).filter(id => !excluded.includes(id));
  const { days, cards } = withToday(guide, history, printingIds(guide, metacardId, scope), finish), key = finishKey(finish);
  const facts = scopeFacts(days, cards, ids, key, { window: HISTORY_WINDOW });
  const priced = facts.ranking.map(row => ({ id: String(row.idProduct), trend: row.price }));
  const productId = scope === 'any' ? guidePrices(guide, { metacardId, excluded }, finish === 'foil').productId : scope;
  const own = cards[productId]?.[key] || { trend: days.map(() => null), low: days.map(() => null) };
  let series = withoutBlips(own.trend).prices, lead = false;
  // That printing is new in the data: the line then shows the cheapest of the others.
  if (scope === 'any' && observed(series) < MIN_LINE_DAYS) {
    const others = days.map((_, i) => facts.history.series[i] ?? null);
    if (observed(others) >= MIN_LINE_DAYS) { series = others; lead = true; }
  }
  // The rest is listed too, with why it is not compared, so the list is as long as the choice says.
  const listed = new Set(priced.map(row => row.id));
  const offerNow = id => positive(lookupFor(guide).productFor(id)?.[column('low', finish)]);
  // A printing that only exists in the other finish is no printing of this one.
  const other = finish === 'foil' ? 'trend' : 'trend-foil';
  const exists = id => cards[id][key].trend.at(-1) || !positive(lookupFor(guide).productFor(id)?.[other]);
  const unpriced = ids.filter(id => !listed.has(id) && exists(id)).map(id => ({
    id, why: !cards[id][key].trend.at(-1) ? 'no price' : offerNow(id) === null ? 'no offer now' : 'offers far dearer'
  }));
  return { days, series, priced, unpriced, trend: own.trend.at(-1) ?? null, low: own.low.at(-1) ?? null, productId, lead };
}

const signed = value => (Math.abs(value) < 0.005 ? 'same' : `${value > 0 ? '+' : '−'}${panelMoney(Math.abs(value))}`);
// A watch of this card in exactly this scope and finish.
export function watchFor(entries, ids, metacardId, scope, finish) {
  return (entries || []).find(entry => entry.finish === finish && (scope === 'any'
    ? !entry.printing.productId && String(entry.printing.metacardId) === String(metacardId)
    : String(entry.printing.productId) === String(scope))) || null;
}

// Your own price in this view: that of a watch of this scope, or for the cheapest of all any of the card.
function ownPrice(entries, ids, metacardId, scope, finish) {
  const exact = watchFor(entries, ids, metacardId, scope, finish);
  const entry = exact || (scope === 'any' ? (entries || []).find(item => item.finish === finish && ids.includes(String(item.printing.productId))) : null);
  return entry && entry.targetBasis !== 'delivered' ? entry.targetCents / 100 : null;
}

const LABELS = { low: 'Low', normal: 'Normal', high: 'High' };
const VERDICTS = {
  low: ['Lower than on most days', 'of the last 90.'], normal: ['About the middle', 'of the last 90 days.'], high: ['Higher than on most days', 'of the last 90.']
};
const HORIZON_ROWS = [[7, 'Week', 'a week ago'], [30, 'Month', 'a month ago'], [90, '3 months', 'three months ago']];

// A change since before: euros, percent and direction. The percent has a decimal below 10. said: for screen readers.
function changeOf(now, before) {
  const by = Math.round((now - before) * 100) / 100, sign = by > 0 ? '+' : '−';
  if (Math.abs(by) < 0.005) return { text: 'same', share: '', tone: '', said: 'no change' };
  const percent = Math.abs(by / before) * 100, size = percent < 9.95 ? percent.toFixed(1).replace(/\.0$/, '') : percent.toFixed(0);
  return { text: signed(by), share: `${sign}${size}%`, tone: by > 0 ? 'up' : 'down', said: `${by > 0 ? 'up' : 'down'} ${panelMoney(Math.abs(by))}, ${size}%` };
}
function moveSince(now, before, ago) {
  if (!Number.isFinite(before) || now === null) return { text: 'unknown', share: '', tone: '', said: `Price of ${ago} unknown` };
  const change = changeOf(now, before);
  return { ...change, said: change.tone ? `${change.said} since ${ago}` : `The same as ${ago}` };
}

// How much this price normally moves. Per week only: 90 days hold just three separate months.
function swing(stats, days, today, jumped) {
  if (stats.level === 'weak') return { glyph: 'alert', tone: 'warn', text: `Too few sales: the price changed on only ${stats.moves} of 90 days.` };
  if (stats.level === 'none') return { glyph: 'clock', tone: '', text: `${days} days of prices so far, ${LINE_DAYS_NEEDED} make it complete.` };
  if (jumped) return null; // the jump would shape the usual move
  const typical = stats.volatility.typicalEur, before = stats.returns[7]?.before;
  if (typical < 0.005) return { glyph: 'check', tone: 'good', text: 'This price hardly moves from week to week.' };
  const usual = `In 4 of 5 weeks this price moves by ${panelMoney(typical)} or less.`;
  if (!Number.isFinite(before)) return { glyph: 'info', tone: '', text: usual };
  const calm = Math.abs(today - before) <= typical + 0.005;
  return { glyph: calm ? 'check' : 'alert', tone: calm ? 'good' : 'warn', text: `${calm ? 'This week was normal.' : 'This week moved more than usual.'} ${usual}` };
}

/**
 * The price view of one card. status: price-history.mjs status(); history: its historyFor() answer,
 * null while it is read. opened: the printing the view was opened with, which stays in the choice.
 */
export function priceViewModel({ guide, metacardId, name, scope = 'any', opened = 'any', finish = 'nonfoil', history = null, status = null, entries = [], setNames = null }) {
  const ids = printingIds(guide, metacardId).map(String);
  const names = printingNames(guide, metacardId, setNames, opened, scope), parts = printingParts(guide, metacardId, setNames);
  const picked = names.has(String(scope)) ? String(scope) : 'any';
  const data = scopeData(guide, metacardId, picked, finish, history);
  const { series, days } = data;
  const n = observed(series);
  const stored = Boolean(status?.lastDay);
  const own = ownPrice(entries, ids, metacardId, picked, finish);
  const count = data.priced.length + data.unpriced.length;
  const options = [['any', ids.length === 1 || !count ? names.get(data.productId || ids[0]) : count === 1 ? names.get((data.priced[0] || data.unpriced[0]).id) : `Lowest offer of ${count} printings`]]
    .concat(ids.length === 1 ? [] : [...data.priced, ...data.unpriced].map(row => [row.id, names.get(row.id)]));
  if (picked !== 'any' && ids.length > 1 && !options.some(([id]) => id === picked)) options.push([picked, names.get(picked)]);
  for (const [id, name] of names) if (!ids.includes(id) && !options.some(([other]) => other === id)) options.push([id, name]);

  // What there is of the history, and what it says.
  let state = 'ok';
  if (!history) state = 'reading';
  else if (!stored && status?.state === 'loading') state = 'loading';
  else if (!stored) state = status?.state === 'failed' ? 'unreachable' : 'none';
  else if (n < 2) state = 'blank';
  else if (n < MIN_LINE_DAYS) state = 'short';
  const line = state === 'ok';
  const stats = line ? cardStatistics(series) : null;
  const lead = line && data.lead;
  // The line of the other printings says nothing about the printing whose price is shown.
  const found = line ? jumpIn(history.jumps, metacardId, days, series) : null;
  const jump = found && lead ? { ...found, visible: false, otherLine: true, at: null } : found;
  const label = stats?.place && stats.level !== 'weak' && !lead ? stats.place.label : '';

  const changes = line && !lead && data.trend !== null
    ? HORIZON_ROWS.map(([horizon, text, ago]) => ({ label: text, ...moveSince(data.trend, stats.level === 'none' ? series.at(-1 - horizon) : stats.returns[horizon]?.before, ago) })) : [];

  // All printings, also when one was chosen: the shown one says so, the others how far they are from it.
  const printings = ids.length === 1 ? [] : data.priced.map(row => ({
    id: row.id, ...parts.get(row.id), value: panelMoney(row.trend),
    change: row.id === data.productId ? 'shown' : data.trend === null ? '' : signed(Math.round((row.trend - data.trend) * 100) / 100)
  })).concat(data.unpriced.map(row => ({ id: row.id, ...parts.get(row.id), value: row.why, change: row.id === data.productId ? 'shown' : '' })));
  const watched = watchFor(entries, ids, metacardId, picked, finish);

  return {
    name, metacardId: String(metacardId), scope: picked, finish, foil: hasFoil(guide, metacardId, opened, scope),
    options, camera: { productId: data.productId, set: names.get(data.productId) || '' },
    low: data.low, price: panelMoney(data.trend), offers: data.low === null ? 'no offer now' : `offers from ${panelMoney(data.low)}`,
    label: label ? LABELS[label] : '', verdict: label ? VERDICTS[label] : null,
    state, lead, share: status?.share ?? 0,
    note: picked !== 'any' || ids.length < 2 || !data.productId ? ''
      : lead ? `Lowest offer today: ${names.get(data.productId)}. It is new here, so the line shows the cheapest of the others.`
        : `Lowest offer today: ${names.get(data.productId)}.`,
    since: state === 'short' ? shortDay(days[series.findIndex(Number.isFinite)]) : '',
    chart: line ? { days, values: series, own, jump: jump?.at ?? null } : null,
    jump: jump && { text: jumpHeadline(jump), visible: jump.visible, known: jump.reasons.length > 0, details: jumpDetails(jump, history.jumps.rulesSince), source: jumpSource(jump), search: searchAddress(name, jump) },
    swing: stats && !lead ? swing(stats, n, data.trend, Boolean(jump?.visible)) : null,
    changes, printings, watched: watched?.id || ''
  };
}

// Marked in the lists and on Home: only what the price beside it shows, and only while it is news.
const isRecent = jump => Boolean(jump?.visible) && jump.ago <= RECENT_DAYS;

// The line of a watch's printing, for the small chart in its row; null below the days a line needs.
export function watchChart(guide, entry, history) {
  const { productId = '' } = entry.printing;
  const metacardId = entry.printing.metacardId || lookupFor(guide)?.productFor(productId)?.idMetacard;
  if (!guide || !history || !metacardId) return null;
  const { days, series, lead } = scopeData(guide, metacardId, productId ? String(productId) : 'any', entry.finish, history, entry.printing.excluded);
  if (observed(series) < MIN_LINE_DAYS) return null;
  const jump = lead ? null : jumpIn(history.jumps, metacardId, days, series), before = series.find(Number.isFinite), end = series.findLast(Number.isFinite);
  return { change: lead ? null : changeOf(end, before), days, values: series, own: entry.targetBasis === 'delivered' ? null : entry.targetCents / 100, lead, jump: jump?.at ?? null, jumped: isRecent(jump) ? jumpHeadline(jump) : '' };
}

// One row of the Price Guide: today's price, where it stands in 90 days, the small line and the change of 30 days.
export function guideRow(guide, { metacardId, name, scope = 'any', finish = 'nonfoil' }, history) {
  const data = scopeData(guide, metacardId, scope, finish, history);
  const before = data.series.at(-31), end = data.series.at(-1);
  // Only when the line ends at the price shown: the cheapest printing may be new.
  const comparable = !data.lead && Number.isFinite(before) && Number.isFinite(end) && data.trend !== null && Math.abs(end - data.trend) < 0.01;
  const jump = data.lead || observed(data.series) < MIN_LINE_DAYS ? null : jumpIn(history.jumps, metacardId, data.days, data.series);
  const stats = data.lead || observed(data.series) < MIN_LINE_DAYS ? null : cardStatistics(data.series);
  const label = stats?.place && stats.level !== 'weak' ? LABELS[stats.place.label] : '';
  return {
    metacardId: String(metacardId), name, scope, finish, productId: data.productId, trend: data.trend, jump: jump?.visible ? jump : null,
    place: label ? `${label} over 90 days` : stats?.level === 'weak' ? 'Too few sales' : '', line: data.lead ? [] : data.series.slice(-SPARK_DAYS), jumped: isRecent(jump) ? jumpHeadline(jump) : '',
    price: panelMoney(data.trend), change: comparable ? changeOf(data.trend, before) : null
  };
}

// Which cards the start of the Price Guide lists: the watched ones and those of the last cart.
export function guideCards(guide, { entries = [], cartNames = [], query = '' }) {
  if (!hasCardNames(guide)) return { searching: false, results: [], watched: [], cart: [] };
  const watched = [], seen = new Set();
  for (const entry of entries) {
    const productId = entry.printing.productId || '';
    const metacardId = entry.printing.metacardId || lookupFor(guide).productFor(productId)?.idMetacard;
    if (!metacardId || seen.has(String(metacardId))) continue;
    seen.add(String(metacardId));
    watched.push({ metacardId: String(metacardId), name: entry.cardName, scope: productId ? String(productId) : 'any', finish: entry.finish });
  }
  if (query.trim().length > 1) return { searching: true, results: searchCards(guide, query), watched: [], cart: [] };
  const cart = [];
  for (const name of cartNames) {
    const metacardId = metacardByName(guide, name);
    if (!metacardId || seen.has(metacardId)) continue;
    seen.add(metacardId);
    cart.push({ metacardId, name: guide.names[metacardId] });
  }
  return { searching: false, results: [], watched, cart };
}

// Cards whose price jumped in the last two weeks: the screen needs their history to show an amount.
export function movedCards(guide, history) {
  if (!hasCardNames(guide) || !history?.days?.length) return [];
  return recentJumps(history.jumps, history.days.at(-1)).filter(jump => guide.names[jump.card])
    .map(jump => ({ metacardId: String(jump.card), name: guide.names[jump.card] }));
}
// Only moves the price beside them shows, from a price where they matter.
function moveRows(guide, history) {
  const known = card => printingIds(guide, card.metacardId).some(id => history.cards[id]);
  return movedCards(guide, history).filter(known).map(card => guideRow(guide, card, history))
    .filter(row => row.jumped && row.trend >= MIN_MOVE_PRICE).slice(0, MAX_MOVES)
    .map(({ jump, ...row }) => ({ ...row, place: jumpReason(jump), details: jumpDetails(jump, history.jumps.rulesSince), source: jumpSource(jump), search: searchAddress(row.name, jump), jumped: '', change: changeOf(jump.end, jump.before) }));
}

export function guideModel({ guide, entries = [], cartNames = [], query = '', history = null }) {
  const cards = guideCards(guide, { entries, cartNames, query });
  const rows = list => list.map(card => { const { jump, ...row } = guideRow(guide, card, history); return row; });
  return { names: hasCardNames(guide), searching: cards.searching, results: rows(cards.results), watched: rows(cards.watched), cart: rows(cards.cart), moves: cards.searching ? [] : moveRows(guide, history) };
}
