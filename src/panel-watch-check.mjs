// "Check in Germany" on the Watchlist: the one press that reads the pages of the cards whose price was hit, and
// what each copy costs delivered. Pure models + DOM + run control. What the pages prove, and which page comes
// next: watch-check.mjs. The requests: extension/cartforge-card-sync.js.
import { HOME_COUNTRIES, HOME_KEY, WATCH_PAGES_KEY, countryPage, nextPage } from './watch-check.mjs?v=20261230a1';
import { freshReadings } from './card-offers.mjs?v=20261230a1';
import { CARD_PAGES_PROGRESS_MESSAGE, sellerStockChannelError } from './host.mjs?v=20261230a1';
import { isCardmarketUrl } from './page-type.mjs?v=20261230a1';
import { minutes } from './panel-step-stock.mjs?v=20261230a1';
import { box, boxFold, boxHead } from './panel-box.mjs?v=20261230a1';
import { announce } from './panel-a11y.mjs';
import { flag } from './panel-icons.mjs?v=20261230a1';
import { button, count, el, pageLink, panelMoney, refusedLink, select } from './panel-view.mjs?v=20261230a1';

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
    : [`At your price, a copy from ${home} would cost ${at} with shipping.`, verdict === 'worth' ? '' : verdict === 'open' ? more : 'No offer costs that little.',
      check.homeKnown && !check.home ? `There is no copy from ${home}.` : ''].filter(Boolean).join(' ');
  return {
    // null: the row says the figures itself, from `shown` and `shipping`.
    status: verdict !== 'open' && !offer ? 'No copy in your condition and language' : null, shipping: verdict !== 'open' && offer ? panelMoney(offer.delivery) : '',
    shown: verdict !== 'open' && offer ? offer.price : null,
    rows: rows.map(({ country, seller, price, delivery, total, importTax }) => ({ country, seller, price: panelMoney(price), delivery: panelMoney(delivery), total: panelMoney(total), importTax, url: countryPage(entry, country) })),
    text, hint: `Shipping is an estimate for this one card, with the fee. Checked at ${new Date(check.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`
  };
}

