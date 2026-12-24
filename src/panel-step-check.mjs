// Check step of the side panel: what is left to remove from the Cardmarket cart, from
// src/plan-progress.mjs. Pure model + DOM; the cart page's content script keeps it live.
import { planProgress } from './plan-progress.mjs?v=20261224h';
import { alertBox, badge, button, cardmarketUrl, count, el, icon, mountView, pageLink, panelMoney } from './panel-view.mjs?v=20261224h';

// The plan's own list, before the cart was compared with it for the first time.
const untouched = plan => planProgress(plan, {
  schemaVersion: 1, sessionId: plan.optimizationSessionId, status: 'ok',
  rows: plan.rows.flatMap((row, index) => row.decision === 'add' ? [] : [{ row: index, quantity: row.quantity }])
});

function wizardLink(plan, known) {
  try {
    const url = new URL(plan.sourceUrl);
    if (url.protocol === 'https:' && /(^|\.)cardmarket\.com$/i.test(url.hostname) && /Wizard/i.test(url.pathname)) return url.href;
  } catch { /* no usable address */ }
  return cardmarketUrl('Wants/ShoppingWizard', ...known);
}

export function checkStepModel({ plan, progress, usedSellers = 0, estimated = false, activePage = {}, cartUrl = '', busy = false, notice = null, finished = false, editable = true } = {}) {
  if (!plan || !progress) return { mode: 'none', primary: { label: 'Read cart again', action: 'check-cart', disabled: true, note: 'Confirm a plan first' } };
  const known = [activePage.url, cartUrl], onCart = activePage.type === 'cart', alerts = notice ? [notice] : [];
  const base = {
    alerts, editable, onCart, cartHref: cardmarketUrl('ShoppingCart', ...known), wizard: null, groups: [], review: [], missing: [], unknown: [], newPlan: false, title: '', percent: 0,
    primary: { label: busy ? 'Reading…' : 'Read cart again', action: 'check-cart', disabled: busy || !onCart, note: onCart ? '' : 'Open your cart first', outline: true }
  };
  if (progress.state === 'unreadable') {
    alerts.push({ tone: 'danger', strong: 'The cart page could not be read.', text: `${progress.message} Nothing was checked. Reload the cart page and read it again.` });
    return { ...base, mode: 'unreadable' };
  }
  const { selectedTotal, savings } = plan.totals || {};
  if (progress.state === 'done') {
    return {
      ...base, mode: 'done', title: 'Your cart matches the plan',
      summary: `${panelMoney(selectedTotal)} from ${count(usedSellers, 'seller')}${savings > 0.005 ? ` · ${panelMoney(savings)} saved${estimated ? ' (estimate)' : ''}` : ''}`,
      primary: { label: 'Done', action: 'plan-done', disabled: false, note: '' }
    };
  }
  if (finished) alerts.push({ tone: 'info', strong: 'You finished this plan.', text: 'Your cart has changed since then.' });
  // A Wizard result is only a proposal: its articles are in no cart until the user puts them there.
  if (plan.source === 'wizard-capture' && !progress.inCart) return { ...base, mode: 'open', wizard: { href: wizardLink(plan, known) } };

  const unread = progress.state === 'unread', shown = unread ? untouched(plan) : progress;
  const { toRemove, removed } = shown.totals, total = toRemove + removed;
  const dropped = new Set((plan.sellers || []).filter(seller => seller.decision === 'drop').map(seller => seller.sellerIndex));
  const groups = new Map();
  const cuts = shown.rows.filter(row => !row.add && (row.remove || row.removed));
  for (const row of [...cuts, ...shown.rows.filter(one => one.add && one.remove)]) {
    if (!groups.has(row.sellerIndex)) groups.set(row.sellerIndex, { key: String(row.sellerIndex), name: row.sellerName, dropped: dropped.has(row.sellerIndex), rows: [] });
    groups.get(row.sellerIndex).rows.push({
      name: row.cardName, quantity: row.remove || row.removed, done: !row.remove,
      badge: !row.remove ? 'Removed' : row.keep ? `Keep ${row.keep} of ${row.cart}` : 'REMOVE', meta: [row.condition, row.unitPrice !== null && panelMoney(row.unitPrice)].filter(Boolean).join(' · ')
    });
  }
  const line = (row, text) => ({ name: row.cardName, badge: text, meta: [row.sellerName, row.condition].filter(Boolean).join(' · ') });
  return {
    ...base, mode: 'open', title: toRemove ? `${toRemove} of ${count(total, 'removal')} left` : total ? 'Nothing left to remove' : 'Nothing to remove',
    percent: total ? Math.round(removed / total * 100) : 100, groups: [...groups.values()],
    review: shown.rows.filter(row => row.state === 'review').map(row => line(row, 'Check it')),
    missing: unread ? [] : shown.rows.filter(row => row.missing).map(row => line(row, `${row.missing} missing`)),
    unknown: shown.unknown.map(row => line(row, `${row.cart}×`)), newPlan: editable && shown.unknown.length > 0
  };
}

