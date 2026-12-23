// Add step of the side panel: one seller at a time, with the copies that already reached the cart
// (cartforgeAddProgressV1, written by extension/wants-page.js). Pure model + DOM.
import { normalizeSellerName } from './candidates.mjs?v=20261223c';
import { alertBox, badge, button, cardmarketUrl, count, el, mountView, pageLink, panelMoney } from './panel-view.mjs?v=20261223c';

const added = row => Math.min(row.quantity, Number(row.addedQuantity) || 0);
const complete = rows => rows.every(row => added(row) >= row.quantity);
// The ADD marks only show on the seller's page for a wants list.
const hasMarks = url => { try { return new URL(url).searchParams.has('idWantslist'); } catch { return false; } };

export function groupAdds(addRows = []) {
  const groups = new Map();
  for (const row of addRows) {
    const key = normalizeSellerName(row.sellerName);
    if (!groups.has(key)) groups.set(key, { key, name: row.sellerName, rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()];
}

// seller: the seller the user switched to; without one, the first with something left to add.
export function addStepModel({ addRows = [], seller = '', activePage = {}, cartUrl = '' } = {}) {
  const groups = groupAdds(addRows);
  if (!groups.length) return { mode: 'empty', primary: { label: 'Check my cart →', action: 'walk-done', disabled: true, note: '', outline: false } };
  const chosen = groups.findIndex(group => group.key === normalizeSellerName(seller));
  const index = chosen >= 0 ? chosen : Math.max(0, groups.findIndex(group => !complete(group.rows)));
  const group = groups[index], next = groups[index + 1], done = complete(group.rows);
  const total = addRows.reduce((sum, row) => sum + row.quantity, 0), inCart = addRows.reduce((sum, row) => sum + added(row), 0);
  const listId = group.rows.find(row => row.wantsListId)?.wantsListId || '';
  return {
    mode: 'seller', key: group.key, seller: group.name, position: `Seller ${index + 1} of ${groups.length}`,
    count: `${inCart} of ${total} ${total === 1 ? 'copy' : 'copies'} in cart`, percent: total ? Math.round(inCart / total * 100) : 0,
    done, open: activePage.type === 'seller-offers' && normalizeSellerName(activePage.seller) === group.key && hasMarks(activePage.url),
    href: cardmarketUrl(`Users/${encodeURIComponent(group.name)}/Offers/Singles${listId ? `?idWantslist=${encodeURIComponent(listId)}` : ''}`, activePage.url, cartUrl),
    rows: group.rows.map(row => {
      const left = row.quantity - added(row);
      return {
        quantity: row.quantity, name: row.cardName, tone: left ? 'brand' : 'success', badge: left ? `ADD ×${left}` : `In cart ×${row.quantity}`,
        meta: [row.condition, row.language, row.foil && 'Foil', panelMoney(row.unitPrice)].filter(Boolean).join(' · ')
      };
    }),
    primary: next ? { label: `Next seller: ${next.name} →`, action: 'next-seller', disabled: false, note: '', outline: !done }
      : { label: 'Done adding, check my cart →', action: 'walk-done', disabled: false, note: '', outline: !done },
    next: next?.key || ''
  };
}

export function drawAddStep(root, model) {
  mountView(root, model, () => {
    if (model.mode === 'empty') return [el('p', 'p-text', 'This plan adds nothing.')];
    const bar = el('div', 'progress', el('span'));
    bar.children[0].style = `width:${model.percent}%`;
    bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', 'Copies in cart');
    bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100'); bar.setAttribute('aria-valuenow', String(model.percent)); bar.setAttribute('aria-valuetext', model.count);
    return [
      el('div', 'p-between', el('span', 'p-hint', model.position), el('span', 'p-hint p-num', model.count)), bar,
      el('div', 'list', el('div', 'p-pad p-between', el('h3', 'p-title p-min', model.seller),
        model.done ? badge('success', 'check', 'Done') : model.open ? badge('success', 'check', 'Page open') : ''),
      ...model.rows.map(row => el('div', 'item', el('span', 'qty', `${row.quantity}×`),
        el('span', 'p-min', el('span', '', row.name), el('span', 'meta p-block', row.meta)),
        el('span', 'end', badge(row.tone, row.tone === 'success' ? 'check' : 'plus', row.badge))))),
      model.open ? !model.done && alertBox('info', '', "Click ADD on a marked row, then Cardmarket's own “Add selected articles” button. This list updates by itself.")
        : !model.done && pageLink('btn btn-outline', `Open ${model.seller}'s page on Cardmarket ↗`, model.href)];
  });
}
