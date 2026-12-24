// Plan step of the side panel: the recommended total, what changes at which seller and why.
// Pure model of the optimizer's result + DOM. Nothing is optimized or matched again here.
import { groupSelectedOffersBySeller } from './optimizer-search.mjs?v=20261224g';
import { sellerCartCuts } from './plan-cuts.mjs?v=20261224g';
import { countryCode } from './panel-step-cart.mjs?v=20261224g';
import { alertBox, badge, button, count, disclosure, el, icon, mountView, panelMoney } from './panel-view.mjs?v=20261224g';

const EPSILON = 0.005;
export const MAX_UNUSED = 20;
export const MAX_UNSHOWN = 10;
const NOTE = 'Confirming puts ADD and REMOVE marks on Cardmarket. Nothing is bought.';
const REASONS = {
  unreadable: 'Price or quantity not read', otherCopy: "Not the Wizard's language or condition", rules: 'Fails your wants rule', printing: 'Other printing', compared: 'Does not lower the total'
};
const copiesOf = offers => offers.reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1), 0);
const sum = (list, read) => list.reduce((total, item) => total + read(item), 0);
const joined = parts => parts.length < 3 ? parts.join(' and ') : `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}`;

export function planSentence({ sellers, added, addSellers, removed, dropped, wizard = false }) {
  const parts = [
    added && `add ${count(added, 'card')} at ${count(addSellers, 'seller')}`,
    removed && `remove ${added ? removed : count(removed, 'card')}`,
    dropped && `drop ${count(dropped, 'seller')}`
  ].filter(Boolean);
  const buy = `Buy from ${count(sellers, 'seller')}`;
  return parts.length ? `${buy}: ${joined(parts)}.` : `${buy}. Your ${wizard ? 'Wizard result' : 'cart'} stays as it is.`;
}

// Costs that were calculated instead of read from Cardmarket for exactly this shipment.
const feeEstimated = cost => cost.trusteeSource === 'estimated_rule' && cost.trusteeFeeValue > 0;
const shippingEstimated = (cost, seller) => cost.shippingEstimated === true
  || (cost.source === 'recalculated' && !seller?.observedShipping && Math.abs(Number(seller?.shippingValue ?? NaN) - cost.shippingValue) > EPSILON)
  || (cost.source === 'recalculated' && seller?.shippingValue === null);

// One badge. "Confirmed" needs both: the user confirmed, and every cost was read from Cardmarket.
function badgeFor(result, costs, confirmed) {
  if (result.partialPlan || result.totalIncomplete || result.shippingIncomplete || result.unresolvedSellers?.length) {
    return { tone: 'warning', glyph: 'alert', text: 'Needs review', tip: 'Something is missing or unknown, so the saving is not shown.' };
  }
  const fees = costs.filter(({ cost }) => feeEstimated(cost)).length, shipping = costs.filter(({ cost, seller }) => shippingEstimated(cost, seller)).length;
  if (result.estimated || fees || shipping || result.countryWarnings?.length) {
    const which = [shipping && `shipping at ${count(shipping, 'seller')}`, fees && `the trustee fee at ${count(fees, 'seller')}`].filter(Boolean);
    return { tone: 'info', glyph: 'info', text: 'Estimate', tip: `Estimated: ${joined(which) || 'some costs'}. The final cost can differ a little.` };
  }
  return !confirmed ? null : { tone: 'success', glyph: 'check', text: 'Confirmed', tip: 'You confirmed this plan. Every cost was read from Cardmarket.' };
}

