// The one search of the Plan screen: "Find a cheaper way". One press reads the sellers of the cart or Wizard result
// (panel-step-stock.mjs), then the pages of cards that cost a lot (panel-step-cards.mjs), then the sellers with the
// most cards of the list, at most 100 pages in all. Pure model + DOM + the order of the work. It sends nothing itself.
import { announce } from './panel-a11y.mjs';
import { boxFold, boxHead, boxRow, box } from './panel-box.mjs?v=20261230a1';
import { cameraButton } from './panel-card-picture.mjs?v=20261230a1';
import { minutes } from './panel-step-stock.mjs?v=20261230a1';
import { button, count, el, mountView, pageLink } from './panel-view.mjs?v=20261230a1';

export const PAGE_BUDGET = 100; // for one press, all three parts together
const PAUSE_MS = [2000, 4000]; // between two parts, as between two pages
const SECONDS_PER_PAGE = 4;

// ── model ─────────────────────────────────────────────────────────────────────────────────
const clock = time => new Date(time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const untilText = (until, now) => `${new Date(until).toDateString() === new Date(now).toDateString() ? 'today' : 'tomorrow'}, ${clock(until)}`;
const owner = wizard => (wizard ? 'Your Wizard’s' : 'Your cart’s');
const plural = (number, word) => (number === 1 ? word : `${word}s`);
const MOST = 'Sellers with many of your cards';

// What is still open and could be read with one more press.
const openWork = ({ check, cards }) => ({ own: check.remaining, cards: cards?.open.length || 0, most: check.more?.state === 'ready' ? check.more.open : 0 });

// check: stockStepModel(). cards: cardStepModel(), null before there is a plan. run: { active, part, stopping } of
// createPlanSearch. order: { copies, missing, choices } of the plan on screen. proof: what the exact calculation says.
export function searchModel({ check, cards = null, run = null, wizard = false, order = null, proof = '', waiting = false, now = Date.now() } = {}) {
  if (!check) return null;
  const { own, extra, more, phase, editable } = check, open = openWork({ check, cards }), left = open.own + open.cards + open.most;
  const running = run?.active === true || check.running || check.ending || cards?.running === true, compared = check.compared, all = check.total + open.most;
  const base = { hints: check.hints, actions: check.actions.map(({ action, label, disabled }) => ({ action, label, disabled })) };
  const listed = { missing: 'missing', old: 'old' }[more?.state] || '';
  const table = !more ? null : { state: more.state, here: more.here, href: more.href, reading: more.reading, open: open.most };

  if (running) {
    // A run that this panel only follows (reopened during it) has no order of its own.
    const part = run?.active ? run.part : cards?.running ? 'cards' : !check.current || own.names.length < own.total ? 'own' : 'most';
    const mostTotal = Math.max(run?.most || 0, open.most), mostRead = part === 'most' ? Math.max(0, mostTotal - open.most) : 0;
    const cardsTotal = cards?.running ? cards.total : run?.cards || 0, cardsDone = part === 'most' ? cardsTotal : cards?.running ? cards.done : part === 'cards' ? cardsTotal : 0;
    const ownDone = part === 'own' ? own.read : own.total, units = own.total + cardsTotal + mostTotal, done = ownDone + cardsDone + mostRead;
    const seconds = (units - done) * SECONDS_PER_PAGE, name = check.current || (cards?.running ? cards.current : '');
    const state = one => { const order = ['own', 'cards', 'most']; return order.indexOf(one) < order.indexOf(part) ? 'done' : one === part ? 'now' : 'open'; };
    return {
      ...base, hints: [], actions: [], mode: 'running', stop: { label: run?.stopping || check.cancelling || cards?.cancelling ? 'Stopping…' : 'Stop', disabled: Boolean(run?.stopping || check.cancelling || cards?.cancelling) },
      left: check.ending || waiting && !check.running && !cards?.running ? 'working out the cheapest way' : seconds < 60 ? 'less than 1 min left' : `about ${Math.ceil(seconds / 60)} min left`,
      percent: units ? Math.round((done / units) * 100) : 0,
      at: check.running ? name ? `Looking for your cards at ${name}` : 'Looking for your cards at more sellers' : cards?.running ? cards.seller ? 'Next: the best sellers found there' : name ? `Looking for a cheaper copy of ${name}` : 'Looking for cheaper copies' : 'Working out the cheapest way to buy with what was found',
      parts: [
        { state: state('own'), title: `${owner(wizard)} ${plural(own.total, 'seller')}`, value: `${ownDone} of ${own.total}` },
        { state: state('cards'), title: 'Your most expensive cards', value: cardsTotal ? `${cardsDone} of ${cardsTotal}` : '' },
        ...(mostTotal ? [{ state: state('most'), title: MOST, value: `${mostRead} of ${mostTotal}` }] : [])
      ]
    };
  }

  const pageBlocked = check.blocked || (check.pageOk ? '' : 'Open any Cardmarket tab first');
  if (phase === 'before') {
    // The dear cards are only known with a plan: up to all cards of the order, with sellers found there.
    const plan = more?.state === 'ready' ? more.plan : check.plan, pages = Math.min(PAGE_BUDGET, plan.maxPages + Math.min(order?.cards || 0, 15));
    return {
      ...base, mode: 'before', own: own.total, wizard, table, takes: check.blocked ? '' : `Takes ${minutes({ minWaitSeconds: plan.minWaitSeconds, maxWaitSeconds: pages * SECONDS_PER_PAGE })}`,
      known: own.read ? `${own.read === own.total ? own.total === 1 ? 'Read' : 'All read' : `${own.read} read`} ${check.oldest || 'just now'}` : '',
      start: { label: 'Find a cheaper way', action: 'search', disabled: Boolean(pageBlocked), note: pageBlocked }
    };
  }
  const skipped = phase === 'skipped', next = editable && (left || skipped) ? {
    action: 'search', disabled: Boolean(pageBlocked), title: pageBlocked,
    label: skipped ? 'Find a cheaper way' : open.own ? 'Continue comparing' : open.most ? `Compare ${count(open.most, 'more seller')}` : `Look for ${count(open.cards, 'more card')}`
  } : null;
  if (skipped) return { ...base, mode: 'skipped', title: 'Not compared with other sellers', sub: 'There may be a cheaper way to buy', next };
  const part = check.own.total - check.own.read, cut = open.own > 0;
  return {
    ...base, mode: 'done', wizard, title: cut ? `Only ${compared} of ${all} sellers compared` : `${count(compared, 'seller')} compared`,
    sub: cut ? 'There may be a cheaper way to buy' : waiting ? 'Working out the cheapest way to buy' : order?.missing ? `${count(order.missing, 'copy', 'copies')} not found` : order?.choices ? `With ${count(order.choices, 'change')} of yours`
      : `Cheapest way found to buy your ${count(order?.copies || 0, 'card')}`,
    lead: cut ? 'KAIKATA was looking for a cheaper way to buy your cards. These parts are still open.' : 'KAIKATA looked for your cards at these sellers and worked out the cheapest way to buy them, shipping included.',
    own: { ...own, open: part }, extra, cards: cards ? { open: cards.open, results: cards.results, offers: cards.offers } : null, table: listed || open.most ? table : null, proof,
    until: check.until ? `These offers count until ${untilText(check.until, now)}. After that you can compare again.` : '', next
  };
}

// What stopped the search, for the amber box. Only while there is something left to read.
export function searchTrouble({ check, cards = null, model }) {
  const trouble = check?.trouble || cards?.trouble, next = model?.next || (model?.start && { ...model.start, label: 'Try again' });
  if (!trouble || model?.mode === 'running') return null;
  return { key: 'search', title: trouble.title, text: trouble.text, actions: [trouble.link && { label: 'Open the page ↗', href: trouble.link }, next && { ...next }].filter(Boolean) };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
const cardLine = ({ key, name, productId, set, text, tone, why }) => {
  const title = el('span', 'cut', name);
  title.title = name;
  return el('div', '', el('div', 'x-card', cameraButton({ productId, name, set, key: `search-${key}` }), title, el('span', tone === 'good' ? 'x-good' : '', text)), why && el('span', 'x-small', why));
};
const small = text => text && el('span', 'x-small', text);

function tableAction(table, run) {
  if (table.state === 'ready' || table.state === 'read') return '';
  return table.here ? Object.assign(button('btn btn-sm btn-outline', table.reading ? 'Reading…' : 'Read these sellers', () => run('read-sellers'), 'read-sellers'), { disabled: table.reading })
    : pageLink('btn btn-sm btn-outline', 'Open list ↗', table.href, 'your wants list on Cardmarket');
}
const tableText = table => (table.here ? 'Press “Load sellers with most cards” at the bottom of this page. Then read them here.' : 'Optional. Cardmarket names them on your wants list: press “Load sellers with most cards” there.');

function before(model, run) {
  const { own, wizard, table } = model;
  return [boxHead({ glyph: 'search', color: 'blue', title: 'Can this order get cheaper?', sub: model.takes }), el('div', 'x-body',
    el('p', 'x-lead', 'KAIKATA looks for your cards at more sellers on Cardmarket and works out the cheapest way to buy them, shipping included. It only reads pages and buys nothing. If nothing is cheaper, your order stays as it is.'),
    boxRow({ glyph: 'store', title: `${owner(wizard)} ${count(own, 'seller')}`, value: model.known, text: 'Two cards from one seller save a shipment.' }),
    boxRow({ glyph: 'search', title: 'Your most expensive cards', text: 'Another seller may have a cheaper copy.' }),
    table && (table.state === 'ready' ? boxRow({ glyph: 'package', title: `${count(table.open, 'seller')} with many of your cards`, text: 'One of them may replace several others.' })
      : boxRow({ glyph: 'package', title: MOST, value: tableAction(table, run), text: tableText(table) })))];
}

function running(model, run) {
  const stop = Object.assign(button('btn btn-sm btn-outline', model.stop.label, () => run('stop-search'), 'stop-search'), { disabled: model.stop.disabled });
  const fill = el('span'), bar = el('div', 'progress', fill), glyphs = { done: ['check', 'good'], now: ['loader', ''], open: ['dot', ''] };
  fill.style.width = `${model.percent}%`;
  for (const [name, value] of Object.entries({ role: 'progressbar', 'aria-label': 'Search', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(model.percent) })) bar.setAttribute(name, value);
  return [boxHead({ glyph: 'search', color: 'blue', title: 'Looking for a cheaper way to buy', sub: model.left }, stop), bar, el('div', 'x-body', el('p', 'x-lead', model.at),
    ...model.parts.map(({ state, title, value }) => boxRow({ glyph: glyphs[state][0], tone: glyphs[state][1], title, value })))];
}

const troubled = (list, what) => list.length > 0 && el('div', '', small(`${what} at ${count(list.length, 'seller')}:`), ...list.map(({ name, detail }) => small(`${name}: ${detail}`)));
function done(model, run) {
  const { own, extra, cards, table, wizard } = model;
  const cut = 'KAIKATA could not read every offer. Trying again would not change that';
  const rows = [el('p', 'x-lead', model.lead),
    boxRow({ glyph: own.open ? 'info' : 'check', tone: own.open ? '' : 'good', title: `${owner(wizard)} ${count(own.total, 'seller')}`, value: own.open ? `${own.read} compared` : own.total === 1 ? 'compared' : 'all compared', text: own.names.join(', ') },
      troubled(own.stays, cut), troubled(own.failed, 'The page could not be read')),
    cards && (cards.results.length || cards.open.length) ? boxRow({ glyph: cards.results.length && !cards.open.length ? 'check' : 'dot', tone: cards.results.length && !cards.open.length ? 'good' : '', title: 'Your most expensive cards', value: cards.offers ? count(cards.offers, 'offer') : 'not yet' },
      ...cards.results.map(cardLine), ...cards.open.slice(0, 10).map(card => cardLine({ ...card, text: 'not checked yet', tone: '', why: '' })))
      : cards && boxRow({ glyph: 'check', tone: 'good', title: 'Your most expensive cards', value: 'all fairly priced' }),
    extra.total > 0 && boxRow({ glyph: 'check', tone: 'good', title: `${count(extra.total, 'other seller')} with your cards`, value: extra.read === extra.total ? extra.total === 1 ? 'compared' : 'all compared' : `${extra.read} compared` }, troubled(extra.stays, cut), troubled(extra.failed, 'The page could not be read')),
    table && boxRow({ glyph: 'dot', title: table.state === 'ready' ? `${count(table.open, 'seller')} with many of your cards` : MOST, value: table.state === 'ready' ? 'not yet' : tableAction(table, run), text: table.state === 'ready' ? 'One of them may replace several others.' : tableText(table) }),
    small(model.proof), small(model.until), ...model.hints.map(small)];
  return boxFold('plan-search', { glyph: 'search', color: 'blue', title: model.title, sub: model.sub }, rows.filter(Boolean));
}

const said = new WeakMap(); // screen → what was read aloud last
export function drawSearch(root, model, run) {
  root.hidden = !model;
  mountView(root, model, () => {
    if (!model) return [];
    const press = one => Object.assign(button('btn btn-sm btn-outline', one.label, () => run(one.action), `search-${one.action}`), { disabled: one.disabled, title: one.title || '' });
    const presses = [model.next, ...model.actions].filter(Boolean);
    const body = model.mode === 'before' ? before(model, run) : model.mode === 'running' ? running(model, run) : model.mode === 'skipped' ? [boxHead({ glyph: 'search', color: 'blue', title: model.title, sub: model.sub })] : [done(model, run)];
    return [box(...body, presses.length > 0 && el('div', 'x-press', ...presses.map(press), model.next?.disabled && small(model.next.title)))];
  });
  const words = model?.mode === 'running' ? model.at : '';
  if (words && words !== said.get(root)) announce(words, { topic: 'search' });
  said.set(root, words);
}

// ── control ───────────────────────────────────────────────────────────────────────────────
// settled(): resolves once the plan is worked out with everything read so far. read() → { parsed, result }.
// finished(how, before): says how it ended: "done", "stopped", "limit" or "trouble".
export function createPlanSearch({ stock, cards, read, settled, redraw, finished = () => {}, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), random = Math.random }) {
  let run = null;

  async function start() {
    if (run?.active || stock.model().running || cards.model()?.running) return;
    const { parsed, result: before } = read();
    run = { active: true, stopping: false, part: 'own', most: 0, cards: 0 };
    redraw();
    let used = 0, how = 'done';
    // One part after the other, each with the pages that are left. The parts most likely to help come first.
    const parts = [
      ['own', () => stock.model().remaining > 0 || stock.model().phase !== 'done', pageBudget => stock.check({ pageBudget })],
      ['cards', () => { run.cards = cards.model()?.open.length || 0; return run.cards > 0; }, pageBudget => cards.check({ pageBudget })],
      ['most', () => { run.most = stock.model().more?.state === 'ready' ? stock.model().more.open : 0; return run.most > 0; }, pageBudget => stock.check({ more: true, pageBudget })]
    ];
    try {
      for (const [part, open, work] of parts) {
        if (part !== 'own') await settled(); // which cards are dear is only known with a plan
        if (run.stopping || read().parsed !== parsed) { how = 'stopped'; break; }
        if (!open()) continue;
        run.part = part;
        if (used >= PAGE_BUDGET) { how = 'limit'; break; }
        redraw();
        if (used) await wait(PAUSE_MS[0] + Math.floor(random() * (PAUSE_MS[1] - PAUSE_MS[0])));
        if (run.stopping) { how = 'stopped'; break; }
        const { pages, ended } = await work(PAGE_BUDGET - used);
        used += pages;
        // The first refusal, error or stop ends the whole search. What was read counts.
        if (ended) { how = ended.cancelled ? 'stopped' : ended.limit ? 'limit' : 'trouble'; break; }
      }
      await settled();
    } finally {
      const same = read().parsed === parsed;
      run = null;
      redraw();
      if (same) finished(how, { before, used });
    }
  }

  async function stop() {
    if (run) { run.stopping = true; redraw(); }
    await cards.cancel();
    await stock.cancel();
  }

  return { start, stop, get run() { return run; } };
}
