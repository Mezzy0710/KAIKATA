// Plan screen of the side panel: the total, the seller check, every shipment with its shipping price,
// and what the total includes. Before the check it shows the cart or Wizard result as it is.
// Pure model of the optimizer's result + DOM. Nothing is optimized or matched again here.
import { cartTotalNow } from './seller-cost.mjs?v=20261227b1';
import { buyBlock } from './panel-plan-buy.mjs?v=20261227b1';
import { drawCardStep } from './panel-step-cards.mjs?v=20261227b1';
import { drawStockStatus } from './panel-step-stock.mjs?v=20261227b1';
import { currentSellers, goneRows, planSellers, restFold, saveRows, shipmentRows, shippingEstimated } from './panel-plan-sellers.mjs?v=20261227b1';
import { alertBox, button, count, el, fold, icon, keyNumber, mountView, panelMoney } from './panel-view.mjs?v=20261227b1';
import { planOffer } from './missing-cards.mjs?v=20261227b1';
import { extraLine } from './panel-step-lists.mjs?v=20261227b1';
import { announceSummary } from './panel-a11y.mjs';

const EPSILON = 0.005;
export const MAX_UNSHOWN = 10;
const NOTE = 'Your cart does not change until the next step';
const sum = (list, read) => list.reduce((total, item) => total + read(item), 0);
const joined = parts => parts.length < 3 ? parts.join(' and ') : `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}`;
const feeEstimated = cost => cost.trusteeSource === 'estimated_rule' && cost.trusteeFeeValue > 0;

// How sure the total is. "Confirmed" needs both: the user confirmed, and every cost was read from Cardmarket.
function badgeFor(result, costs, confirmed) {
  if (result.partialPlan || result.totalIncomplete || result.shippingIncomplete || result.unresolvedSellers?.length) {
    return { text: 'Needs review', tip: 'Something is missing or unknown, so the saving is not shown.' };
  }
  const fees = costs.filter(({ cost }) => feeEstimated(cost)).length, shipping = costs.filter(({ cost, seller }) => shippingEstimated(cost, seller)).length;
  if (result.estimated || fees || shipping || result.countryWarnings?.length) {
    const which = [shipping && `shipping at ${count(shipping, 'seller')}`, fees && `the trustee fee at ${count(fees, 'seller')}`].filter(Boolean);
    return { text: 'Estimate', tip: `Estimated: ${joined(which) || 'some costs'}. The final cost can differ a little.` };
  }
  return !confirmed ? null : { text: 'Confirmed', tip: 'You confirmed this plan. Every cost was read from Cardmarket.' };
}

// Copies the newest reading does not show (unshownCopies in wizard-results.mjs): one visible warning.
function unshownModel(copies) {
  if (!copies.length) return null;
  const pages = copies.every(one => one.where !== 'wizard'), missing = sum(copies, one => one.quantity - one.shown);
  const rows = copies.map(({ cardName, sellerName, quantity, shown, where }) => `${cardName} at ${sellerName}: ${where === 'wizard' ? `${shown} of ${count(quantity, 'copy', 'copies')} in your newest Wizard result`
    : `${shown ? `${shown} of ${quantity} copies` : 'not'} on the page`}`);
  return {
    copies: missing,
    title: `${count(missing, 'copy is', 'copies are')} not ${pages ? "on the seller's newest page" : 'in the newest reading'}.`,
    text: pages ? 'They may be sold or already in your Cardmarket cart. Check them before you order.' : 'They may be sold. Check them before you order.',
    rows: rows.slice(0, MAX_UNSHOWN), more: Math.max(0, rows.length - MAX_UNSHOWN)
  };
}