function sellerChange({ seller, sellerIndex }, offers, cost, dropped) {
  const adds = offers.filter(offer => offer.source === 'candidate'), kept = offers.filter(offer => offer.source !== 'candidate');
  const { removeRows, reduceRows } = sellerCartCuts(seller, kept);
  const line = (kind, name, quantity, price, note = '') => ({ kind, name, quantity, price: panelMoney(price), note });
  const rows = [
    ...adds.map(offer => line('add', offer.cardName, copiesOf([offer]), offer.unitPrice)),
    ...removeRows.map(row => line('remove', row.cardName, row.quantity, row.price)),
    ...reduceRows.map(row => line('remove', row.cardName, row.cartQty - row.keepQty, null, `Keep ${row.keepQty} of ${row.cartQty}`)),
    ...kept.map(offer => line('keep', offer.cardName, copiesOf([offer]), offer.unitPrice))
  ];
  const added = copiesOf(adds), removed = sum(rows.filter(row => row.kind === 'remove'), row => row.quantity);
  const total = cost ? cost.articleValue + cost.totalCost : 0;
  return {
    key: String(sellerIndex), name: seller.sellerName, code: countryCode(seller.sellerCountry), country: seller.sellerCountry || 'Unknown country',
    dropped, added, removed, value: dropped ? 0 : total,
    total: dropped ? '' : Number.isFinite(total) ? panelMoney(total) : 'Unknown',
    tag: [added && `+${added}`, removed && !dropped && `−${removed}`].filter(Boolean).join(' '), rows
  };
}

// Copies the seller's newest page does not show (unshownCopies in wizard-results.mjs): one visible warning.
function unshownModel(copies) {
  if (!copies.length) return null;
  const rows = copies.map(({ cardName, sellerName, quantity, shown }) => `${cardName} at ${sellerName}: ${shown ? `${shown} of ${quantity} copies` : 'not'} on the page`);
  return {
    title: `${count(sum(copies, one => one.quantity - one.shown), 'copy is', 'copies are')} not on the seller's newest page.`,
    text: 'They may be sold or already in your Cardmarket cart. Check them before you order.',
    rows: rows.slice(0, MAX_UNSHOWN), more: Math.max(0, rows.length - MAX_UNSHOWN)
  };
}

function howLines(result, costs, wizard) {
  const names = list => { const all = list.map(({ seller }) => seller.sellerName); return all.length > 3 ? `${all.slice(0, 3).join(', ')} and ${all.length - 3} more` : joined(all); };
  const guessed = costs.filter(({ cost, seller }) => shippingEstimated(cost, seller)), fees = costs.filter(({ cost }) => feeEstimated(cost));
  const manual = costs.filter(({ cost }) => cost.source === 'manual_override' && cost.shippingReferenceValue === null && !wizard);
  const unknown = costs.filter(({ cost }) => !Number.isFinite(cost.totalCost));
  return [
    `Cards ${panelMoney(result.cardTotal)}, shipping ${panelMoney(result.shippingTotal)}, trustee fees ${panelMoney(result.trusteeTotal)}.`,
    `Shipping to Germany: ${wizard ? 'the price the Wizard showed for each seller' : "each seller's own methods, read from your cart"}${guessed.length ? `. Estimated from Cardmarket's price table for ${names(guessed)}` : ''}.`,
    manual.length && `Shipping you entered yourself: ${names(manual)}.`,
    unknown.length && `Shipping is unknown for ${names(unknown)} and not part of the total.`,
    fees.length ? `Trustee fee: estimated with Cardmarket's rule for ${names(fees)}${fees.length < costs.length && !wizard ? ', read from your cart or free for the others' : ''}.`
      : 'Trustee fee: read from your cart, or free.',
    wizard && 'The Wizard does not list trustee fees, so KAIKATA adds the estimate to both totals.',
    result.countryWarnings?.length && `The country is not certain for ${names(result.countryWarnings)}. Check it before you buy.`,
    result.shippingCorrections?.length && `${count(result.shippingCorrections.length, 'shipping price was', 'shipping prices were')} corrected with what your cart shows.`,
    result.priceChanges?.length && `${count(result.priceChanges.length, 'article has', 'articles have')} a new price in the seller stock. The plan uses the new price, and the saving compares with your cart at it.`,
    !Number.isFinite(result.currentTotal) && 'The total of your cart could not be read, so there is nothing to compare with.'
  ].filter(Boolean);
}

