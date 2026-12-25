// What the price screens show: the price of a card, the Price Guide lists and the small chart of a
// watch. Pure: the stored price guide gives today's prices, price-history.mjs the days before.
import { createPriceGuideLookup, hasCardNames } from './price-guide.mjs';
import { editionName, isPlayableVersion } from './edition-names.mjs';
import { MAX_LOW_TO_TREND, scopeFacts } from './insights.mjs';
import { cardStatistics } from './market-stats.mjs';
import { withoutBlips } from './blips.mjs';
import { RECENT_DAYS, jumpDetails, jumpHeadline, jumpIn } from './price-jumps.mjs';
import { panelMoney } from './panel-view.mjs?v=20261225z2';

const MAX_RESULTS = 8;
const HISTORY_WINDOW = 94;   // days in the line of the cheapest of several printings
const MIN_LINE_DAYS = 30;    // below this there is no line
export const LINE_DAYS_NEEDED = 90;
const JUMP_IS_NEWS_DAYS = 30; // this long a jump replaces the sentence about the ups and downs

const lookups = new WeakMap(), nameLists = new WeakMap();
export function lookupFor(guide) {
  if (!guide) return null;
  if (!lookups.has(guide)) lookups.set(guide, createPriceGuideLookup(guide));
  return lookups.get(guide);
}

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

// Every version of a card that counts as the card: no gold-bordered, collector or oversized one.
function playable(guide, metacardId) {
  return (lookupFor(guide)?.printingsOf(metacardId) || []).filter(isPlayableVersion);
}
export const hasFoil = (guide, metacardId) => playable(guide, metacardId).some(row => positive(row['trend-foil']) !== null);
export const printingIds = (guide, metacardId) => playable(guide, metacardId).map(row => row.idProduct);

