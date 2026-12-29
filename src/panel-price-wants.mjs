// "My wants list" at the start of the Price Guide: the cards of one Cardmarket wants list, from the biggest rise to
// the biggest drop in 30 days. The lists are the ones KAIKATA read (page-captures.mjs). Which one is shown here is a
// choice of its own (panel-price-memory.mjs): it never changes the list a plan uses. wantTargets() and wantsRows()
// are pure; createWantsMoves() reads the history; the DOM is in panel-price-start.mjs.
import { guidePrices, guideRow, lookupFor, metacardByName, printingIds, printingNames } from './panel-price-model.mjs?v=20270101f1';
import { wantsListIdOf } from './panel-step-lists.mjs?v=20270101a1';
import { captureAge } from './page-captures.mjs?v=20270101a1';
import { isSectionOpen, setShownList, shownList } from './panel-price-memory.mjs?v=20270101a1';

export const LIST_END = 6; // of a long list only so many rises and drops are shown at first
const FINISHES = { yes: ['foil'], no: ['nonfoil'], any: ['nonfoil', 'foil'] };

// The finish the want allows; if it allows both, the one with the cheaper offer.
function cheapestFinish(guide, printing, finishes) {
  const prices = finishes.map(finish => ({ finish, ...guidePrices(guide, printing, finish === 'foil') })).filter(one => one.low !== null || one.trend !== null);
  return prices.sort((a, b) => (a.low ?? Infinity) - (b.low ?? Infinity) || (a.trend ?? Infinity) - (b.trend ?? Infinity))[0]?.finish || finishes[0];
}

// The card, printing and finish a row of the list stands for, or why that is unknown.
export function wantTarget(guide, want) {
  const name = want.cardName || 'Unknown card', finishes = FINISHES[want.foil];
  if (!['any', 'product'].includes(want.productPath)) return { name, why: 'Printing could not be read' };
  if (!finishes) return { name, why: 'Foil or not could not be read' };
  const product = want.idProduct && lookupFor(guide).productFor(want.idProduct);
  if (want.productPath === 'product') {
    if (!want.idProduct) return { name, why: 'Printing could not be read' };
    if (product?.idMetacard == null) return { name, why: 'Not in the price guide' };
    return { name, metacardId: String(product.idMetacard), scope: String(want.idProduct), finish: cheapestFinish(guide, { productId: want.idProduct }, finishes), set: want.expansion || '' };
  }
  // The picture of an "any" row belongs to one printing of the card.
  const metacardId = product?.idMetacard ?? metacardByName(guide, name);
  if (metacardId == null) return { name, why: 'Not in the price guide' };
  return { name, metacardId: String(metacardId), scope: 'any', finish: cheapestFinish(guide, { metacardId }, finishes), set: '' };
}

// Each card once per printing and finish, however many rows of the list name it.
export function wantTargets(guide, wants) {
  const targets = new Map();
  for (const want of wants) {
    const target = wantTarget(guide, want);
    const key = target.why ? `${target.name}|${target.why}` : `${target.metacardId}-${target.scope}-${target.finish}`;
    if (!targets.has(key)) targets.set(key, { ...target, key });
  }
  return [...targets.values()];
}

/** ranked: from the biggest rise to the biggest drop in percent. rest: the cards without a change, each with the reason. */
export function wantsRows(guide, targets, history, setNames = null) {
  const ranked = [], rest = [], past = history?.days?.length > 0;
  for (const target of targets) {
    const { name, metacardId, scope, finish, key, why } = target;
    if (why) { rest.push({ key, name, place: why, price: '', line: [], change: null }); continue; }
    const { jump, jumped, ...row } = guideRow(guide, { metacardId, name: guide.names?.[metacardId] || name, scope, finish }, history);
    const set = printingNames(guide, metacardId, setNames, scope).get(String(row.productId)) || target.set || 'Set unknown';
    const several = scope === 'any' && printingIds(guide, metacardId).length > 1;
    const place = `${several ? 'Cheapest: ' : ''}${set}${finish === 'foil' ? ', foil' : ''}`;
    if (!row.productId) { rest.push({ ...row, key, place: 'No price today' }); continue; } // no printing has one
    if (row.change) ranked.push({ ...row, key, place, by: row.change.tone ? (row.trend - row.line[0]) / row.line[0] : 0 });
    else rest.push({ ...row, key, place: row.trend === null ? `${place}. No usual price today` : past ? `${place}. No price from 30 days ago` : place });
  }
  ranked.sort((a, b) => b.by - a.by || a.name.localeCompare(b.name));
  rest.sort((a, b) => a.name.localeCompare(b.name));
  return { ranked: ranked.map(({ by, ...row }) => row), rest };
}