// outcomes: what became of each loaded offer (mergeCandidateOffers). stock: { checked, total } of the Stock step, null when no stock is used. blocked: why no plan can be made.
export function planStepModel({ parsed, result, outcomes = [], stock = null, confirmed = false, busy = false, confirming = false, blocked = '', error = '', editable = true } = {}) {
  const wizard = parsed?.source === 'wizard-capture';
  const secondary = editable ? { action: 'adjust', label: 'Adjust quantities or printings' } : null;
  if (!result) {
    return {
      mode: 'waiting', error, blocked, busy, secondary: blocked ? secondary : null,
      primary: blocked ? { label: 'Confirm plan →', action: '', disabled: true, note: blocked }
        : busy ? { label: 'Preparing your plan…', action: '', disabled: true, note: '' }
          : { label: 'Prepare plan again', action: 'optimize', disabled: false, note: '' }
    };
  }
  const offers = groupSelectedOffersBySeller(result.selectedOffers), costBy = new Map(result.sellerCosts.map(cost => [cost.sellerIndex, cost]));
  const costs = result.usedSellers.filter(({ sellerIndex }) => costBy.has(sellerIndex)).map(({ seller, sellerIndex }) => ({ seller, cost: costBy.get(sellerIndex) }));
  const sellers = [
    ...result.usedSellers.map(entry => sellerChange(entry, offers.get(entry.sellerIndex) || [], costBy.get(entry.sellerIndex), false)),
    ...result.droppedSellers.map(entry => sellerChange(entry, [], null, true))
  ];
  const changes = sellers.filter(seller => seller.dropped || seller.added || seller.removed);
  const same = sellers.filter(seller => !changes.includes(seller));
  const mark = badgeFor(result, costs, confirmed), review = mark?.text === 'Needs review';
  const saves = !review && Number.isFinite(result.savings);

  const picked = new Set(result.selectedOffers.filter(offer => offer.source === 'candidate').map(offer => `${offer.sellerIndex}:${offer.itemIndex}`));
  const unused = outcomes.filter(one => REASONS[one.reason] && !picked.has(`${one.sellerIndex}:cand:${one.offer.idArticle}`));
  const missing = sum(result.insufficientGroups, group => group.missingQuantity);
  const primary = result.partialPlan
    ? { label: 'Confirm plan →', action: 'confirm', disabled: true, note: `${count(missing, 'copy is', 'copies are')} missing. Adjust your quantities or printings first.` }
    : confirmed ? { label: 'Open your cart on Cardmarket ↗', action: 'open-cart', disabled: false, note: 'Plan confirmed. The marks are on your cart page.' }
      : { label: confirming ? 'Confirming…' : 'Confirm plan →', action: 'confirm', disabled: confirming, note: NOTE };
  return {
    mode: 'plan', error, editable, total: panelMoney(result.selectedTotal), badge: mark,
    totalNote: result.partialPlan ? 'Only the copies found so far.' : result.shippingIncomplete ? 'Without the unknown shipping.' : '',
    saving: !saves ? '' : result.savings > EPSILON ? `Save ${panelMoney(result.savings)}` : 'No cheaper split found',
    versus: saves && result.savings > EPSILON ? `vs ${panelMoney(result.comparisonTotal ?? result.currentTotal)} now` : '',
    sentence: planSentence({
      sellers: result.usedSellers.length, added: sum(changes, seller => seller.added), addSellers: changes.filter(seller => seller.added).length,
      removed: sum(changes, seller => seller.removed), dropped: result.droppedSellers.length, wizard
    }),
    missing: result.insufficientGroups.map(group => `${group.displayCardName || group.cardName}: ${group.allocatedQuantity} of ${group.desiredQuantity} copies found`),
    unshown: unshownModel(result.unshownCopies || []),
    unresolved: result.unresolvedSellers?.length || 0,
    stock: stock && stock.checked > 0 && stock.checked < stock.total ? `${stock.checked} of ${count(stock.total, 'seller')} checked, better offers may be missing` : '',
    changes, unchanged: same.length ? `${count(same.length, 'seller')} unchanged · ${panelMoney(sum(same, seller => seller.value))}` : '',
    unused: { total: unused.length, more: Math.max(0, unused.length - MAX_UNUSED), rows: unused.slice(0, MAX_UNUSED).map(one => ({
      key: `${one.sellerIndex}-${one.offer.idArticle}`, name: String(one.offer.cardName || ''), price: panelMoney(one.offer.price), reason: REASONS[one.reason],
      meta: [one.sellerName, one.offer.expansion, one.offer.condition, one.offer.language, one.offer.foil && 'Foil'].filter(Boolean).join(' · ')
    })) },
    how: howLines(result, costs, wizard), secondary, primary
  };
}

