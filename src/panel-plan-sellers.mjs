// The seller rows of the Plan screen: what each seller sends now or in the plan, what it costs and,
// opened, every offer that was read there with the reason why it is not used. Pure model + DOM.
import { groupSelectedOffersBySeller } from './optimizer-search.mjs?v=20261225a';
import { normalizeSellerName } from './candidates.mjs?v=20261225a';
import { conditionCode, sellerView } from './panel-step-cart.mjs?v=20261225a';
import { conditionPill } from './panel-icons.mjs?v=20261225a';
import { count, el, fold, icon, panelMoney, rowMark, sellerRow } from './panel-view.mjs?v=20261225a';

const nameKey = normalizeSellerName;
const EPSILON = 0.005;
const copiesOf = offer => Number(offer.requiredQuantity || offer.quantity || 1);
const sum = (list, read) => list.reduce((total, item) => total + read(item), 0);
const known = value => value !== null && value !== undefined && Number.isFinite(Number(value));

// A shipping price that was calculated instead of read from Cardmarket for exactly this shipment.
export const shippingEstimated = (cost, seller) => cost.shippingEstimated === true
  || (cost.source === 'recalculated' && !seller?.observedShipping && Math.abs(Number(seller?.shippingValue ?? NaN) - cost.shippingValue) > EPSILON)
  || (cost.source === 'recalculated' && seller?.shippingValue === null);

// Why an offer that was read is not in the plan (`reason` of mergeCandidateOffers), closest first.
const REASONS = {
  sold: () => 'Sold since the check', changed: () => 'Dearer or changed since the check',
  compared: () => 'Does not lower the total', 'in-cart': wizard => `Already in your ${wizard ? 'Wizard result' : 'cart'}`, rules: () => 'Fails your wants rule',
  printing: () => 'Other printing', otherCopy: () => "Not the Wizard's language or condition", unreadable: () => 'Price or quantity not read',
  'not-wanted': wizard => `Not in your ${wizard ? 'Wizard result' : 'cart'}`
};
const ORDER = Object.keys(REASONS);

function line(offer, { key, quantity = 1, price, tag = '', reason = '' }) {
  return {
    key, name: String(offer.cardName || ''), quantity, condition: conditionCode(offer) || '',
    meta: [offer.setName || offer.expansion, offer.language, offer.foil && 'Foil', offer.signed === true && 'Signed', offer.altered === true && 'Altered'].filter(Boolean).join(', '),
    price: panelMoney(price), tag, reason
  };
}

// What the seller check says about a seller: { mark, warning, age }.
function readState(check, name) {
  const found = check?.sellers.find(seller => seller.key === nameKey(name));
  const mark = { partial: 'partial', failed: 'unread' }[found?.status] || '';
  return { mark, warning: mark || found?.status === 'skipped' ? found.detail : '', age: found?.age || '' };
}

// The cart or Wizard result as it is, before there is a plan.
export function currentSellers(parsed, check) {
  return parsed.sellers.map((seller, index) => {
    const view = sellerView(seller, index);
    return {
      key: `${nameKey(seller.sellerName)}-${index}`, name: seller.sellerName, country: seller.sellerCountry, added: 0, removed: 0, ...readState(check, seller.sellerName),
      shipping: view.shipping, estimated: false, total: view.total, value: Number(view.total.slice(1)) || 0, heading: '',
      planned: seller.items.map((item, itemIndex) => line(item, { key: `now-${itemIndex}`, quantity: Number(item.quantity) || 1, price: item.price })), others: []
    };
  }).sort((a, b) => b.value - a.value);
}

