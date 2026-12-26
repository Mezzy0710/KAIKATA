// "Check in Germany" on the Watchlist: the one press that reads the pages of the cards whose price was hit, and
// what each copy costs delivered. Pure models + DOM + run control. What the pages prove, and which page comes
// next: watch-check.mjs. The requests: extension/cartforge-card-sync.js.
import { HOME_COUNTRIES, HOME_KEY, WATCH_PAGES_KEY, countryPage, nextPage } from './watch-check.mjs?v=20261229p1';
import { freshReadings } from './card-offers.mjs?v=20261229p1';
import { CARD_PAGES_PROGRESS_MESSAGE, sellerStockChannelError } from './host.mjs?v=20261229p1';
import { isCardmarketUrl } from './page-type.mjs?v=20261229p1';
import { minutes } from './panel-step-stock.mjs?v=20261229p1';
import { announce } from './panel-a11y.mjs';
import { flag } from './panel-icons.mjs?v=20261229p1';
import { button, count, el, linkedAlert, pageLink, panelMoney, readingStatus, refusedLink, select } from './panel-view.mjs?v=20261229p1';

const PAGE_BUDGET = 100; // for one press
const MAX_ROUNDS = 3; // pages per card, see watch-check.mjs
const PAUSE_MS = [2000, 4000];
export const GUIDE_RUN = 'guide-'; // the runs of the Price Guide (panel-german-offer.mjs)
export const WATCH_RUN = 'watch-'; // how the runs of this check begin; the plan's card check does not follow them

// ── model ─────────────────────────────────────────────────────────────────────────────────
// The words of a checked row. Only for a watch whose price was hit.
export function costsModel(entry, check, home) {
  const { offer, cheapest, verdict, limit, ignored, shown } = check, at = panelMoney(limit);
  const rows = [offer, check.home, cheapest].filter((one, index, list) => one && list.indexOf(one) === index).sort((a, b) => a.importTax - b.importTax || a.total - b.total);
  const more = check.leftOut && check.leftOut >= shown / 2 ? `${check.leftOut} of the ${shown} offers read are printings you left out, so Cardmarket did not show enough of the others.` : ignored ? 'Cardmarket did not use the filter, so a better copy can be missing.' : `None of the ${shown} offers read costs that little, but Cardmarket has more.`;
  const text = !rows.length && verdict === 'dear' ? 'Cardmarket shows no copy in your condition and language.'
    : [`At your price, a copy from ${home} would cost ${at} delivered.`, verdict === 'worth' ? '' : verdict === 'open' ? more : 'No offer costs that little.',
      check.homeKnown && !check.home ? `There is no copy from ${home}.` : ''].filter(Boolean).join(' ');
  return {
    status: verdict === 'worth' ? `${panelMoney(offer.total)} delivered from ${offer.country}` : verdict === 'open' ? '' : offer ? `Not worth it: ${panelMoney(offer.total)} delivered` : 'No copy in your condition and language',
    shown: verdict !== 'open' && offer ? offer.price : null,
    rows: rows.map(({ country, seller, price, delivery, total, importTax }) => ({ country, seller, price: panelMoney(price), delivery: panelMoney(delivery), total: panelMoney(total), importTax, url: countryPage(entry, country) })),
    text, hint: `Shipping and fee to Germany are estimates, for this one card in its own parcel. Checked at ${new Date(check.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`
  };
}