const KINDS = { add: ['delta-add', '+', 'Add'], remove: ['delta-rem', '−', 'Remove'], keep: ['delta-keep', '✓', 'Keep'] };
function cardRow(row) {
  const [className, glyph, word] = KINDS[row.kind];
  const mark = el('span', className, glyph);
  mark.setAttribute('role', 'img'); mark.setAttribute('aria-label', word);
  return el('div', 'item', mark, el('span', 'p-min', el('span', '', `${row.quantity > 1 ? `${row.quantity}× ` : ''}${row.name}`), row.note && el('span', 'p-hint', row.note)),
    el('span', 'end', row.price === 'Unknown' ? '' : row.price));
}
function sellerNode(seller) {
  const code = el('span', 'cc', seller.code);
  code.title = seller.country;
  const tags = seller.dropped ? [badge('danger', '', '✕ Dropped')] : [
    seller.added > 0 && el('span', 'delta-add', `+${seller.added}`), seller.removed > 0 && el('span', 'delta-rem', `−${seller.removed}`)];
  return disclosure(`plan-seller-${seller.key}`, false, [el('span', 'p-row p-min', code, el('strong', 'p-min', seller.name), ...tags), el('span', 'p-num', seller.total)], seller.rows.map(cardRow));
}

export function drawPlanStep(root, model, run) {
  mountView(root, model, () => {
    const error = model.error && alertBox('danger', '', model.error);
    const secondary = model.secondary && button('btn btn-outline', model.secondary.label, () => run(model.secondary.action), 'plan-adjust');
    if (model.mode === 'waiting') {
      return [error, model.blocked ? alertBox('warning', '', model.blocked) : el('p', 'p-text', model.busy ? 'Comparing seller splits…' : 'The plan could not be prepared.'), secondary];
    }
    const mark = model.badge && badge(model.badge.tone, model.badge.glyph, model.badge.text);
    if (mark) { mark.tabIndex = 0; mark.dataset.tip = model.badge.tip; }
    const { unused } = model;
    return [error,
      el('div', 'card p-pad p-hero', el('p', 'p-hint', 'Recommended total, delivered'), el('div', 'p-total', model.total),
        el('div', 'p-row', model.saving && el('strong', model.versus ? 'p-save' : '', model.saving), model.versus && el('span', 'p-hint', model.versus), mark),
        model.totalNote && el('p', 'p-hint', model.totalNote), el('p', 'p-text', model.sentence)),
      model.missing.length > 0 && el('div', 'p-stack', alertBox('warning', 'This plan is incomplete.', ''), el('div', 'list', ...model.missing.map(text => el('p', 'p-note-row', text)))),
      model.unshown && el('div', 'p-stack', alertBox('warning', model.unshown.title, model.unshown.text),
        el('div', 'list', ...model.unshown.rows.map(text => el('p', 'p-note-row', text)), model.unshown.more > 0 && el('p', 'p-note-row', `and ${model.unshown.more} more`))),
      model.unresolved > 0 && alertBox('warning', `Shipping is unknown at ${count(model.unresolved, 'seller')}.`, 'Enter the country or the shipping cost below.'),
      model.stock && el('div', 'p-stack', alertBox('warning', '', model.stock), model.editable && button('link-btn p-start', 'Back to seller stock', () => run('open-stock'), 'plan-stock')),
      (model.changes.length > 0 || model.unchanged) && el('h3', 'p-title', 'Changes by seller'),
      ...model.changes.map(sellerNode),
      model.unchanged && el('div', 'item p-same', icon('check'), el('span', '', model.unchanged)),
      unused.total > 0 && disclosure('plan-unused', false, [el('span', '', 'Checked but not used'), el('span', 'p-hint', String(unused.total))], [
        ...unused.rows.map(row => el('div', 'stock-offer', el('span', 'p-min', el('span', '', row.name), el('span', 'p-hint', row.meta)), el('span', 'stock-price', row.price), el('span', 'p-hint', row.reason))),
        unused.more > 0 && el('p', 'p-note-row', `and ${unused.more} more`)]),
      disclosure('plan-how', false, [el('span', '', 'How this was calculated'), ''], model.how.map(text => el('p', 'p-note-row', text))),
      secondary];
  });
}