// Set name and, when the set has several versions, "print 2"; the guide knows no collector numbers.
export function printingParts(guide, metacardId, setNames = null) {
  const rows = [...playable(guide, metacardId)].sort((a, b) => a.idProduct - b.idProduct);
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
export const printingNames = (guide, metacardId, setNames = null) =>
  new Map([...printingParts(guide, metacardId, setNames)].map(([id, { set, version }]) => [id, version ? `${set}, ${version}` : set]));

// Lowest and trend price in euros from the daily guide. Both are of one printing: the given one, or
// of all printings the one with the lowest offer (productId says which). An offer above twice its
// trend means the trend is stale: such a printing is only taken when no other has an offer.
// The Watchlist row and the price view both choose through this.
export function guidePrices(guide, { productId, metacardId } = {}, foil = false) {
  const lookup = lookupFor(guide);
  const ids = productId ? [productId] : metacardId && lookup ? playable(guide, metacardId).map(product => product.idProduct) : [];
  const rows = lookup ? ids.map(idProduct => ({ idProduct, low: lookup.lowFor({ idProduct, foil }), trend: lookup.trendFor({ idProduct, foil }) })) : [];
  const plausible = rows.filter(row => row.low === null || row.trend === null || row.low <= MAX_LOW_TO_TREND * row.trend);
  const cheapest = (list, key) => list.filter(row => row[key] !== null).sort((a, b) => a[key] - b[key])[0];
  const best = cheapest(plausible, 'low') || cheapest(rows, 'low') || cheapest(rows, 'trend');
  return { low: best?.low ?? null, trend: best?.trend ?? null, productId: best ? String(best.idProduct) : productId || '' };
}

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
export function scopeData(guide, metacardId, scope, finish, history) {
  const ids = printingIds(guide, metacardId).map(String);
  const { days, cards } = withToday(guide, history, ids, finish), key = finishKey(finish);
  const facts = scopeFacts(days, cards, ids, key, { window: HISTORY_WINDOW });
  const priced = facts.ranking.map(row => ({ id: String(row.idProduct), trend: row.price }));
  const productId = scope === 'any' ? guidePrices(guide, { metacardId }, finish === 'foil').productId : scope;
  const own = cards[productId]?.[key] || { trend: days.map(() => null), low: days.map(() => null) };
  let series = withoutBlips(own.trend).prices, lead = false;
  // That printing is new in the data: the line then shows the cheapest of the others.
  if (scope === 'any' && observed(series) < MIN_LINE_DAYS) {
    const others = days.map((_, i) => facts.history.series[i] ?? null);
    if (observed(others) >= MIN_LINE_DAYS) { series = others; lead = true; }
  }
  return { days, series, priced, trend: own.trend.at(-1) ?? null, low: own.low.at(-1) ?? null, productId, lead };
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
const HORIZON_ROWS = [[7, 'A week ago'], [30, 'A month ago'], [90, 'Three months ago']];
const HORIZON_WORDS = { 7: 'week', 30: 'month', 90: 'three months' };

function sentence(stats, days) {
  if (stats.level === 'weak') return { glyph: 'alert', tone: 'warn', text: `Too few sales: the price changed on ${stats.moves} of 90 days` };
  if (stats.level === 'none') return { glyph: 'clock', tone: '', text: `${days} days of prices so far, ${LINE_DAYS_NEEDED} make it complete` };
  const swings = [7, 30, 90].map(h => ({ h, swings: stats.returns[h]?.swings ?? 0 }));
  const top = swings.reduce((a, b) => (Math.abs(b.swings) > Math.abs(a.swings) ? b : a));
  return Math.abs(top.swings) >= 2
    ? { glyph: 'chart', tone: '', text: `${top.swings > 0 ? 'Rose' : 'Fell'} more than usual over the last ${HORIZON_WORDS[top.h]}` }
    : { glyph: 'check', tone: 'good', text: 'Normal ups and downs for this card' };
}

/**
 * The price view of one card. status: price-history.mjs status(); history: its historyFor() answer,
 * null while it is read.
 */
export function priceViewModel({ guide, metacardId, name, scope = 'any', finish = 'nonfoil', history = null, status = null, entries = [], setNames = null }) {
  const ids = printingIds(guide, metacardId).map(String);
  const names = printingNames(guide, metacardId, setNames), parts = printingParts(guide, metacardId, setNames);
  const picked = scope !== 'any' && ids.includes(String(scope)) ? String(scope) : 'any';
  const data = scopeData(guide, metacardId, picked, finish, history);
  const { series, days } = data;
  const n = observed(series);
  const stored = Boolean(status?.lastDay);
  const own = ownPrice(entries, ids, metacardId, picked, finish);
  const options = [['any', ids.length === 1 ? names.get(ids[0]) : `Cheapest of ${ids.length} printings`]]
    .concat(ids.length === 1 ? [] : data.priced.map(row => [row.id, names.get(row.id)]));
  if (picked !== 'any' && ids.length > 1 && !options.some(([id]) => id === picked)) options.push([picked, names.get(picked)]);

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
  const tips = stats?.place && {
    low: `It cost more on ${stats.place.dearer} of the last 90 days.`,
    high: `It cost less on ${stats.place.cheaper} of the last 90 days.`,
    normal: `About the middle of the last 90 days, which was ${panelMoney(stats.place.middle)}.`
  };

  const rows = [];
  if (line && !lead && data.trend !== null) {
    for (const [horizon, text] of HORIZON_ROWS) {
      const before = stats.level === 'none' ? series.at(-1 - horizon) : stats.returns[horizon]?.before;
      if (Number.isFinite(before)) rows.push({ label: text, value: panelMoney(before), change: signed(Math.round((data.trend - before) * 100) / 100) });
    }
    if (!jump?.visible && stats.level !== 'weak' && stats.level !== 'none' && stats.volatility.typicalEur >= 0.005) {
      rows.push({ label: 'Usual move in a week', value: panelMoney(stats.volatility.typicalEur), change: 'or less', note: `volatility ${(stats.volatility.weekly * 100).toFixed(1)}% a week` });
    }
  }

  const printings = data.priced.filter(row => picked === 'any' || row.id !== picked).map(row => ({
    id: row.id, ...parts.get(row.id), value: panelMoney(row.trend),
    change: data.trend === null || (picked === 'any' && row.id === data.productId) ? '' : signed(Math.round((row.trend - data.trend) * 100) / 100)
  }));
  const watched = watchFor(entries, ids, metacardId, picked, finish);

  return {
    name, metacardId: String(metacardId), scope: picked, finish, foil: hasFoil(guide, metacardId),
    options, camera: { productId: data.productId, set: names.get(data.productId) || '' },
    price: panelMoney(data.trend), offers: data.low === null ? 'no offer now' : `offers from ${panelMoney(data.low)}`,
    label: label ? LABELS[label] : '', labelTip: label ? `${tips[label]} This says nothing about tomorrow: in our test, cards marked low, normal or high all came close to a coin flip afterwards.` : '',
    state, share: status?.share ?? 0,
    note: picked !== 'any' || ids.length < 2 || !data.productId ? ''
      : lead ? `Lowest offer today: ${names.get(data.productId)}. It is new here, so the line shows the cheapest of the others.`
        : `Lowest offer today: ${names.get(data.productId)}.`,
    since: state === 'short' ? shortDay(days[series.findIndex(Number.isFinite)]) : '',
    chart: line ? { days, values: series, own, jump: jump?.at ?? null } : null,
    jump: jump && { text: jumpHeadline(jump), visible: jump.visible, known: jump.reasons.length > 0, details: jumpDetails(jump, history.jumps.rulesSince) },
    // "Rose more than usual" would only say the jump again.
    sentence: !stats || (jump?.visible && jump.ago <= JUMP_IS_NEWS_DAYS && !['weak', 'none'].includes(stats.level)) ? null : sentence(stats, n),
    rows, printings, watched: watched?.id || '',
    printingsTitle: picked === 'any' ? 'All printings' : 'Other printings'
  };
}

// Marked in the lists and on Home: only what the price beside it shows, and only while it is news.
const isRecent = jump => Boolean(jump?.visible) && jump.ago <= RECENT_DAYS;

// The line of a watch's printing, for the small chart in its row; null below the days a line needs.
export function watchChart(guide, entry, history) {
  const { productId = '' } = entry.printing;
  const metacardId = entry.printing.metacardId || lookupFor(guide)?.productFor(productId)?.idMetacard;
  if (!guide || !history || !metacardId) return null;
  const { days, series, lead } = scopeData(guide, metacardId, productId ? String(productId) : 'any', entry.finish, history);
  if (observed(series) < MIN_LINE_DAYS) return null;
  const jump = lead ? null : jumpIn(history.jumps, metacardId, days, series);
  return { days, values: series, own: null, lead, jump: jump?.at ?? null, jumped: isRecent(jump) ? jumpHeadline(jump) : '' };
}

// One row of the Price Guide: today's price and the change in 30 days.
function guideRow(guide, { metacardId, name, scope = 'any', finish = 'nonfoil' }, history) {
  const data = scopeData(guide, metacardId, scope, finish, history);
  const before = data.series.at(-31), end = data.series.at(-1);
  // Only when the line ends at the price shown: the cheapest printing may be new.
  const comparable = !data.lead && Number.isFinite(before) && Number.isFinite(end) && data.trend !== null && Math.abs(end - data.trend) < 0.01;
  const jump = data.lead || observed(data.series) < MIN_LINE_DAYS ? null : jumpIn(history.jumps, metacardId, data.days, data.series);
  return {
    metacardId: String(metacardId), name, scope, finish, productId: data.productId, jumped: isRecent(jump) ? jumpHeadline(jump) : '',
    price: panelMoney(data.trend), change: comparable ? signed(Math.round((data.trend - before) * 100) / 100) : ''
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

export function guideModel({ guide, entries = [], cartNames = [], query = '', history = null }) {
  const cards = guideCards(guide, { entries, cartNames, query });
  const rows = list => list.map(card => guideRow(guide, card, history));
  return { names: hasCardNames(guide), searching: cards.searching, results: rows(cards.results), watched: rows(cards.watched), cart: rows(cards.cart) };
}
