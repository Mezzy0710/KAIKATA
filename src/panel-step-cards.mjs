// The cards part of the search on the Plan screen (panel-plan-search.mjs): which cards of the plan are worth a look
// at their page on Cardmarket, the run that reads those pages and then the stock of the best new sellers, and what
// came of it. Pure model + run control. What to look at: dear-cards.mjs. The requests: extension/cartforge-card-sync.js.
import { state } from './app-context.mjs?v=20261230a1';
import { currentPlanChoices, planCosts, planHold, usableCardOffers } from './candidates-flow.mjs?v=20261230a1';
import { normalizeSellerName } from './candidates.mjs?v=20261230a1';
import { CARD_PAGES_KEY, freshReadings } from './card-offers.mjs?v=20261230a1';
import { dearCards, sellersWorthReading, usualPriceFrom } from './dear-cards.mjs?v=20261230a1';
import { buildOfferGroups } from './offer-groups.mjs?v=20261230a1';
import { CARD_PAGES_PROGRESS_MESSAGE, sellerStockChannelError } from './host.mjs?v=20261230a1';
import { isCardmarketUrl, troubleOf } from './panel-step-stock.mjs?v=20261230a1';
import { announce } from './panel-a11y.mjs';
import { GUIDE_RUN, WATCH_RUN } from './panel-watch-check.mjs?v=20261230a1';
import { count, panelMoney } from './panel-view.mjs?v=20261230a1';

const MAX_CARD_PAGES = 80;
const MAX_SELLERS = 10;
const PAUSE_MS = [2000, 4000];

// ── model ─────────────────────────────────────────────────────────────────────────────────
const plainName = name => String(name).replace(/\s*\(V\.\d+\)\s*$/i, '').toLowerCase();
const sameCard = (left, right) => plainName(left) === plainName(right);
const taken = (result, reading) => {
  const ids = new Set(reading.offers.map(offer => String(offer.idArticle)));
  return (result?.selectedOffers || []).find(offer => offer.source === 'candidate' && ids.has(String(offer.articleId)) && offer.cardName && reading.cardName && sameCard(offer.cardName, reading.cardName));
};

// What reading a card's page led to, and why it was not enough. "Nothing cheaper" needs proof: every offer was
// shown, or the dearest one shown is already too dear with the cheapest delivery.
function outcomeOf(card, { result, reading, state: ended, silent = false }) {
  if (ended === 'not-found') return { text: 'page not found', tone: '', why: '' };
  if (ended === 'other-card') return { text: 'not checked', tone: '', why: 'Cardmarket showed another card.' };
  if (!reading) return { text: 'not checked', tone: '', why: '' };
  const offer = taken(result, reading);
  if (offer) return { text: `now ${panelMoney(offer.unitPrice)}, in your plan`, tone: 'good', why: '', productId: String(offer.productId || ''), set: offer.setName || '' };
  if (!reading.filterApplied) return { text: 'not fully checked', tone: '', why: `${silent ? 'The page did not say which filter it used' : 'Cardmarket ignored the filter for country and language'}, so a cheaper copy can be missing.` };
  const all = !reading.more || (Number.isFinite(reading.lastPrice) && reading.lastPrice * card.copies + card.delivery >= card.inPlan);
  return all ? { text: 'nothing cheaper', tone: '', why: '' } : { text: 'not fully checked', tone: '', why: `Only the first ${count(reading.shown, 'offer')} could be read. A cheaper one may follow.` };
}