// "Read 3 days ago": the lists stay for weeks, prices do not need a fresh one.
function readText(capture, now) {
  const days = Math.floor((now - Date.parse(capture.capturedAt)) / 86400000);
  return days >= 2 ? `Read ${days} days ago` : captureAge(capture, now).text;
}

/**
 * captures(): the view of panel-captures.mjs, undefined while it is loaded. address(listId): the list on Cardmarket,
 * '' for all of them. redraw(): something changed.
 */
export function createWantsMoves({ prices, captures = () => undefined, address = () => '', redraw }) {
  let history = null, historyKey = '', token = 0, targets = null, rows = null, made = {}; // made: what targets and rows were made from
  const shown = new Set(); // "between" and "rest": what the user unfolded

  function listNow() {
    const { lists = [], selectedId } = captures() || {}, read = lists.filter(list => list.capture);
    return lists.find(list => list.id === shownList()) || read.find(list => list.id === selectedId) || read[0] || lists[0] || null;
  }

  // The history of the cards on the list, read again when the list or the stored days changed.
  async function load(guide) {
    const status = prices.status(), ids = [...new Set(targets.flatMap(one => (one.why ? [] : printingIds(guide, one.metacardId, one.scope))))];
    const key = JSON.stringify([ids, status.lastDay, status.firstDay, guide.priceGuideCreatedAt]);
    if (key === historyKey) return;
    historyKey = key;
    const mine = ++token;
    const read = await prices.historyFor(ids);
    if (mine !== token) return;
    history = read;
    redraw();
  }

  return {
    /** What the section shows, null before the lists are loaded. While it is closed nothing is read or calculated. */
    model(guide, setNames = () => null, now = Date.now()) {
      const view = captures();
      if (!view) return null;
      const list = listNow();
      const base = {
        listId: list?.id || '', name: list?.name || '', href: address(list?.id || ''), error: '',
        options: [...view.lists].sort((a, b) => a.name.localeCompare(b.name)).map(one => [one.id, one.capture ? one.name : `${one.name} (not read yet)`])
      };
      if (!isSectionOpen('wants')) return { ...base, state: 'closed' };
      if (view.loadError) return { ...base, state: 'failed' };
      const failed = (view.readErrors || []).find(one => one.url && (!list || wantsListIdOf(one.url) === list.id));
      if (failed) base.error = failed.text;
      if (!list) return { ...base, state: 'none' };
      if (!list.capture) return { ...base, state: 'unread' };
      const { wants, wantCount } = list.capture.data;
      if (made.guide !== guide || made.capture !== list.capture) { targets = wantTargets(guide, wants); rows = null; }
      load(guide);
      if (history && (!rows || made.history !== history)) rows = wantsRows(guide, targets, history, setNames());
      made = { guide, capture: list.capture, history };
      return {
        ...base, state: !history ? 'reading' : history.days.length ? 'ready' : 'no-history', age: readText(list.capture, now), ...rows,
        missing: wantCount > wants.length ? `Only ${wants.length} of ${wantCount} entries of this list could be read.` : '',
        between: shown.has('between'), others: shown.has('rest')
      };
    },
    choose(listId) {
      setShownList(String(listId)); history = null; historyKey = ''; token++;
      shown.clear();
      redraw();
    },
    opened: () => redraw(),
    unfold(part) { if (!shown.delete(part)) shown.add(part); redraw(); }
  };
}
