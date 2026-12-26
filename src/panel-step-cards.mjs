// "Look for cheaper copies" on the Plan screen: which cards of the plan are worth a look at their page on
// Cardmarket, the one press that reads those pages and then the stock of the best new sellers, and what came of
// it. Pure model + DOM + run control. What to look at: dear-cards.mjs. The requests: extension/cartforge-card-sync.js.
import { state } from './app-context.mjs?v=20261227d1';
import { currentPlanChoices, planCosts, planHold, usableCardOffers } from './candidates-flow.mjs?v=20261227d1';
import { normalizeSellerName } from './candidates.mjs?v=20261227d1';
import { CARD_PAGES_KEY, freshReadings } from './card-offers.mjs?v=20261227d1';
import { dearCards, sellersWorthReading, usualPriceFrom } from './dear-cards.mjs?v=20261227d1';
import { buildOfferGroups } from './offer-groups.mjs?v=20261227d1';
import { CARD_PAGES_PROGRESS_MESSAGE, sellerStockChannelError } from './host.mjs?v=20261227d1';
import { isCardmarketUrl, minutes } from './panel-step-stock.mjs?v=20261227d1';
import { announce } from './panel-a11y.mjs';
import { GUIDE_RUN, WATCH_RUN } from './panel-watch-check.mjs?v=20261227d1';
import { button, count, el, fold, icon, linkedAlert, mountView, panelMoney, readingStatus, refusedLink } from './panel-view.mjs?v=20261227d1';

export const PAGE_BUDGET = 100; // for one press: the card pages and the sellers after them
const MAX_CARD_PAGES = 80;
const MAX_SELLERS = 10;
const EPSILON = 0.005;
const PAUSE_MS = [2000, 4000];

// ── model ─────────────────────────────────────────────────────────────────────────────────
// What reading a card's page led to. "Nothing cheaper" needs proof: every offer was shown, or the dearest one
// shown is already too dear with the cheapest delivery.
function outcomeOf(card, { result, reading, state: ended }) {
  if (ended === 'not-found') return { text: 'Its page was not found', tone: '' };
  if (ended === 'other-card') return { text: 'Cardmarket showed another card', tone: '' };
  if (!reading) return { text: 'Not read', tone: '' };
  const ids = new Set(reading.offers.map(offer => String(offer.idArticle)));
  const taken = (result?.selectedOffers || []).find(offer => offer.source === 'candidate' && ids.has(String(offer.articleId)) && offer.cardName && reading.cardName && sameCard(offer.cardName, reading.cardName));
  if (taken) return { text: `Now ${panelMoney(taken.unitPrice)} from ${taken.sellerName}`, tone: 'good' };
  if (!reading.filterApplied) return { text: 'The page did not use the filter. Only matching offers count', tone: 'warn' };
  const all = !reading.more || (Number.isFinite(reading.lastPrice) && reading.lastPrice * card.copies + card.delivery >= card.inPlan);
  return { text: all ? `Nothing cheaper in ${count(reading.shown, 'offer')}` : `Read ${reading.shown} offers, a cheaper one may follow`, tone: '' };
}
// Which page did not use its filter, or did not say so.
function ignoredFilter(cards) {
  const names = [...new Set(cards.map(card => card.cardName))].join(' and '), page = cards.every(card => card.page === 'version') ? 'page of this one printing' : 'page';
  const silent = cards.length > 0 && cards.every(card => card.silent);
  return { strong: silent ? `The ${page} did not say which filter it used: ${names}.` : `Cardmarket did not use the filter on the ${page}: ${names}.` };
}
const plainName = name => String(name).replace(/\s*\(V\.\d+\)\s*$/i, '').toLowerCase();
const sameCard = (left, right) => plainName(left) === plainName(right);

