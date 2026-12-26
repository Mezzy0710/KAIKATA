// The seller rows of the Plan screen: what each seller sends now or in the plan, what it costs and,
// opened, every offer that was read there with the reason why it is not used. Pure model + DOM.
import { groupSelectedOffersBySeller } from './optimizer-search.mjs?v=20261225p1';
import { captureAge } from './page-captures.mjs?v=20261225p1';
import { normalizeSellerName } from './candidates.mjs?v=20261225p1';
import { conditionCode, sellerView } from './panel-step-cart.mjs?v=20261225p1';
import { buyNote } from './panel-plan-buy.mjs?v=20261225p1';
import { cameraButton } from './panel-card-picture.mjs?v=20261227a1';
import { conditionPill } from './panel-icons.mjs?v=20261227a1';
import { offerId, signedMoney } from './panel-plan-choices.mjs?v=20261225p1';
import { heading3, button, count, el, fold, icon, panelMoney, rowMark, sellerRow } from './panel-view.mjs?v=20261225p1';

const nameKey = normalizeSellerName;
const EPSILON = 0.005;
const copiesOf = offer => Number(offer.requiredQuantity || offer.quantity || 1);
const sum = (list, read) => list.reduce((total, item) => total + read(item), 0);
const isKnown = value => value !== null && value !== undefined && Number.isFinite(Number(value));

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
    key, name: String(offer.cardName || ''), productId: String(offer.productId || offer.idProduct || ''), set: offer.setName || offer.expansion || '', quantity, condition: conditionCode(offer) || '',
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

// A seller nobody has seen in the order: where the offer was found, and what the page says about the seller.
const foundText = (seller, { sales, type }, offers) => [
  `Found on the card's page. ${captureAge({ capturedAt: seller.candidate.capturedAt }).text}`,
  [type, sales !== null && sales !== undefined && `${sales.toLocaleString('en-US')} ${sales === 1 ? 'sale' : 'sales'}`].filter(Boolean).join(', '),
  ...offers.filter(offer => offer.note).map(offer => `Seller's note: “${offer.note}”`)
].filter(Boolean).join('. ');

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

// The offers beside the plan that can be chosen (panel-plan-choices.mjs), by seller: for each card the
// cheapest printing, and the others behind it. figure: what choosing it does to the whole total.
function choosable(choices) {
  const sellers = new Map();
  for (const { id, seller, demand, wanted, offer, figure, chosen } of choices?.offers || []) {
    const inCart = offer.source !== 'candidate', extra = figure?.state === 'ready' ? figure.extra : null;
    if (!sellers.has(seller)) sellers.set(seller, new Map());
    const cards = sellers.get(seller), short = offer.quantity < wanted;
    if (!cards.has(demand)) cards.set(demand, []);
    cards.get(demand).push({
      ...line(offer, { key: `swap-${id}`, quantity: wanted, price: offer.unitPrice }), id, own: offerId(offer), short, extra, inCart,
      saved: extra === null ? 0 : Math.max(0, -figure.parcelChange), change: extra === null ? '' : figure.exact ? signedMoney(extra) : atMost(extra),
      action: chosen ? 'undo' : short || (figure && extra === null) ? '' : 'swap', demand,
      reason: short ? `Only ${offer.quantity} of ${wanted} available` : !figure || extra !== null ? '' : figure.state === 'unknown-costs' ? 'Its shipping is unknown' : 'Too few copies left'
    });
  }
  const grouped = new Map();
  for (const [seller, cards] of sellers) {
    const all = [...cards.values()].flat();
    grouped.set(seller, {
      own: new Set(all.map(one => one.own)), all,
      lines: [...cards.values()].map(list => { const [first, ...more] = list.sort((a, b) => a.short - b.short); return { ...first, more }; })
    });
  }
  return grouped;
}
// A figure that is not calculated to the end yet: the total can only come out lower.
const atMost = extra => extra > EPSILON ? `up to ${signedMoney(extra)}` : `${signedMoney(extra)} or ${extra < -EPSILON ? 'more' : 'less'}`;
const cheapestOf = lines => lines.filter(one => one.extra !== null).reduce((low, one) => (!low || one.extra < low.extra ? one : low), null);

