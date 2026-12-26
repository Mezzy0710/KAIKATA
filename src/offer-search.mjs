// "Show" on a card of the Apply screen: opens the seller's page filtered for that card in KAIKATA's one tab,
// asks the page for the article, and opens the page once more with the name alone before an offer counts as
// gone. It adds nothing itself: `found` names the tab, for the user's press or KAIKATA's (cart-press.mjs).
import { conditionRank } from './offer-check.mjs?v=20261227c1';
import { sellerPageAddresses } from './seller-page-address.mjs?v=20261227c1';

const EPSILON = 0.005;

// What a page's answer means for a planned row. left: copies still to add.
export function judgeOffer(row, answer, left) {
  const { price, available, condition } = answer.offer;
  const planned = conditionRank(row.conditionCode || row.condition), shown = conditionRank(condition);
  if (price > Number(row.currentUnitPrice ?? row.unitPrice) + EPSILON) return { state: 'dearer', price };
  if (planned >= 0 && shown >= 0 && shown < planned) return { state: 'worse' };
  return available < left ? { state: 'fewer', available, left } : { state: 'found' };
}

// host: openPage(url) and findOffer(tabId, message). redraw: after every change of `current`.
export function createOfferSearch({ host, redraw }) {
  let run = 0;
  const search = { current: null, show, clear };
  const set = value => { search.current = value; redraw(); };

  function clear() { run += 1; search.current = null; }

  // row: the plan row with its index, inCart: how many of its copies are in the cart, left: how many are not.
  // copies: everything known to be in the cart; more than that in the page's header may be this very card,
  // because Cardmarket takes the last copy off the seller's page. known: addresses for the site language.
  // Resolves to an error text when the page could not be read, else to "".
  async function show(row, { sessionId, inCart, left, copies, known = [] }) {
    const mine = ++run, base = { index: row.index, sessionId };
    const doubted = search.current?.index === row.index && search.current.sessionId === sessionId && search.current.doubted === true;
    set({ ...base, state: 'opening', doubted });
    let last = null;
    for (const url of sellerPageAddresses(row, ...known)) {
      const page = await host.openPage(url);
      if (mine !== run) return '';
      const answer = page.ok ? await host.findOffer(page.tabId, { articleId: String(row.articleId || ''), sellerName: row.sellerDisplayName || row.sellerName, inCart, left, maxPrice: Number(row.currentUnitPrice ?? row.unitPrice) + EPSILON }) : page;
      if (mine !== run) return '';
      if (!answer.ok) { set(doubted ? { ...base, state: '', doubted } : null); return answer.error || 'The page could not be read.'; }
      if (answer.offer) { set({ ...base, ...judgeOffer(row, answer, left), tabId: page.tabId }); return ''; }
      last = answer;
    }
    // Ask for the cart once; if it does not hold the card, the next search says so.
    if (last.cartCopies > copies && !doubted) set({ ...base, state: 'in-cart?', doubted: true });
    else set({ ...base, state: last.pages > 1 ? 'missing' : 'sold' });
    return '';
  }
  return search;
}
