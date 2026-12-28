// One press reads one page of a card's offers on Cardmarket: the run and the words that the lowest copy from
// Germany (panel-german-offer.mjs) and the prices by language (panel-language-offer.mjs) share.
// The request: extension/cartforge-card-sync.js.
import { WATCH_PAGES_KEY } from './watch-check.mjs?v=20270101c1';
import { GUIDE_RUN } from './panel-watch-check.mjs?v=20270101a1';
import { sellerStockChannelError } from './host.mjs?v=20270101a1';
import { isCardmarketUrl } from './page-type.mjs?v=20270101a1';
import { announce } from './panel-a11y.mjs';
import { refusedLink } from './panel-view.mjs?v=20270101a1';

const FAILED = { 'not-found': 'Cardmarket has no page with this address.', 'other-card': 'Cardmarket showed another card.', skipped: 'Cardmarket did not use the filter.' };
export const DOUBTS = {
  filter: 'Cardmarket did not use the filter KAIKATA asked for, so a cheaper copy can be missing.',
  unread: 'One of the offers could not be read, so a cheaper copy can be missing.',
  more: 'Cardmarket has more offers than the page shows.'
};
export const oneOf = what => `${/^[AEIOU]/.test(what) ? 'an' : 'a'} ${what}`;
export const readAt = at => `Read at ${new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`;

// What a run means for the card with this key: { running, status } or { running, alert, busy }.
export function runModel(key, run, text) {
  const mine = run?.key === key ? run : null;
  if (mine?.active) return { running: true, status: { name: '', text, percent: 50, stop: { label: mine.cancelling ? 'Stopping…' : 'Stop', disabled: mine.cancelling } } };
  return { running: false, alert: mine?.error ? { tone: 'danger', strong: '', text: mine.error, link: refusedLink(mine.refused) } : null, busy: run?.active === true };
}

// run: { key, active, runId, tabId, cancelling, error, refused }. done(): a page was stored.
export function createOfferCheck({ host, redraw, done = async () => {} }) {
  let run = null, pages = {}, sequence = 0;
  async function load() {
    try { pages = (await host.storage.get(WATCH_PAGES_KEY))?.[WATCH_PAGES_KEY] || {}; } catch { /* keeps what it had */ }
    redraw();
  }
  // targetOf(...known): the page, as targetFor() makes it. said: announced when it was read.
  async function check(targetOf, said) {
    if (run?.active) return;
    const own = { key: targetOf()?.key, active: true, runId: `${GUIDE_RUN}${Date.now()}-${++sequence}`, tabId: null, cancelling: false, error: '', refused: null };
    run = own; redraw();
    const end = (error = '', refused = null) => { run = { ...own, active: false, error, refused }; if (error) announce(error, { topic: 'offer-check' }); };
    let tabUrl = '';
    try {
      const page = await host.getActivePage();
      if (!isCardmarketUrl(page?.url)) { end('Open any Cardmarket tab, then try again.'); return; }
      own.tabId = page.tabId; tabUrl = page.url;
      const answer = await host.runCardPages({ page, runId: own.runId, targets: [targetOf(page.url)], maxPages: 1 });
      if (!answer || answer.code === 'no-script') { end(sellerStockChannelError({ url: tabUrl })); return; }
      await load(); await done();
      const problem = answer.cancelled ? '' : answer.error || answer.stoppedReason || FAILED[answer.cards?.[0]?.state] || '';
      end(problem, answer.refused || null);
      if (!problem && !answer.cancelled) announce(said, { topic: 'offer-check' });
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