// hits: [{ entry, check }] of every watch whose price was hit, by the guide or an offer. pending: those a page can still tell more about.
// needs: what the user has to know about the last check, for the amber box of the screen.
export function checkBoxModel({ hits, pending, home, run = null }) {
  if (run?.active) {
    const { current, done, cardCount, round, cancelling } = run;
    return { running: true, title: 'Checking prices with shipping', sub: cardCount ? `Card ${Math.min(done + 1, cardCount)} of ${cardCount}${round ? ', more offers' : ''}` : 'Reads the pages of these cards', text: current ? `Reading offers for ${current}` : 'Reading offers',
      percent: cardCount ? Math.round((done / cardCount) * 100) : 0, stop: { label: cancelling ? 'Stopping…' : 'Stop', disabled: cancelling } };
  }
  const ended = run?.ended, needs = [], link = refusedLink(ended?.refused), kept = 'What was read so far counts.';
  if (!hits.length && !ended?.error) return null;
  const trouble = ended?.error || ended?.reason;
  if (trouble) needs.push({ key: 'watch-check', title: ended.refused ? 'Cardmarket refused a page' : ended.error ? 'The check could not run' : 'The check stopped early', text: `${trouble}${ended.error ? '' : ` ${kept}`}`, actions: link ? [{ href: link.href, label: link.label }] : [] });
  if (ended?.failed.length) needs.push({ key: 'watch-failed', title: `${count(ended.failed.length, 'card')} could not be checked`, text: `${ended.failed.map(({ name, why }) => `${name}: ${why}`).join('. ')}.` });
  if (!hits.length) return { running: false, needs, home, hidden: true };
  const having = verdict => hits.filter(({ check }) => check?.verdict === verdict).length, worth = having('worth'), open = having('open'), all = hits.length, asked = pending.length;
  const unsure = open ? `${all === 1 ? 'Cardmarket' : `For ${count(open, 'card')} Cardmarket`} did not show enough offers to tell.` : '';
  const last = hits.map(({ check }) => Date.parse(check?.at) || 0).reduce((one, two) => Math.max(one, two), 0);
  return {
    running: false, needs, home, asked, stopped: ended?.cancelled ? `You stopped. ${kept}` : '',
    title: asked ? 'Still cheap with shipping?' : all === 1 ? (worth ? 'Your card is still cheap with shipping' : open ? 'Not clear if it is cheap with shipping' : 'Your card is too dear with shipping') : `${worth || 'None'} of ${all} ${worth > 1 ? 'are' : 'is'} still cheap with shipping`,
    sub: asked ? `${count(asked, 'card')}${asked < all ? ' not checked yet' : ''}, ${minutes({ minWaitSeconds: asked * 2, maxWaitSeconds: Math.min(PAGE_BUDGET, asked * MAX_ROUNDS) * 4 })}` : last ? `Checked at ${new Date(last).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : '',
    text: asked ? `The price list covers all of Europe and every condition, and a cheap copy can come with expensive shipping. KAIKATA can look at the offers for ${asked === 1 ? 'this card' : `these ${asked} cards`} and show what a copy costs you with shipping. It buys nothing.`
      : ['KAIKATA read the offers in the condition and language you accept and added estimated shipping to Germany.', unsure].filter(Boolean).join(' '),
    button: asked ? `Check ${count(asked, 'card')}` : 'Check again'
  };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
export function checkBoxNodes(model, act) {
  if (!model || model.hidden) return [];
  if (model.running) {
    const stop = Object.assign(button('btn btn-sm btn-outline', model.stop.label, () => act('cancel-check'), 'cancel-check'), { disabled: model.stop.disabled });
    const fill = el('span'), bar = el('div', 'progress', fill);
    fill.style.width = `${model.percent}%`;
    bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', 'Card pages read'); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100'); bar.setAttribute('aria-valuenow', String(model.percent));
    return [box(boxHead({ glyph: 'package', color: 'blue', title: model.title, sub: model.sub }, stop), bar, el('div', 'x-body', el('p', '', model.text)))];
  }
  const check = button('btn btn-sm btn-outline', model.button, () => act('check-hits'), 'check-hits');
  const country = select(HOME_COUNTRIES.map(name => [name, name]), model.home, value => act('home', value), { key: 'home-country' });
  const body = [model.stopped && el('p', 'x-lead', model.stopped), el('p', '', model.text), el('label', 'w-home', el('span', '', 'Compare with a copy from'), country), el('div', 'x-acts', check)];
  const head = { glyph: 'package', color: 'blue', title: model.title, sub: model.sub };
  return [box(...(model.asked ? [boxHead(head), el('div', 'x-body', ...body)] : [boxFold('watch-checked', head, body)]))];
}

export function costNodes(costs) {
  const line = ({ country, seller, price, delivery, total, importTax, url }) => {
    const place = url ? pageLink('w-link', country, url, 'offers for this card') : el('span', '', country), sent = el('span', 's-guess', delivery);
    place.title = `${seller}: open the offers from ${country}`;
    sent.title = 'Estimated shipping, with the fee';
    return el('div', 'w-cost', flag(country), place, el('span', 'w-parts', price, el('span', 'sr-only', ' and shipping '), ' + ', sent), el('strong', '', total), importTax && el('span', 'w-tax', 'Import tax comes on top'));
  };
  return el('div', 'w-costs', el('h3', 'w-q', 'With shipping to Germany'), ...costs.rows.map(line), el('p', 'x-small', costs.text), costs.rows.length > 0 && el('p', 'x-small', costs.hint));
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
      if (!isCardmarketUrl(page?.url)) { run = { active: false, ended: { ...ended, error: 'Open any Cardmarket page in this window, then press Check again.' } }; return; }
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
        const lost = () => ({ ok: false, error: run.reached ? 'The Cardmarket tab was moved to another page or closed. What was read so far counts.' : sellerStockChannelError({ url: page.url }) });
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
      run = { active: false, ended: { ...ended, error: error?.message || 'The cards could not be checked.' } };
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