// cards: dearCards() of the plan on screen. readings: freshReadings(). run: see createCardStep.
// open: the ones whose page was not read yet. results: what the pages read so far led to.
export function cardStepModel({ cards = [], readings = [], run = null, result = null } = {}) {
  const readingOf = new Map(readings.map(reading => [reading.key, reading]));
  if (run?.active) {
    const { current, cardCount, done, seller, cancelling, adopted = false } = run;
    return { running: true, adopted, current, done, total: cardCount, seller, cancelling, open: [], targets: [], cards: [], results: [], offers: 0, trouble: null, stopped: false };
  }
  const open = cards.filter(card => !readingOf.has(card.target.key) && !run?.failed?.includes(card.target.key)).slice(0, MAX_CARD_PAGES), ended = run?.ended || null;
  // After a reload there is no run in memory, only what was read.
  const looked = [...(ended?.cards || []), ...cards.filter(card => readingOf.has(card.target.key)), ...readings.filter(reading => taken(result, reading)).map(reading => ({ cardName: reading.cardName, target: { key: reading.key } }))];
  const waiting = new Set(open.map(card => card.target.key)); // still to be read, so there is nothing to say about them
  const results = [...new Map(looked.map(card => [card.target.key, card])).values()].filter(card => !waiting.has(card.target.key)).map(card => {
    const { key } = card.target, reading = readingOf.get(key), ignored = ended?.ignored?.find(one => one.key === key);
    return { key, name: card.cardName, productId: card.productId || '', set: card.set || '', ...outcomeOf(card, { result, reading, state: ended?.states?.[key], silent: ignored?.silent === true }) };
  });
  return {
    running: false, adopted: false, current: '', done: 0, total: 0, seller: false, cancelling: false, open: open.map(card => ({ key: card.target.key, name: card.cardName, productId: card.productId || '', set: card.set || '' })),
    targets: open.map(card => card.target), cards: open, results, offers: readings.filter(reading => results.some(one => one.key === reading.key)).reduce((sum, reading) => sum + (reading.shown || 0), 0),
    trouble: troubleOf(ended && { ...ended, started: Object.values(ended.states || {}).some(one => one !== 'skipped') }), stopped: ended?.cancelled === true
  };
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
    const { phase, result, fixed } = read();
    if (run?.active && mine()) return cardStepModel({ run });
    if (fixed || phase !== 'done') return null;
    return cardStepModel({ cards: cardsNow(), readings: state.cardPages, run: mine() && !run.adopted ? run : null, result });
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

  // pageBudget: how many pages are left for the card pages and the sellers after them. Resolves to { pages, ended }:
  // ended is null when all went well.
  async function check({ pageBudget }) {
    const nothing = { pages: 0, ended: null };
    if (starting || run?.active || pageBudget < 1) return nothing;
    starting = true;
    try {
      const { result, activePage } = read(), now = model();
      if (!now?.targets.length || !result) return nothing;
      const page = await host.getActivePage();
      const cards = now.cards.slice(0, pageBudget), targets = now.targets.slice(0, pageBudget), wanted = cardsNow(), parsed = state.parsed;
      const ended = { cards, states: {}, error: '', reason: '', cancelled: false, ignored: [] };
      if (!isCardmarketUrl(page?.url)) { run = { active: false, parsed, failed: [], ended: { ...ended, cards: [], error: 'Open any Cardmarket tab, then press again.' } }; return { pages: 0, ended: run.ended }; }
      const runId = `cards-${Date.now()}-${++sequence}`;
      run = { active: true, runId, tabId: page.tabId, parsed, current: cards[0].cardName, done: 0, cardCount: targets.length, reached: false, seller: false, cancelling: false, ended: null };
      redraw();
      const lost = () => ({ ok: false, error: run.reached ? 'The Cardmarket tab was navigated or closed. Every card page read so far is kept.' : sellerStockChannelError({ url: page.url }) });
      let answer;
      try { answer = await host.runCardPages({ page, runId, targets, maxPages: Math.min(MAX_CARD_PAGES, pageBudget) }); if (!answer || answer.code === 'no-script') answer = lost(); }
      catch { answer = lost(); }
      Object.assign(ended, {
        states: Object.fromEntries((answer.cards || []).map(card => [card.key, card.state])),
        cancelled: answer.cancelled === true, reason: answer.stoppedReason || '', error: answer.error || '', refused: answer.refused || null, ignored: (answer.cards || []).filter(card => card.state === 'filter-ignored')
      });
      if (!answer.error && !answer.read && !answer.stoppedReason) ended.reason = '';
      const list = await readings();
      let pages = Number(answer.pagesFetched) || 0, after = null;
      if (state.parsed !== parsed) { run = null; return { pages, ended }; }
      if (!ended.cancelled && !ended.reason && !ended.error) after = await checkSellers({ list, cards: wanted, keys: new Set(targets.map(target => target.key)), left: pageBudget - pages });
      if (state.parsed !== parsed) { run = null; return { pages, ended }; }
      pages += after?.pages || 0;
      use(list);
      run = { ...run, active: false, seller: false, failed: Object.entries(ended.states).filter(([, value]) => value !== 'read' && value !== 'filter-ignored').map(([key]) => key), ended };
      announce(ended.error || (ended.reason ? 'Reading stopped early' : `${count(answer.read || 0, 'card page')} read`), { topic: 'cards' });
      return { pages, ended: ended.cancelled || ended.reason || ended.error ? ended : after?.ended || null };
    } finally {
      starting = false;
      redraw();
    }
  }

  // A parcel pays off with several cards: what else do the best new sellers have of the list?
  async function checkSellers({ list, cards, keys, left }) {
    const costs = planCosts(), found = usableCardOffers(list.filter(reading => keys.has(reading.key)));
    if (!costs || left < 1 || !state.activeDemandGroups) return null;
    const known = new Set([...state.parsed.sellers, ...stock.model().sellers.map(({ name }) => ({ sellerName: name }))].map(({ sellerName }) => normalizeSellerName(sellerName)));
    const sellers = sellersWorthReading({ found, cards, records: costs.records, known, limit: Math.min(MAX_SELLERS, left) });
    if (!sellers.length) return null;
    run = { ...run, seller: true }; redraw();
    await wait(PAUSE_MS[0] + Math.floor(random() * (PAUSE_MS[1] - PAUSE_MS[0])));
    if (run.cancelling) return { pages: 0, ended: { cancelled: true } };
    use(list); // the plan waits until the sellers are read
    run = { ...run, active: false };
    return stock.check({ found: sellers, pageBudget: left });
  }

  async function cancel() {
    if (!run?.active || run.cancelling) return;
    const { runId, tabId } = run;
    run = { ...run, cancelling: true }; redraw();
    if (run.seller) return;
    const answer = await host.cancelSellerStockSync({ tabId, runId });
    if (!answer?.ok && run?.runId === runId && run.adopted) { run = null; use(await readings()); redraw(); }
  }

  return {
    model, check, cancel,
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