// cards: dearCards() of the plan on screen. readings: freshReadings(). run: see createCardStep.
export function cardStepModel({ cards = [], readings = [], run = null, result = null, activePage = {}, settling = false, now = Date.now() } = {}) {
  const readingOf = new Map(readings.map(reading => [reading.key, reading]));
  if (run?.active) {
    const { current, cardCount, done, seller } = run;
    return {
      running: true, title: 'Look for cheaper copies', text: '', rows: [], alerts: [], action: null, result: null,
      status: { name: seller ? '' : current, text: seller ? 'Next: the sellers found there' : cardCount ? `card ${Math.min(done + 1, cardCount)} of ${cardCount}` : 'Reading card pages',
        percent: cardCount ? Math.round((done / cardCount) * 100) : 0, stop: { label: run.cancelling ? 'Stopping…' : 'Stop', disabled: run.cancelling } }
    };
  }
  const open = cards.filter(card => !readingOf.has(card.target.key) && !run?.failed?.includes(card.target.key)), targets = open.slice(0, MAX_CARD_PAGES), ended = run?.ended || null;
  if (!targets.length && !ended) return null;
  const sellerPages = Math.min(PAGE_BUDGET - targets.length, MAX_SELLERS * 3), pageOk = isCardmarketUrl(activePage.url);
  // Stopped before the first page was read: there is no result to talk about.
  const nothing = Boolean(ended && (ended.error || ended.reason) && !Object.values(ended.states || {}).some(state => state !== 'skipped'));
  const alerts = [];
  if (ended?.error) alerts.push({ tone: 'danger', strong: '', text: ended.error, link: refusedLink(ended.refused) });
  else if (ended?.cancelled) alerts.push({ tone: 'info', strong: 'You stopped.', text: 'The plan uses every card page read so far.' });
  else if (ended?.reason) alerts.push({ tone: 'warning', strong: 'Reading stopped early.', text: `${ended.reason}${nothing ? '' : ' The plan uses every card page read so far.'}`, link: refusedLink(ended.refused) });
  if (ended?.ignored?.length) alerts.push({ tone: 'warning', ...ignoredFilter(ended.ignored), text: 'KAIKATA left out offers from other countries, languages and conditions, so a cheaper copy can be missing.' });
  const row = card => ({
    key: card.target.key, name: card.cardName, cost: panelMoney(card.inPlan),
    note: card.shared ? `${panelMoney(card.price)}, in a parcel that costs ${panelMoney(card.shared.parcel)} for ${card.shared.cards} cards`
      : [`Card ${panelMoney(card.price)}`, card.usual !== null && card.usual < card.price - EPSILON ? `usually ${panelMoney(card.usual)}` : '', `parcel ${panelMoney(card.inPlan - card.price)}`].filter(Boolean).join(', ')
  });
  const saved = ended && !settling && Number.isFinite(result?.selectedTotal) && !result.partialPlan ? Math.round((ended.total - result.selectedTotal) * 100) / 100 : null;
  return {
    running: false, title: 'Look for cheaper copies', alerts, status: null,
    text: targets.length ? `${count(targets.length, ended ? 'more card' : 'card', ended ? 'more cards' : 'cards')} could cost less from another seller. Reads ${targets.length === 1 ? 'its page' : 'their pages'}, then the stock of the best new sellers: ${
      minutes({ minWaitSeconds: targets.length * 2, maxWaitSeconds: (targets.length + sellerPages) * 4 })}.` : '',
    rows: targets.map(row), targets: targets.map(card => card.target), cards: targets,
    action: targets.length ? { label: `Check ${count(targets.length, 'card')}`, disabled: !pageOk || settling, title: pageOk ? '' : 'Open any Cardmarket tab first' } : null,
    result: !ended || nothing ? null : {
      settling, saved: saved > EPSILON, tone: saved > EPSILON && !result.unshownCopies?.length ? 'good' : '',
      text: settling ? 'Working out the plan with these offers…' : saved === null ? '' : saved > EPSILON ? `${panelMoney(saved)} saved with what was found, shipping estimated` : 'No cheaper plan with what was found',
      side: ended.offers ? `${count(ended.offers, 'offer')} read` : '',
      rows: ended.cards.map(card => ({ key: card.target.key, name: card.cardName, ...outcomeOf(card, { result, reading: readingOf.get(card.target.key), state: ended.states[card.target.key] }) }))
    }
  };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
export function drawCardStep(root, model, run) {
  root.hidden = !model;
  mountView(root, model && { ...model, targets: undefined, cards: undefined }, () => {
    if (!model) return [];
    const { status, result } = model;
    if (status) return readingStatus(status, 'Card pages read', () => run('cancel-cards'), 'cancel-cards');
    const check = model.action && Object.assign(button('btn btn-sm btn-outline', model.action.label, () => run('check-cards'), 'check-cards'), { disabled: model.action.disabled, title: model.action.title });
    const line = ({ name, cost = '', note = '', text = '', tone = '' }) => {
      const title = el('span', 'o-name', name);
      title.title = name;
      return el('div', 'o-row c-row', title, cost && el('span', 'o-price', cost), el('span', `c-note${tone ? ` ${tone}` : ''}`, note || text));
    };
    return [
      ...model.alerts.map(linkedAlert),
      result && el('div', 'p-status', icon(result.settling ? 'loader' : result.saved ? 'check' : 'info'), el('span', result.tone ? 'p-min p-save' : 'p-min', result.text || 'Card pages read'), result.side && el('span', 'p-check-count p-end', result.side)),
      result?.rows.length > 0 && fold('card-results', { glyph: 'list', label: `${count(result.rows.length, 'card')} checked`, open: result.rows.length <= 5 }, result.rows.map(line)),
      check && el('div', 'p-option', el('span', '', el('h3', 'p-title', model.title), el('span', 'p-hint', model.text)), check),
      model.rows.length > 0 && fold('card-list', { glyph: 'search', label: model.rows.length === 1 ? 'Which card' : `Which ${model.rows.length} cards`, note: 'cost in your plan' }, model.rows.map(line))
    ];
  });
}

// ── control ───────────────────────────────────────────────────────────────────────────────
// read() → { phase, guide, activePage, result, busy (a plan is being worked out), fixed (confirmed) }. stock: createStockStep().
// run: { active, runId, tabId, parsed, current, done, cardCount, seller, cancelling, ended, failed }
export function createCardStep({
  host, read, redraw, stock, onProgress = listener => globalThis.chrome?.runtime?.onMessage?.addListener?.(listener),
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), random = Math.random
}) {
  let run = null, starting = false, sequence = 0, shown = { basis: [], cards: [] };

  // The cards of the plan on screen; the ones from before stay while a plan is being worked out.
  function cardsNow() {
    const { guide, result, activePage } = read(), choices = result && currentPlanChoices();
    if (!choices) return result ? [] : shown.cards;
    const basis = [choices, result, guide];
    if (basis.some((value, index) => value !== shown.basis[index])) {
      const costs = planCosts(), groups = state.activeDemandGroups || buildOfferGroups(state.parsed.sellers);
      const held = new Set((planHold()?.kept || []).map(entry => entry.demand)); // already in the user's cart
      shown = { basis, cards: !costs || result.partialPlan || result.shippingIncomplete ? [] : dearCards({
        ...costs, groups, result, rows: choices.cards(result).filter(row => !held.has(row.demand)), usualPrice: usualPriceFrom(guide), known: [activePage.url, state.cardmarketCartUrl]
      }) };
    }
    return shown.cards;
  }

  const mine = () => run && (run.parsed === state.parsed || run.adopted);
  function model() {
    const { phase, activePage, result, busy, fixed } = read();
    if (run?.active && mine()) return cardStepModel({ run, activePage });
    // While the sellers found there are read, their own status line speaks.
    if (fixed || phase !== 'done' || stock.model().running) return null;
    return cardStepModel({ cards: cardsNow(), readings: state.cardPages, run: mine() && !run.adopted ? run : null, result, activePage, settling: busy || !result });
  }

  // The stored pages of the last 24 hours. A changed set makes the plan stale.
  async function readings() {
    try { return freshReadings((await host.storage?.get(CARD_PAGES_KEY))?.[CARD_PAGES_KEY]); } catch { return []; }
  }
  const signature = list => list.map(({ key, capturedAt }) => `${key}|${capturedAt}`).sort().join(';');
  function use(list) {
    if (signature(list) === signature(state.cardPages)) return;
    state.cardPages = list;
    if (state.optimizationResult) state.optimizationStale = true;
  }

  async function check() {
    if (starting || run?.active) return;
    starting = true;
    try {
      const { result, activePage } = read(), now = model();
      if (!now?.targets?.length || !result) return;
      const page = await host.getActivePage();
      const { cards, targets } = now, wanted = cardsNow(), parsed = state.parsed;
      const ended = { cards, states: {}, total: result.selectedTotal, offers: 0, error: '', reason: '', cancelled: false, ignored: false };
      if (!isCardmarketUrl(page?.url)) { run = { active: false, parsed, failed: [], ended: { ...ended, cards: [], error: 'Open any Cardmarket tab, then check the cards.' } }; return; }
      const runId = `cards-${Date.now()}-${++sequence}`;
      run = { active: true, runId, tabId: page.tabId, parsed, current: cards[0].cardName, done: 0, cardCount: targets.length, reached: false, seller: false, cancelling: false, ended: null };
      redraw();
      const lost = () => ({ ok: false, error: run.reached ? 'The Cardmarket tab was navigated or closed. Every card page read so far is kept.' : sellerStockChannelError({ url: page.url }) });
      let answer;
      try { answer = await host.runCardPages({ page, runId, targets, maxPages: MAX_CARD_PAGES }); if (!answer || answer.code === 'no-script') answer = lost(); }
      catch { answer = lost(); }
      Object.assign(ended, {
        states: Object.fromEntries((answer.cards || []).map(card => [card.key, card.state])), offers: answer.offersSaved || 0,
        cancelled: answer.cancelled === true, reason: answer.stoppedReason || '', error: answer.error || '', refused: answer.refused || null, ignored: (answer.cards || []).filter(card => card.state === 'filter-ignored')
      });
      if (!answer.error && !answer.read && !answer.stoppedReason) ended.reason = '';
      const list = await readings();
      if (state.parsed !== parsed) { run = null; return; }
      if (!ended.cancelled && !ended.reason && !ended.error) await checkSellers({ list, cards: wanted, keys: new Set(targets.map(target => target.key)), left: PAGE_BUDGET - (answer.pagesFetched || 0) });
      if (state.parsed !== parsed) { run = null; return; }
      use(list);
      run = { ...run, active: false, seller: false, failed: Object.entries(ended.states).filter(([, value]) => value !== 'read' && value !== 'filter-ignored').map(([key]) => key), ended };
      announce(ended.error || (ended.reason ? 'Reading stopped early' : `${count(answer.read || 0, 'card page')} read`), { topic: 'cards' });
    } finally {
      starting = false;
      redraw();
    }
  }

  // A parcel pays off with several cards: what else do the best new sellers have of the list?
  async function checkSellers({ list, cards, keys, left }) {
    const costs = planCosts(), found = usableCardOffers(list.filter(reading => keys.has(reading.key)));
    if (!costs || left < 1 || !state.activeDemandGroups) return;
    const known = new Set([...state.parsed.sellers, ...stock.model().sellers.map(({ name }) => ({ sellerName: name }))].map(({ sellerName }) => normalizeSellerName(sellerName)));
    const sellers = sellersWorthReading({ found, cards, records: costs.records, known, limit: Math.min(MAX_SELLERS, left) });
    if (!sellers.length) return;
    run = { ...run, seller: true }; redraw();
    await wait(PAUSE_MS[0] + Math.floor(random() * (PAUSE_MS[1] - PAUSE_MS[0])));
    if (run.cancelling) return;
    use(list); // the plan waits until the sellers are read
    run = { ...run, active: false };
    await stock.checkFound({ sellers, pageBudget: left });
  }

  async function cancel() {
    if (!run?.active || run.cancelling) return;
    const { runId, tabId } = run;
    run = { ...run, cancelling: true }; redraw();
    if (run.seller) return;
    const answer = await host.cancelSellerStockSync({ tabId, runId });
    if (!answer?.ok && run?.runId === runId && run.adopted) { run = null; use(await readings()); redraw(); }
  }

  const actions = { 'check-cards': check, 'cancel-cards': cancel };
  return {
    model, handles: action => Object.hasOwn(actions, action), run: action => actions[action]?.(),
    async init() {
      use(await readings());
      onProgress(message => {
        if (message?.type !== CARD_PAGES_PROGRESS_MESSAGE || [WATCH_RUN, GUIDE_RUN].some(start => String(message.runId).startsWith(start))) return false; // the checks of the Watchlist and the Price Guide
        const { runId, tabId, progress = {} } = message;
        // A run that this panel did not start, because it was closed in between: follow it to its end.
        if (!run?.active && !starting && progress.phase !== 'finished') run = { active: true, adopted: true, runId, tabId, current: '', done: 0, cardCount: 0, reached: true, seller: false, cancelling: false, ended: null };
        if (!run?.active || run.runId !== runId) return false;
        if (progress.phase === 'finished') {
          if (run.adopted) void readings().then(list => { run = null; use(list); redraw(); });
          return false;
        }
        run = { ...run, reached: true, cardCount: progress.cardCount || run.cardCount, current: progress.cardName || run.current, done: progress.phase === 'card-complete' ? progress.cardIndex : Math.max(run.done, (progress.cardIndex || 1) - 1) };
        redraw();
        return false;
      });
    }
  };
}
