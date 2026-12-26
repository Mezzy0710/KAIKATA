// "Find the lowest German copy" in the Price Guide: words, DOM and the one press that reads one page of
// Cardmarket. What the page proves: german-offer.mjs. The request: extension/cartforge-card-sync.js.
import { GERMANY, germanTarget } from './german-offer.mjs?v=20261228b1';
import { WATCH_PAGES_KEY, countryPage } from './watch-check.mjs?v=20261228b1';
import { GUIDE_RUN } from './panel-watch-check.mjs?v=20261228b1';
import { sellerStockChannelError } from './host.mjs?v=20261228b1';
import { isCardmarketUrl } from './page-type.mjs?v=20261228b1';
import { announce } from './panel-a11y.mjs';
import { button, el, linkedAlert, pageLink, panelMoney, readingStatus, refusedLink } from './panel-view.mjs?v=20261228b1';

const FAILED = { 'not-found': 'Cardmarket has no page with this address.', 'other-card': 'Cardmarket showed another card.', skipped: 'Cardmarket did not use the filter.' };
const DOUBTS = {
  filter: 'Cardmarket did not use the filter KAIKATA asked for, so a cheaper German copy can be missing.',
  unread: 'One of the offers could not be read, so a cheaper German copy can be missing.',
  more: 'Cardmarket has more offers than the page shows.'
};

// ── model ─────────────────────────────────────────────────────────────────────────────────
// lowest: germanOffer(). run: of createGermanCheck(). Only the run of this very card shows here.
export function germanModel(entry, lowest, run) {
  const key = germanTarget(entry)?.key;
  if (!key) return null;
  const mine = run?.key === key ? run : null;
  if (mine?.active) return { running: true, status: { name: '', text: 'Reading the German offers', percent: 50, stop: { label: mine.cancelling ? 'Stopping…' : 'Stop', disabled: mine.cancelling } } };
  const base = { running: false, alert: mine?.error ? { tone: 'danger', strong: '', text: mine.error, link: refusedLink(mine.refused) } : null, busy: run?.active === true };
  if (!lowest) return { ...base, button: 'Find the lowest German copy', text: 'Reads one page of offers on Cardmarket.', rows: [], url: '' };
  const { offer, better, proven, why, shown } = lowest;
  const row = (one, label) => ({ label, price: panelMoney(one.price), about: [one.condition, one.language, one.seller && `from ${one.seller}`].filter(Boolean).join(', '), total: panelMoney(one.total) });
  const none = proven ? 'No German seller offers this card right now.' : why === 'more' ? `None of the ${shown} cheapest offers read is a German copy like this.` : 'No German copy was found.';
  return {
    ...base, button: 'Read again', url: countryPage(entry, GERMANY), none: offer ? '' : none,
    rows: [offer && row(offer, proven ? 'Lowest German copy' : 'Lowest German copy seen'), better && row(better, proven ? 'In Near Mint or better' : 'In Near Mint or better, as seen')].filter(Boolean),
    text: [why && DOUBTS[why], offer && 'Delivered is an estimate for this one copy in its own parcel. Signed and altered copies are left out.',
      `Read at ${new Date(lowest.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`].filter(Boolean).join(' ')
  };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
export function germanNodes(model, act) {
  const node = el('div', 'pg-german');
  if (model.running) { node.append(...readingStatus(model.status, 'German offers read', () => act('german-stop'), 'german-stop')); return node; }
  const press = button('btn btn-outline btn-sm', model.button, () => act('german'), 'german');
  press.disabled = model.busy;
  node.append(...[model.alert && linkedAlert(model.alert), model.none && el('p', 'pg-lead', model.none),
    ...model.rows.map(row => el('div', 'pg-offer', el('span', '', row.label), el('b', '', row.price), el('small', '', row.about), el('small', '', `${row.total} delivered`))),
    el('p', 'pg-small', model.text), el('div', 'pg-acts', press, model.url && pageLink('w-link', 'Open on Cardmarket ↗', model.url, 'offers from Germany'))].filter(Boolean));
  return node;
}

// ── control ───────────────────────────────────────────────────────────────────────────────
// run: { key, active, runId, tabId, cancelling, error, refused }
export function createGermanCheck({ host, redraw }) {
  let run = null, pages = {}, sequence = 0;
  async function load() {
    try { pages = (await host.storage.get(WATCH_PAGES_KEY))?.[WATCH_PAGES_KEY] || {}; } catch { /* keeps what it had */ }
    redraw();
  }
  async function check(entry) {
    if (run?.active) return;
    const own = { key: germanTarget(entry)?.key, active: true, runId: `${GUIDE_RUN}${Date.now()}-${++sequence}`, tabId: null, cancelling: false, error: '', refused: null };
    run = own; redraw();
    const end = (error = '', refused = null) => { run = { ...own, active: false, error, refused }; if (error) announce(error, { topic: 'german' }); };
    let tabUrl = '';
    try {
      const page = await host.getActivePage();
      if (!isCardmarketUrl(page?.url)) { end('Open any Cardmarket tab, then try again.'); return; }
      own.tabId = page.tabId; tabUrl = page.url;
      const target = germanTarget(entry, page.url), answer = await host.runCardPages({ page, runId: own.runId, targets: [target], maxPages: 1 });
      if (!answer || answer.code === 'no-script') { end(sellerStockChannelError({ url: tabUrl })); return; }
      await load();
      const problem = answer.cancelled ? '' : answer.error || answer.stoppedReason || FAILED[answer.cards?.[0]?.state] || '';
      end(problem, answer.refused || null);
      if (!problem && !answer.cancelled) announce('German offers read', { topic: 'german' });
    } catch {
      end(sellerStockChannelError({ url: tabUrl }));
    } finally {
      redraw();
    }
  }
  async function cancel() {
    if (!run?.active || run.cancelling || run.tabId === null) return;
    run.cancelling = true; redraw();
    await host.cancelSellerStockSync({ tabId: run.tabId, runId: run.runId });
  }
  return { run: () => run, readings: () => pages, load, check, cancel };
}