function howLines(result, costs, wizard) {
  const names = list => { const all = list.map(({ seller }) => seller.sellerName); return all.length > 3 ? `${all.slice(0, 3).join(', ')} and ${all.length - 3} more` : joined(all); };
  const guessed = costs.filter(({ cost, seller }) => shippingEstimated(cost, seller)), fees = costs.filter(({ cost }) => feeEstimated(cost));
  const manual = costs.filter(({ cost }) => cost.source === 'manual_override' && cost.shippingReferenceValue === null && !wizard);
  const unknown = costs.filter(({ cost }) => !Number.isFinite(cost.totalCost));
  return [
    `Shipping to Germany: ${wizard ? 'the price the Wizard showed for each seller, with the trustee fee in it' : "each seller's own methods, read from your cart"}${guessed.length ? `. Estimated from Cardmarket's price table for ${names(guessed)}` : ''}.`,
    manual.length && `Shipping you entered yourself: ${names(manual)}.`,
    unknown.length && `Shipping is unknown for ${names(unknown)} and not part of the total.`,
    fees.length ? `Trustee fee: estimated with Cardmarket's rule for ${names(fees)}${fees.length < costs.length && !wizard ? ', read from your cart or free for the others' : ''}.`
      : wizard ? 'Trustee fee: part of the shipping price, or free.' : 'Trustee fee: read from your cart, or free.',
    result.countryWarnings?.length && `The country is not certain for ${names(result.countryWarnings)}. Check it before you buy.`,
    result.shippingCorrections?.length && `${count(result.shippingCorrections.length, 'shipping price was', 'shipping prices were')} corrected with what your cart shows.`,
    result.priceChanges?.length && `${count(result.priceChanges.length, 'article has', 'articles have')} a new price in the seller stock. The plan uses the new price, and the saving compares with your cart at it.`,
    !Number.isFinite(result.currentTotal) && 'The total of your cart could not be read, so there is nothing to compare with.'
  ].filter(Boolean);
}

// tone: "good" only for a saving nobody has to doubt.
function savingOf(result, unshown) {
  if (!Number.isFinite(result.savings)) return { text: '', tone: '' };
  const amount = panelMoney(Math.abs(result.savings));
  if (Math.abs(result.savings) < EPSILON) return { text: 'same as now', tone: '' };
  if (result.savings < 0) return { text: `${amount} more than now`, tone: '' };
  return unshown ? { text: `${amount} saved, if ${count(unshown.copies, 'copy is', 'copies are')} still there`, tone: 'warn' } : { text: `${amount} saved`, tone: 'good' };
}

function shipmentsLabel(planned, now) {
  const words = planned === 1 ? 'shipment' : 'shipments';
  return planned < now ? { text: `${words},`, fewer: `${now - planned} fewer` } : { text: planned > now ? `${words}, ${planned - now} more` : `${words}, as now`, fewer: '' };
}

// The cart or Wizard result as it is: before the check, while the first one runs, and without a plan.
function currentModel(parsed, check, wizard) {
  const rows = currentSellers(parsed, check), total = rows.some(row => row.total === 'Unknown') ? null : cartTotalNow(parsed.sellers);
  return {
    mode: 'now', total: panelMoney(total), shipments: rows.length, shipmentsLabel: { text: rows.length === 1 ? 'shipment' : 'shipments', fewer: '' },
    label: wizard ? 'your Wizard result' : 'your cart now', saving: { text: '', tone: '' },
    badge: null,
    sellers: { buy: rows, gone: [], save: [], rest: [] }, totalNote: '', missing: [], unshown: null, unresolved: 0, costs: [], how: []
  };
}