// { buy, gone, save, rest }: the shipments of the plan, the sellers it leaves, sellers where one swap saves
// a shipment, and the sellers that were read and have nothing better. countries: seller name → country,
// for sellers outside the cart. choices: view() of panel-plan-choices.mjs, null without any.
export function planSellers({ result, outcomes = [], check = null, countries = new Map(), wizard = false, choices = null, notes = [] }) {
  // A "before you buy" note stands under the first row of its card, once.
  const pending = [...notes];
  const notesFor = offer => {
    const own = pending.filter(note => note.offers.includes(`${offer.sellerIndex}:${offer.itemIndex}`));
    for (const note of own) pending.splice(pending.indexOf(note), 1);
    return own.map(({ offers, ...note }) => note);
  };
  const swaps = choosable(choices), undoable = new Map((choices?.chosen || []).map(({ id, demand }) => [id, demand]));
  const chosen = groupSelectedOffersBySeller(result.selectedOffers), costs = new Map(result.sellerCosts.map(cost => [cost.sellerIndex, cost]));
  const picked = new Set(result.selectedOffers.filter(offer => offer.source === 'candidate').map(offer => `${nameKey(offer.sellerName)}|${offer.articleId}`));
  const read = new Map();
  for (const one of outcomes) {
    const key = nameKey(one.sellerName);
    if (!picked.has(`${key}|${one.offer.idArticle}`) && REASONS[one.reason]) read.set(key, [...(read.get(key) || []), one]);
  }
  const unused = (name, items = []) => {
    const own = new Set(items.map(item => String(item.articleId || '')));
    const chooses = swaps.get(nameKey(name))?.own;
    return (read.get(nameKey(name)) || [])
      .filter(one => !chooses?.has(offerId({ sellerName: name, articleId: one.offer.idArticle })))
      .filter(one => one.reason !== 'in-cart' || !own.has(String(one.offer.idArticle)))
      .sort((a, b) => ORDER.indexOf(a.reason) - ORDER.indexOf(b.reason) || a.offer.price - b.offer.price)
      .map(one => line(one.offer, { key: `offer-${one.offer.idArticle}`, price: one.offer.price, reason: REASONS[one.reason](wizard) }));
  };

  const row = ({ seller, sellerIndex }) => {
    const offers = chosen.get(sellerIndex) || [], under = new Map(offers.map(offer => [offer, notesFor(offer)])), adds = offers.filter(offer => offer.source === 'candidate'), kept = offers.filter(offer => offer.source !== 'candidate');
    const cost = costs.get(sellerIndex);
    const leaving = (seller.items || []).map((item, itemIndex) => ({
      item, itemIndex, left: Number(item.quantity || 1) - sum(kept.filter(offer => offer.itemIndex === itemIndex), copiesOf)
    })).filter(({ left }) => left > 0);
    const total = cost ? cost.articleValue + cost.totalCost : NaN, page = seller.candidate?.cardPage;
    return {
      ...(page ? { found: foundText(seller, page, offers) } : {}),
      key: `${nameKey(seller.sellerName)}-${sellerIndex}`, name: seller.sellerName, country: seller.sellerCountry || '',
      added: sum(adds, copiesOf), removed: sum(leaving, ({ left }) => left), ...readState(check, seller.sellerName),
      shipping: !cost ? '' : isKnown(cost.shippingValue) && Number.isFinite(cost.totalCost) ? panelMoney(cost.shippingValue) : '?', estimated: Boolean(cost) && shippingEstimated(cost, seller),
      total: !cost ? '' : panelMoney(total), value: Number.isFinite(total) ? total : 0, heading: offers.length ? 'In your plan' : '',
      planned: [...adds, ...kept].map(offer => ({ ...(under.get(offer)?.length ? { notes: under.get(offer) } : {}), ...line(offer, { key: `plan-${offer.itemIndex}`, quantity: copiesOf(offer), price: offer.unitPrice, tag: offer.source === 'candidate' ? 'New' : 'Kept' }),
        ...(undoable.has(offerId(offer)) ? { action: 'undo', demand: undoable.get(offerId(offer)) } : {}) })),
      swaps: swaps.get(nameKey(seller.sellerName))?.lines || [],
      others: [...leaving.filter(({ item, itemIndex }) => !swaps.get(nameKey(seller.sellerName))?.own.has(offerId({ sellerName: seller.sellerName, articleId: item.articleId, itemIndex }))).map(({ item, itemIndex, left }) => line(item, { key: `left-${itemIndex}`, quantity: left, price: item.price, reason: wizard ? 'Not needed any more' : 'Leaves your cart' })), ...unused(seller.sellerName, seller.items)]
    };
  };
  const buy = result.usedSellers.map(row).sort((a, b) => b.value - a.value);
  // Keeping a seller costs what the cheapest of its own cards costs, once the others moved around it.
  const gone = result.droppedSellers.map(row).map(seller => {
    const keep = cheapestOf(seller.swaps.flatMap(one => [one, ...one.more]).filter(one => one.inCart));
    return keep ? { ...seller, total: keep.change, saved: keep.saved } : seller;
  });
  const shown = new Set([...buy, ...gone].map(seller => nameKey(seller.name)));
  const names = new Map([...outcomes.map(one => ({ name: one.sellerName })), ...(check?.sellers || []).filter(seller => seller.age)].map(seller => [nameKey(seller.name), seller]));
  const outside = [...names].filter(([key]) => !shown.has(key)).map(([key, { name, country }]) => ({
    key, name, country: country || countries.get(name) || '', added: 0, removed: 0, ...readState(check, name), shipping: '', estimated: false, total: '', value: 0, heading: '', planned: [], swaps: swaps.get(key)?.lines || [], others: unused(name)
  })).map(seller => {
    const best = cheapestOf(seller.swaps.flatMap(one => [one, ...one.more]).filter(one => one.saved));
    return best ? { ...seller, total: best.change, value: best.extra, saved: best.saved } : seller;
  });
  return { buy, gone, save: outside.filter(seller => seller.saved).sort((a, b) => a.value - b.value), rest: outside.filter(seller => !seller.saved) };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
function named(offer) {
  const node = el('span', 'o-name', `${offer.quantity > 1 ? `${offer.quantity}× ` : ''}${offer.name}`);
  node.title = offer.name;
  return node;
}
const camera = offer => cameraButton({ productId: offer.productId, name: offer.name, set: offer.set, key: offer.key });

// The cheapest printing of a card, and the others behind one line.
function choiceNodes(offer, run) {
  if (!offer.more.length) return [offerNode(offer, run)];
  const more = el('details', 'o-more', el('summary', '', el('span', 'closed', `${count(offer.more.length, 'more printing')}`), el('span', 'opened', 'Show fewer'), icon('down')),
    ...offer.more.map(one => offerNode({ ...one, sub: true }, run)));
  more.dataset.key = `more-${offer.key}`;
  return [offerNode(offer, run), more];
}

// Swap and Keep choose an offer of this seller for a card of the plan, Undo takes that back.
function offerAction(offer, run) {
  if (!offer.action) return '';
  const undo = offer.action === 'undo', word = undo ? 'Undo' : offer.inCart ? 'Keep' : 'Swap';
  const node = button(`o-use${undo ? ' on' : ''}`, '', () => run(undo ? 'undo-swap' : 'swap', undo ? { demand: offer.demand } : { id: offer.id }), `use-${offer.key}`);
  node.append(icon(undo ? 'restart' : 'swap'), word);
  node.title = 'Changes the plan, not your cart';
  node.setAttribute('aria-label', undo ? `Undo your choice for ${offer.name}` : `${word} ${offer.name} from here for ${offer.price}${offer.change ? `, total ${offer.change}` : ''}`);
  return node;
}

function offerNode(offer, run) {
  if (offer.action !== undefined) return el('div', `o-row o-choice${offer.sub ? ' sub' : ''}`,
    camera(offer), named(offer), el('span', 'o-price', offer.price),
    el('span', 'o-meta', conditionPill(offer.condition), el('span', 'o-set', offer.meta)), el('span', 'o-diff', offer.saved > 0 && rowMark('saved', offer.saved), offer.change || (offer.tag && el('span', offer.tag === 'New' ? 'o-tag new' : 'o-tag', offer.tag))),
    offerAction(offer, run), offer.reason && el('span', 'o-why', offer.reason));
  const meta = el('span', 'o-set', offer.meta);
  meta.title = offer.meta;
  return el('div', 'o-row', camera(offer), named(offer), el('span', 'o-price', offer.price),
    el('span', 'o-meta', conditionPill(offer.condition), meta), offer.tag && el('span', `o-tag${offer.tag === 'New' ? ' new' : ''}`, offer.tag),
    offer.reason && el('span', 'o-why', offer.reason));
}

// Figures arrive in small groups (panel-plan-choices.mjs): a row that says the same as before is used
// again, so a large order is not built anew for each of them. One set of rows per screen (`run`).
const drawn = new WeakMap();
function sellerNode(seller, run) {
  if (!drawn.has(run)) drawn.set(run, new Map());
  const rows = drawn.get(run), signature = JSON.stringify(seller), known = rows.get(seller.key);
  if (known?.signature === signature) return known.node;
  const node = buildSeller(seller, run);
  rows.set(seller.key, { signature, node });
  return node;
}

function buildSeller(seller, run) {
  const marks = [seller.saved > 0 && rowMark('saved', seller.saved), seller.mark && rowMark(seller.mark), seller.added > 0 && rowMark('new', seller.added), seller.removed > 0 && rowMark('out', seller.removed)].filter(Boolean);
  const heading = (text, divided, side) => text && el('p', `o-head${divided ? ' divided' : ''}`, text, side && el('span', '', side));
  const choices = seller.swaps || [], first = seller.heading ? 'Other offers' : 'Not in your plan';
  return sellerRow({
    key: `plan-seller-${seller.key}`, name: seller.name, country: seller.country, marks, shipping: seller.shipping, estimated: seller.estimated, total: seller.total, quiet: !seller.shipping,
    body: [
      seller.warning && el('p', `o-note${seller.mark ? ' warn' : ''}`, seller.mark ? icon('alert') : '', el('span', '', seller.warning)),
      heading(seller.heading), ...seller.planned.flatMap(offer => [offerNode(offer, run), ...(offer.notes || []).map(note => buyNote(note, run, offer.key))]),
      choices.length > 0 && heading(first, Boolean(seller.heading), 'change to total'), ...choices.flatMap(offer => choiceNodes(offer, run)),
      seller.others.length > 0 && heading(choices.length ? 'Cannot be chosen' : first, Boolean(seller.heading || choices.length)), ...seller.others.map(offer => offerNode(offer, run)),
      !seller.planned.length && !choices.length && !seller.others.length && el('p', 'o-note', 'Nothing from your list'),
      seller.found && el('p', 'o-note', seller.found),
      seller.age && el('p', 'o-note', seller.age)
    ].filter(Boolean)
  });
}

// "Your 8 shipments +4 −4 | shipping | total", in the columns of the rows below it.
export function shipmentRows(sellers, run) {
  const added = sum(sellers.buy.concat(sellers.gone), seller => seller.added), removed = sum(sellers.buy.concat(sellers.gone), seller => seller.removed);
  return el('div', 'p-sellers',
    el('div', 's-line s-head', heading3('s-title', `Your ${count(sellers.buy.length, 'shipment')}`, added > 0 && rowMark('new', added), removed > 0 && rowMark('out', removed)), el('span', 's-ship', 'shipping'), el('span', 's-total', 'total')),
    ...sellers.buy.map(seller => sellerNode(seller, run)));
}

const group = (title, side, list, run) => list.length > 0 && el('div', 'p-sellers',
  el('div', 's-line s-head s-wide', heading3('s-title', title), side && el('span', 's-total', side)), ...list.map(seller => sellerNode(seller, run)));
export const saveRows = (sellers, run) => group('Could save a shipment', 'change to total', sellers.save || [], run);
export const goneRows = (sellers, wizard, run) => group(wizard ? 'Not needed any more' : 'Leaving your cart', sellers.gone.some(seller => seller.total) ? 'cost of keeping' : '', sellers.gone, run);

export function restFold(sellers, run) {
  return sellers.rest.length > 0 && fold('plan-rest', { glyph: 'store', label: `${count(sellers.rest.length, 'seller')} without a better offer` }, sellers.rest.map(seller => sellerNode(seller, run)));
}