// hits: [{ entry, check }] of every watch whose price was hit, by the guide or an offer. pending: those a page can still tell more about.
export function checkBoxModel({ hits, pending, home, run = null }) {
  if (run?.active) {
    const { current, done, cardCount, round, cancelling } = run;
    return { running: true, status: { name: current, text: cardCount ? `card ${Math.min(done + 1, cardCount)} of ${cardCount}${round ? ', more offers' : ''}` : 'Reading card pages',
      percent: cardCount ? Math.round((done / cardCount) * 100) : 0, stop: { label: cancelling ? 'Stopping…' : 'Stop', disabled: cancelling } } };
  }
  const ended = run?.ended, alerts = [];
  if (!hits.length && !ended?.error) return null;
  if (ended?.error) alerts.push({ tone: 'danger', strong: '', text: ended.error, link: refusedLink(ended.refused) });
  else if (ended?.cancelled) alerts.push({ tone: 'info', strong: 'You stopped.', text: 'Every page read so far counts.' });
  else if (ended?.reason) alerts.push({ tone: 'warning', strong: 'Reading stopped early.', text: `${ended.reason} Every page read so far counts.`, link: refusedLink(ended.refused) });
  if (ended?.failed.length) alerts.push({ tone: 'warning', strong: '', text: `Not checked: ${ended.failed.map(({ name, why }) => `${name} (${why})`).join(', ')}.` });
  const having = verdict => hits.filter(({ check }) => check?.verdict === verdict).length, worth = having('worth'), open = having('open'), all = hits.length, asked = pending.length;
  const answer = all === 1 ? (open ? 'Cardmarket did not show enough offers to tell whether your price hit is worth it delivered.' : `Your price hit is ${worth ? '' : 'not '}worth it delivered.`)
    : `${worth || 'None'} of ${all} price hits ${worth > 1 ? 'are' : 'is'} worth it delivered${open ? `, ${open} could not be settled` : ''}.`;
  return {
    running: false, alerts, home, disabled: false, button: asked ? `Check in ${home}` : 'Check again',
    text: !all ? '' : asked ? `${count(asked, 'price hit')} may be in ${asked === 1 ? 'a country' : 'countries'} with dear shipping. Reads 1 to 3 pages per card, ${minutes({ minWaitSeconds: asked * 2, maxWaitSeconds: Math.min(PAGE_BUDGET, asked * MAX_ROUNDS) * 4 })}.`
      : answer
  };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
export function checkBoxNodes(model, act) {
  if (!model) return [];
  if (model.running) return readingStatus(model.status, 'Card pages read', () => act('cancel-check'), 'cancel-check');
  const check = button('btn btn-sm btn-outline', model.button, () => act('check-hits'), 'check-hits');
  const country = select(HOME_COUNTRIES.map(name => [name, name]), model.home, value => act('home', value), { key: 'home-country' });
  return [...model.alerts.map(linkedAlert),
    el('div', 'p-option', el('span', '', el('h3', 'p-title', 'Price hits delivered'), model.text && el('span', 'p-hint', model.text)), check,
      el('label', 'w-home', el('span', 'p-hint', 'Compare with offers from'), country))];
}

export function costNodes(costs) {
  const line = ({ country, seller, price, delivery, total, importTax, url }) => {
    const place = url ? pageLink('w-link', country, url, 'offers for this card') : el('span', '', country), sent = el('span', 's-guess', delivery);
    place.title = `${seller}: open the offers from ${country}`;
    sent.title = 'Estimated shipping and fee';
    return el('div', 'w-cost', flag(country), place, el('span', 'w-parts', price, el('span', 'sr-only', ' and delivery '), ' + ', sent), el('strong', '', total), importTax && el('span', 'w-tax', 'Import tax comes on top'));
  };
  return el('div', 'w-costs', el('span', 'p-hint', 'What it costs delivered'), ...costs.rows.map(line), el('p', 'p-hint', costs.text), costs.rows.length > 0 && el('p', 'p-hint', costs.hint));
}

// ── control ───────────────────────────────────────────────────────────────────────────────
// read() → { hits, pending, home, guide }, as shown. records(): the shipping table. refresh(): reads the stored pages into the list.
// run: { active, runId, tabId, round, current, done, cardCount, cancelling, ended }
export function createWatchCheck({
  host, read, records, redraw, refresh, onProgress = listener => globalThis.chrome?.runtime?.onMessage?.addListener?.(listener),
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), random = Math.random
}) {
  let run = null, starting = false, sequence = 0;
  const stored = async () => freshReadings((await host.storage.get(WATCH_PAGES_KEY))?.[WATCH_PAGES_KEY]);
  const FAILED = { 'not-found': 'page not found', 'other-card': 'Cardmarket showed another card', skipped: 'Cardmarket did not use the filter' };

  async function check() {
    if (starting || run?.active) return;
    starting = true;
    const ended = { cancelled: false, reason: '', error: '', failed: [] };
    try {
      const { hits, pending, home, guide } = read(), entries = (pending.length ? pending : hits).map(({ entry }) => entry);
      if (!entries.length) return;
      // Checked before: every page is read anew, so older ones do not count.
      const since = pending.length ? 0 : Date.now(), dead = new Set();
      const page = await host.getActivePage();
      if (!isCardmarketUrl(page?.url)) { run = { active: false, ended: { ...ended, error: `Open any Cardmarket tab, then check in ${home}.` } }; return; }
      run = { active: true, runId: '', tabId: page.tabId, round: 0, current: entries[0].cardName, done: 0, cardCount: 0, reached: false, cancelling: false, ended: null };
      redraw();
      let left = PAGE_BUDGET, readAny = 0;
      for (let round = 0; round < MAX_ROUNDS && left > 0; round += 1) {
        const readings = (await stored()).filter(reading => Date.parse(reading.capturedAt) >= since), next = new Map();
        for (const entry of entries) {
          const target = nextPage(entry, { readings, records: records(), home, guide }, page.url);
          if (target && !dead.has(target.key)) next.set(target.key, target);
        }
        const targets = [...next.values()].slice(0, left);
        if (!targets.length) break;
        if (round) await wait(PAUSE_MS[0] + Math.floor(random() * (PAUSE_MS[1] - PAUSE_MS[0])));
        if (run.cancelling) { ended.cancelled = true; break; }
        run = { ...run, runId: `${WATCH_RUN}${Date.now()}-${++sequence}`, round, done: 0, cardCount: targets.length, current: targets[0].cardName };
        redraw();
        const lost = () => ({ ok: false, error: run.reached ? 'The Cardmarket tab was navigated or closed. Every page read so far counts.' : sellerStockChannelError({ url: page.url }) });
        let answer;
        try { answer = await host.runCardPages({ page, runId: run.runId, targets, maxPages: left }); if (!answer || answer.code === 'no-script') answer = lost(); }
        catch { answer = lost(); }
        left -= answer.pagesFetched || 0; readAny += answer.read || 0;
        for (const { key, cardName, state } of answer.cards || []) if (FAILED[state]) { dead.add(key); ended.failed.push({ name: cardName, why: FAILED[state] }); }
        Object.assign(ended, { cancelled: answer.cancelled === true, reason: answer.stoppedReason || '', error: answer.error || '', refused: answer.refused || null });
        if (ended.cancelled || ended.reason || ended.error) break;
      }
      await refresh();
      announce(ended.error || (ended.reason ? 'Reading stopped early' : `${count(readAny, 'card page')} read`), { topic: 'watch-check' });
      run = { ...run, active: false, ended };
    } catch (error) {
      run = { active: false, ended: { ...ended, error: error?.message || 'The price hits could not be checked.' } };
    } finally {
      starting = false;
      redraw();
    }
  }

  async function cancel() {
    if (!run?.active || run.cancelling) return;
    const { runId, tabId } = run;
    run = { ...run, cancelling: true }; redraw();
    const answer = await host.cancelSellerStockSync({ tabId, runId });
    if (!answer?.ok && run?.adopted) { run = null; redraw(); }
  }

  async function setHome(country) {
    if (!HOME_COUNTRIES.includes(country) || run?.active) return;
    run = null;
    await host.storage.set({ [HOME_KEY]: country });
    await refresh();
  }

  onProgress(message => {
    if (message?.type !== CARD_PAGES_PROGRESS_MESSAGE || !String(message.runId).startsWith(WATCH_RUN)) return false;
    const { runId, tabId, progress = {} } = message;
    // A run that this panel did not start, because it was closed in between: follow it to its end.
    if (!run?.active && !starting && progress.phase !== 'finished') run = { active: true, adopted: true, runId, tabId, round: 0, current: '', done: 0, cardCount: 0, cancelling: false, ended: null };
    if (!run?.active || run.runId !== runId) return false;
    if (progress.phase === 'finished') { if (run.adopted) { run = null; redraw(); } return false; }
    run = { ...run, reached: true, cardCount: progress.cardCount || run.cardCount, current: progress.cardName || run.current, done: progress.phase === 'card-complete' ? progress.cardIndex : Math.max(run.done, (progress.cardIndex || 1) - 1) };
    redraw();
    return false;
  });

  const actions = { 'check-hits': check, 'cancel-check': cancel, home: setHome };
  return { run: () => run, handles: action => Object.hasOwn(actions, action), act: (action, value) => actions[action](value) };
}