// { buy, gone, rest }: the shipments of the plan, the sellers it leaves, and the sellers that were read
// and have nothing better. countries: seller name → country, for sellers outside the cart.
export function planSellers({ result, outcomes = [], check = null, countries = new Map(), wizard = false }) {
  const chosen = groupSelectedOffersBySeller(result.selectedOffers), costs = new Map(result.sellerCosts.map(cost => [cost.sellerIndex, cost]));
  const picked = new Set(result.selectedOffers.filter(offer => offer.source === 'candidate').map(offer => `${nameKey(offer.sellerName)}|${offer.articleId}`));
  const read = new Map();
  for (const one of outcomes) {
    const key = nameKey(one.sellerName);
    if (!picked.has(`${key}|${one.offer.idArticle}`) && REASONS[one.reason]) read.set(key, [...(read.get(key) || []), one]);
  }
  const unused = (name, items = []) => {
    const own = new Set(items.map(item => String(item.articleId || '')));
    return (read.get(nameKey(name)) || [])
      .filter(one => one.reason !== 'in-cart' || !own.has(String(one.offer.idArticle)))
      .sort((a, b) => ORDER.indexOf(a.reason) - ORDER.indexOf(b.reason) || a.offer.price - b.offer.price)
      .map(one => line(one.offer, { key: `offer-${one.offer.idArticle}`, price: one.offer.price, reason: REASONS[one.reason](wizard) }));
  };

  const row = ({ seller, sellerIndex }) => {
    const offers = chosen.get(sellerIndex) || [], adds = offers.filter(offer => offer.source === 'candidate'), kept = offers.filter(offer => offer.source !== 'candidate');
    const cost = costs.get(sellerIndex);
    const leaving = (seller.items || []).map((item, itemIndex) => ({
      item, itemIndex, left: Number(item.quantity || 1) - sum(kept.filter(offer => offer.itemIndex === itemIndex), copiesOf)
    })).filter(({ left }) => left > 0);
    const total = cost ? cost.articleValue + cost.totalCost : NaN;
    return {
      key: `${nameKey(seller.sellerName)}-${sellerIndex}`, name: seller.sellerName, country: seller.sellerCountry || '',
      added: sum(adds, copiesOf), removed: sum(leaving, ({ left }) => left), ...readState(check, seller.sellerName),
      shipping: !cost ? '' : known(cost.shippingValue) && Number.isFinite(cost.totalCost) ? panelMoney(cost.shippingValue) : '?', estimated: Boolean(cost) && shippingEstimated(cost, seller),
      total: !cost ? '' : panelMoney(total), value: Number.isFinite(total) ? total : 0, heading: offers.length ? 'In your plan' : '',
      planned: [...adds, ...kept].map(offer => line(offer, { key: `plan-${offer.itemIndex}`, quantity: copiesOf(offer), price: offer.unitPrice, tag: offer.source === 'candidate' ? 'New' : 'Kept' })),
      others: [...leaving.map(({ item, itemIndex, left }) => line(item, { key: `left-${itemIndex}`, quantity: left, price: item.price, reason: wizard ? 'Not needed any more' : 'Leaves your cart' })), ...unused(seller.sellerName, seller.items)]
    };
  };
  const buy = result.usedSellers.map(row).sort((a, b) => b.value - a.value), gone = result.droppedSellers.map(row);
  const shown = new Set([...buy, ...gone].map(seller => nameKey(seller.name)));
  const names = new Map([...outcomes.map(one => ({ name: one.sellerName })), ...(check?.sellers || []).filter(seller => seller.age)].map(seller => [nameKey(seller.name), seller]));
  const rest = [...names].filter(([key]) => !shown.has(key)).map(([key, { name, country }]) => ({
    key, name, country: country || countries.get(name) || '', added: 0, removed: 0, ...readState(check, name), shipping: '', estimated: false, total: '', value: 0, heading: '', planned: [], others: unused(name)
  }));
  return { buy, gone, rest };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
function offerNode(offer) {
  const name = el('span', 'o-name', `${offer.quantity > 1 ? `${offer.quantity}× ` : ''}${offer.name}`), meta = el('span', 'o-set', offer.meta);
  name.title = offer.name; meta.title = offer.meta;
  return el('div', 'o-row', name, el('span', 'o-price', offer.price),
    el('span', 'o-meta', conditionPill(offer.condition), meta), offer.tag && el('span', `o-tag${offer.tag === 'New' ? ' new' : ''}`, offer.tag),
    offer.reason && el('span', 'o-why', offer.reason));
}

function sellerNode(seller) {
  const marks = [seller.mark && rowMark(seller.mark), seller.added > 0 && rowMark('new', seller.added), seller.removed > 0 && rowMark('out', seller.removed)].filter(Boolean);
  const heading = (text, divided) => text && el('p', `o-head${divided ? ' divided' : ''}`, text);
  return sellerRow({
    key: `plan-seller-${seller.key}`, name: seller.name, country: seller.country, marks, shipping: seller.shipping, estimated: seller.estimated, total: seller.total,
    body: [
      seller.warning && el('p', `o-note${seller.mark ? ' warn' : ''}`, seller.mark ? icon('alert') : '', el('span', '', seller.warning)),
      heading(seller.heading), ...seller.planned.map(offerNode),
      seller.others.length > 0 && heading(seller.heading ? 'Other offers' : 'Not in your plan', Boolean(seller.heading)), ...seller.others.map(offerNode),
      !seller.planned.length && !seller.others.length && el('p', 'o-note', 'Nothing from your list'),
      seller.age && el('p', 'o-note', seller.age)
    ].filter(Boolean)
  });
}

// "Your 8 shipments +4 −4 | shipping | total", in the columns of the rows below it.
export function shipmentRows(sellers) {
  const added = sum(sellers.buy.concat(sellers.gone), seller => seller.added), removed = sum(sellers.buy.concat(sellers.gone), seller => seller.removed);
  return el('div', 'p-sellers',
    el('div', 's-line s-head', el('span', 's-title', `Your ${count(sellers.buy.length, 'shipment')}`, added > 0 && rowMark('new', added), removed > 0 && rowMark('out', removed)), el('span', 's-ship', 'shipping'), el('span', 's-total', 'total')),
    ...sellers.buy.map(sellerNode));
}

export function goneRows(sellers, wizard) {
  return sellers.gone.length > 0 && el('div', 'p-sellers', el('div', 's-line s-head', el('span', 's-title', wizard ? 'Not needed any more' : 'Leaving your cart')), ...sellers.gone.map(sellerNode));
}

export function restFold(sellers) {
  return sellers.rest.length > 0 && fold('plan-rest', { glyph: 'store', label: `${count(sellers.rest.length, 'seller')} without a better offer` }, sellers.rest.map(sellerNode));
}