function section(title, hint, rows, tone, glyph) {
  return rows.length > 0 && el('div', 'p-stack', el('h3', 'p-title', title), el('p', 'p-hint', hint),
    el('div', 'list', ...rows.map(row => el('div', 'item', icon(glyph), el('span', 'p-min', el('span', '', row.name), el('span', 'meta p-block', row.meta)), el('span', 'end', badge(tone, '', row.badge))))));
}

export function drawCheckStep(root, model, run) {
  mountView(root, model, () => {
    if (model.mode === 'none') return [el('p', 'p-text', 'There is no confirmed plan to check.')];
    const alerts = model.alerts.map(alert => alertBox(alert.tone, alert.strong || '', alert.text));
    if (model.mode === 'done') {
      return [...alerts, el('div', 'card p-pad p-done', badge('success', 'check', 'Done'), el('h3', 'p-title', model.title), el('p', 'p-text', model.summary)),
        alertBox('info', '', 'Check out on Cardmarket as usual. KAIKATA never places the order.')];
    }
    const openCart = !model.onCart && pageLink('btn btn-outline', 'Open your cart on Cardmarket ↗', model.cartHref);
    if (model.wizard) {
      return [...alerts, alertBox('warning', 'Put your Wizard result into your Cardmarket cart first.', "Open the result and use Cardmarket's own button to put it in your cart. Then come back here."),
        pageLink('btn btn-outline', 'Open the Wizard result on Cardmarket ↗', model.wizard.href), openCart];
    }
    if (model.mode === 'unreadable') return [...alerts, openCart];
    const bar = el('div', 'progress p-bar-good', el('span'));
    bar.children[0].style = `width:${model.percent}%`;
    bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', 'Cards removed');
    bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100'); bar.setAttribute('aria-valuenow', String(model.percent)); bar.setAttribute('aria-valuetext', model.title);
    const title = el('h3', 'p-title p-num', model.title);
    title.setAttribute('role', 'status');
    return [...alerts, el('div', 'card p-pad p-stack', el('div', 'p-between', title, model.onCart ? badge('success', 'check', 'Cart open') : ''), bar),
      openCart || (model.groups.length > 0 && el('p', 'p-hint', 'Remove the cards marked REMOVE on your cart page. This list follows along.')),
      ...model.groups.map(group => el('div', 'list', el('div', 'p-pad p-between', el('strong', 'p-min', group.name), group.dropped ? badge('danger', '', '✕ Drop seller') : ''),
        ...group.rows.map(row => el('div', `item${row.done ? ' p-gone' : ''}`, el('span', 'qty', `${row.quantity}×`),
          el('span', 'p-min', el('span', '', row.name), el('span', 'meta p-block', row.meta)),
          el('span', 'end', row.done ? badge('success', 'check', row.badge) : badge(row.badge === 'REMOVE' ? 'danger' : 'warning', '', row.badge === 'REMOVE' ? '✕ REMOVE' : `− ${row.badge}`)))))),
      section('Look at these yourself', 'KAIKATA could not read every detail of these cards.', model.review, 'warning', 'alert'),
      section('Missing from your cart', 'The plan buys these, but they are not in your cart.', model.missing, 'warning', 'alert'),
      section('Not in this plan', 'You added these after the plan was made. KAIKATA leaves them alone.', model.unknown, 'muted', 'info'),
      model.newPlan && button('btn btn-outline', 'Use this cart for a new plan', () => run('new-plan'), 'check-new-plan')];
  });
}