// result: the plan on screen (while a check runs, the one from before it). outcomes: what became of each
// loaded offer (mergeCandidateOffers). check: stockStepModel, null when nobody can check here.
// choices: what the user can choose instead (panel-plan-choices.mjs). busy: the plan is being worked out. blocked: why no plan can be made.
export function planStepModel({ parsed, result, outcomes = [], check = null, countries, confirmed = false, choices = null, busy = false, confirming = false, blocked = '', error = '', editable = true, buy = null, cards = null, extra = null } = {}) {
  const wizard = parsed?.source === 'wizard-capture';
  const before = check?.phase === 'before' && !check.running && !check.ending, waiting = busy || check?.ending === true || Boolean(result && choices?.waiting);
  const common = { error, blocked, editable, wizard, check, cards, secondary: editable ? { action: 'adjust', label: 'Adjust quantities or printings' } : null };
  const later = label => ({ label, action: '', disabled: true, note: check?.running ? 'Keep this Cardmarket tab open. You can use another one' : '' });
  if (before || !result) {
    const now = currentModel(parsed, check, wizard);
    if (check?.running) return { ...common, ...now, primary: later('Use this plan') };
    if (before && check.start) {
      const { primary, skip } = check.start;
      return { ...common, ...now, primary: { ...primary, ...(blocked ? { disabled: true, note: '' } : {}), skip: { ...skip, disabled: Boolean(blocked) } } };
    }
    return { ...common, ...now, failed: !blocked && !waiting, primary: blocked ? later('Use this plan') : waiting ? later('Preparing your plan…') : { label: 'Prepare plan again', action: 'optimize', disabled: false, note: '' } };
  }

  const costBy = new Map(result.sellerCosts.map(cost => [cost.sellerIndex, cost]));
  const costs = result.usedSellers.filter(({ sellerIndex }) => costBy.has(sellerIndex)).map(({ seller, sellerIndex }) => ({ seller, cost: costBy.get(sellerIndex) }));
  const badge = badgeFor(result, costs, confirmed), review = badge?.text === 'Needs review';
  const unshown = unshownModel(result.unshownCopies || []);
  const missing = sum(result.insufficientGroups, group => group.missingQuantity);
  const primary = check?.running ? later('Use this plan') : waiting ? later('Preparing your plan…')
    : result.partialPlan ? { label: 'Use this plan', action: 'confirm', disabled: true, note: `${count(missing, 'copy is', 'copies are')} missing. ${result.insufficientGroups.some(group => group.missingFromResult) ? 'Check a seller for the card, or leave it out in Cart.' : 'Adjust your quantities or printings first.'}` }
      : confirmed ? { label: 'Open your cart on Cardmarket', action: 'open-cart', disabled: false, note: 'Plan confirmed. The marks are on your cart page.' }
        : { label: confirming ? 'Confirming…' : 'Use this plan', action: 'confirm', disabled: confirming, note: NOTE };
  const now = result.comparisonShipments ?? parsed.sellers.filter(seller => seller.items?.length).length;
  return {
    ...common, mode: 'plan', total: panelMoney(result.selectedTotal), badge, label: '', saving: review ? { text: '', tone: '' } : savingOf(result, unshown),
    shipments: result.usedSellers.length, shipmentsLabel: shipmentsLabel(result.usedSellers.length, now),
    totalNote: result.partialPlan ? 'Only the copies found so far.' : result.shippingIncomplete ? 'Without the unknown shipping.' : !review && result.unwantedCopies && Number.isFinite(result.savings) ? `Compared without the ${count(result.unwantedCopies, 'copy', 'copies')} you left out: ${panelMoney(result.comparisonTotal)} for the same cards in ${wizard ? 'your Wizard result' : 'your cart'}.` : '',
    missing: result.insufficientGroups.map(group => group.missingFromResult && !group.allocatedQuantity ? `${group.displayCardName}: ${wizard && !group.replacesPrinting ? 'not in your Wizard result' : group.selectedWant?.minCondition ? 'no copy in the loaded offers' : 'choose its lowest condition in Cart'} (${count(group.desiredQuantity, 'copy', 'copies')} wanted)` : `${group.displayCardName || group.cardName}: ${group.allocatedQuantity} of ${group.desiredQuantity} copies found`)
      .concat(result.overLimit ? ['Cardmarket takes at most 8 copies of one printing from different sellers. More of it has to come from one seller.'] : []),
    dropMissing: Boolean(extra?.adding && editable && !confirmed && !check?.running && !waiting && result.insufficientGroups.some(group => group.missingFromResult)),
    extra: check?.running || waiting ? null : planOffer(extra, { wizard, cost: result.addedCost, money: panelMoney, fixed: confirmed || !editable }),
    unshown, unresolved: result.unresolvedSellers?.length || 0,
    sellers: planSellers({ result, outcomes, check: check?.phase === 'skipped' ? null : check, countries, wizard, choices, notes: buy?.notes }),
    buy,
    dial: { rows: choices?.rows || [], searching: Boolean(choices?.searching && !choices.waiting && !result.partialPlan), proof: result.partialPlan || choices?.waiting || !choices?.proof ? '' : proofText(choices) }, own: choices?.own || null,
    costs: [
      ['Cards', panelMoney(result.cardTotal)], ['Shipping', panelMoney(result.shippingTotal)],
      [`Trustee fees${costs.some(({ cost }) => feeEstimated(cost)) ? ', estimated' : ''}`, panelMoney(result.trusteeTotal)], ['Plan', panelMoney(result.selectedTotal)],
      ...(Number.isFinite(result.addedCost) ? [['Of that, cards added from your list', panelMoney(result.addedCost)]] : []),
      ...(review ? [] : [[`${wizard ? 'Your Wizard result' : 'Your cart now'}${result.unwantedCopies ? ', same cards' : ''}`, panelMoney(result.comparisonTotal ?? (result.unwantedCopies ? null : result.currentTotal))]])
    ],
    how: howLines(result, costs, wizard), primary
  };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
function badgeNode(badge) {
  if (!badge) return '';
  const node = badge.text === 'Estimate' ? el('span', 'p-est', 'estimate', icon('info'))
    : el('span', badge.text === 'Confirmed' ? 'p-est p-good' : 'p-est mark-warn', badge.text.toLowerCase(), icon(badge.text === 'Confirmed' ? 'check' : 'alert'));
  node.tabIndex = 0;
  node.dataset.tip = badge.tip;
  return node;
}

const warnings = (model, run) => [
  model.error && alertBox('danger', '', model.error),
  model.blocked && alertBox('warning', '', model.blocked),
  model.failed && alertBox('warning', '', 'The plan could not be prepared.'),
  model.missing.length > 0 && el('div', 'p-stack', alertBox('warning', 'This plan is incomplete.', ''), el('div', 'list', ...model.missing.map(text => el('p', 'p-note-row', text))),
    model.dropMissing && button('btn btn-sm btn-outline p-start', 'Leave out what is missing', () => run('drop-missing'), 'drop-missing')),
  model.unshown && el('div', 'p-stack', alertBox('warning', model.unshown.title, model.unshown.text),
    el('div', 'list', ...model.unshown.rows.map(text => el('p', 'p-note-row', text)), model.unshown.more > 0 && el('p', 'p-note-row', `and ${model.unshown.more} more`))),
  model.unresolved > 0 && alertBox('warning', `Shipping is unknown at ${count(model.unresolved, 'seller')}.`, 'Enter the country or the shipping cost below.')
];

function costFold({ costs, how }) {
  return costs.length > 0 && fold('plan-costs', { glyph: 'list', label: 'What the total includes' }, [
    el('div', 'p-costs', ...costs.map(([label, amount]) => el('p', label === 'Plan' ? 'sum' : '', el('span', '', label), el('span', 'p-price', amount)))),
    ...how.map(text => el('p', 'p-note-row', text))]);
}

// Price against shipments: the plan on screen among the cheapest plans found for fewer shipments.
function dialNode({ rows, searching }, run) {
  if (!rows.length) return searching && el('p', 'p-dial-wait', icon('loader'), 'Comparing price and shipments…');
  const node = el('div', 'p-dial', ...rows.map(({ parcels, text, selected }) => {
    const choice = button('', '', () => { if (!selected) run('choose-shipments', { parcels }); }, `shipments-${parcels}`);
    choice.append(el('b', '', icon('package'), String(parcels)), el('span', '', text));
    choice.setAttribute('aria-pressed', String(selected));
    choice.setAttribute('aria-label', `${count(parcels, 'shipment')}, ${text === 'cheapest' ? 'cheapest found' : `${text.slice(1)} more than the cheapest found`}`);
    return choice;
  }));
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', 'Price against shipments');
  return node;
}

// What the exact calculation (exact-plan.mjs) says about the plan on screen.
const proofText = ({ proof, limit }) => (proof === 'checking' ? 'Checking whether a cheaper plan exists…' : `Checked: no cheaper plan with ${limit === null ? 'these offers' : count(limit, 'shipment')}`);
const proofNode = text => text && el('p', 'p-hint p-proof', icon(text.startsWith('Checking') ? 'loader' : 'check'), text);

const ownNode = (own, run) => own && el('div', 'p-own', icon('hand'), el('span', '', `${count(own.count, 'choice')} of yours${own.above ? `, ${own.above}` : ''}`),
  button('link-btn', own.count > 1 ? 'Undo all' : 'Undo it', () => run('undo-swaps'), 'undo-swaps'));

const containers = new WeakMap();
const spoken = ({ total, saving, shipments, shipmentsLabel: { text, fewer } }) => `Plan: ${[total, saving.text, `${shipments} ${text.replace(/,$/, '')}`, fewer].filter(Boolean).join(', ')}`;
// Five parts that are redrawn on their own, so a running check leaves the list alone.
export function drawPlanStep(root, model, run) {
  if (!containers.has(root)) {
    const parts = { top: el('div', 'p-stack'), dial: el('div', 'p-choices'), status: el('div', 'p-reading'), cards: el('div', 'p-cards p-stack'), body: el('div', 'p-stack') };
    containers.set(root, parts);
    root.replaceChildren(parts.top, parts.dial, parts.status, parts.cards, parts.body);
  }
  const { top, dial, status, cards: pages, body } = containers.get(root), { check, cards = null, primary, dial: rows = { rows: [], searching: false, proof: '' }, own = null, extra = null, ...shown } = model;
  const { total, label, saving, badge, shipments, shipmentsLabel: side, totalNote } = shown;
  mountView(top, { total, label, saving, badge, shipments, side, totalNote }, () => {
    const tone = { good: 'p-save', warn: 'p-doubt' }[saving.tone] || 'p-plain', estimate = badgeNode(badge);
    return [keyNumber({
      value: total, side: shipments,
      label: [label && `${label}${estimate ? ',' : ''}`, saving.text && el('strong', tone, saving.tone === 'warn' ? icon('alert') : '', el('span', '', saving.text)), estimate].filter(Boolean),
      sideLabel: [side.text, side.fewer && el('strong', 'p-save', side.fewer)].filter(Boolean)
    }), totalNote && el('p', 'p-hint', totalNote)];
  });
  // A plan that is ready, or another one the user chose, is said once; not while it is being worked out.
  if (shown.mode !== 'plan') announceSummary(root, '');
  else if (!primary.label.endsWith('…')) announceSummary(root, spoken(shown));
  dial.hidden = !rows.rows.length && !rows.searching && !rows.proof && !own && !extra;
  mountView(dial, { rows, own, extra }, () => [dialNode(rows, run), !rows.searching && proofNode(rows.proof), ownNode(own, run), extraLine(extra, run)]);
  status.hidden = !check;
  // Nothing to say before the check: no gap, but the live region stays in the page.
  const quiet = check && !check.status && !check.alerts.length && !check.hints.length && !check.actions.length && !check.more;
  status.className = `p-reading${quiet ? ' quiet' : ''}`;
  if (check) drawStockStatus(status, check, run);
  drawCardStep(pages, cards, run);
  mountView(body, shown, () => {
    const folds = [restFold(shown.sellers, run), costFold(shown)].filter(Boolean);
    return [
      ...warnings(shown, run), shipmentRows(shown.sellers, run), saveRows(shown.sellers, run), goneRows(shown.sellers, shown.wizard, run),
      buyBlock(shown.buy, run),
      folds.length > 0 && el('div', 'p-folds', ...folds),
      shown.secondary && button('link-btn p-start', shown.secondary.label, () => run(shown.secondary.action), 'plan-adjust')
    ];
  });
}
