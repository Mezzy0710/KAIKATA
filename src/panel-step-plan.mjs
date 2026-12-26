// Plan screen of the side panel: the total, how many shipments, what needs the user, the search
// (panel-plan-search.mjs), who to buy from and three closed lines. Before the search it shows the cart or Wizard
// result as it is.
// Pure model of the optimizer's result + DOM. Nothing is optimized or matched again here.
import { cartTotalNow } from './seller-cost.mjs?v=20261230a1';
import { buyBlock } from './panel-plan-buy.mjs?v=20261230a1';
import { box, boxFold, isOpened, needBox, setOpened } from './panel-box.mjs?v=20261230a1';
import { drawSearch, searchModel, searchTrouble } from './panel-plan-search.mjs?v=20261230a1';
import { currentSellers, offerLine, planSellers, saveLines, sellerNode, shipmentRows, shippingEstimated } from './panel-plan-sellers.mjs?v=20261230a1';
import { alertBox, button, cardmarketUrl, count, el, icon, keyNumber, mountView, panelMoney } from './panel-view.mjs?v=20261230a1';
import { planOffer } from './missing-cards.mjs?v=20261230a1';
import { extraLine } from './panel-step-lists.mjs?v=20261230a1';
import { announceSummary } from './panel-a11y.mjs';

const EPSILON = 0.005;
export const MAX_UNSHOWN = 10;
const NOTE = 'Next: put these cards in your cart';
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

// Copies the newest reading does not show (unshownCopies in wizard-results.mjs): one problem per copy, until the user looked.
function unshownModel(copies) {
  return {
    copies: sum(copies, one => one.quantity - one.shown),
    rows: copies.map(({ cardName, sellerName, quantity, shown, where, id }) => ({ id, cardName, sellerName, title: `${cardName} may be sold`, short: `${sellerName} shows ${shown || 'none'} of ${quantity}`,
      text: `${where === 'wizard' ? `Your newest Wizard result shows ${shown || 'none'} of ${count(quantity, 'copy', 'copies')} at ${sellerName}` : shown ? `${sellerName}’s newest page shows ${shown} of ${quantity} copies` : `${sellerName}’s newest page does not show it. It can also be in your Cardmarket cart already`}. Check it before you order.` }))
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
function savingOf(result, unshown, wizard) {
  if (!Number.isFinite(result.savings)) return { text: '', tone: '' };
  const amount = panelMoney(Math.abs(result.savings)), than = wizard ? 'the Wizard' : 'your cart';
  if (Math.abs(result.savings) < EPSILON) return { text: `same as ${than}`, tone: '' };
  if (result.savings < 0) return { text: `${amount} more than ${than}`, tone: '' };
  return unshown.copies ? { text: `${amount} less, if ${count(unshown.copies, 'copy is', 'copies are')} still there`, tone: 'warn' } : { text: `${amount} less than ${than}`, tone: 'good' };
}

function shipmentsLabel(planned, now) {
  const words = planned === 1 ? 'shipment' : 'shipments';
  return planned < now ? { text: `${words},`, fewer: `${now - planned} fewer` } : { text: planned > now ? `${words}, ${planned - now} more` : words, fewer: '' };
}

// The cart or Wizard result as it is: before the search, while the first one runs, and without a plan.
function currentModel(parsed, check, wizard) {
  const rows = currentSellers(parsed, check), total = rows.some(row => row.total === 'Unknown') ? null : cartTotalNow(parsed.sellers);
  const cards = sum(parsed.sellers.flatMap(seller => seller.items || []), item => Number(item.price) * (Number(item.quantity) || 1));
  return {
    mode: 'now', total: panelMoney(total), shipments: rows.length, shipmentsLabel: { text: rows.length === 1 ? 'shipment' : 'shipments', fewer: '' },
    label: wizard ? 'your Wizard result' : 'your cart now', saving: { text: '', tone: '' }, badge: null, sellersTitle: wizard ? 'Your Wizard result' : 'Your cart now',
    sellers: { buy: rows, gone: [], save: [], rest: [] }, savers: [], how: [],
    sums: total === null || !Number.isFinite(cards) ? [] : [[['Cards', panelMoney(cards)], ['Shipping and fees', panelMoney(total - cards)], [wizard ? 'Your Wizard result' : 'Your cart now', panelMoney(total), 'sum']]]
  };
}

// The sums behind "estimate": what the plan costs, and what the same cards cost now.
function sumsOf(result, costs, { wizard, review }) {
  const now = wizard ? 'Your Wizard result' : 'Your cart now', same = result.comparisonTotal, before = result.currentTotal;
  const plan = [['Cards', panelMoney(result.cardTotal)], ['Shipping', panelMoney(result.shippingTotal)], [`Trustee fees${costs.some(({ cost }) => feeEstimated(cost)) ? ', estimated' : ''}`, panelMoney(result.trusteeTotal)],
    ['Your plan', panelMoney(result.selectedTotal), 'sum'], ...(Number.isFinite(result.addedCost) ? [['Of that, cards added from your list', panelMoney(result.addedCost)]] : [])];
  if (review || !Number.isFinite(same ?? before)) return [plan];
  const cut = result.unwantedCopies && Number.isFinite(before) && Number.isFinite(same) ? before - same : 0;
  return [plan, cut > EPSILON ? [[now, panelMoney(before)], [`without the ${count(result.unwantedCopies, 'copy', 'copies')} you left out`, `−${panelMoney(cut)}`], ['Same cards there', panelMoney(same), 'sum']]
    : [[result.unwantedCopies ? `${now}, same cards` : now, panelMoney(same ?? before), 'sum']]];
}

// Up to three such copies are problems of their own; more share one line, with a row for each.
function unshownNeeds(rows, known) {
  const actions = ({ id, sellerName }) => [{ label: 'Open the seller ↗', href: cardmarketUrl(`Users/${encodeURIComponent(sellerName)}/Offers/Singles`, known) }, id && { action: 'still-there', detail: { id }, key: `there-${id}`, label: 'It is still there' }].filter(Boolean);
  if (rows.length <= 3) return rows.map((one, index) => ({ key: `unshown-${index}`, title: one.title, text: one.text, actions: actions(one) }));
  const more = rows.length - MAX_UNSHOWN;
  return [{ key: 'unshown', title: `${rows.length} cards may be sold`, text: 'The newest pages do not show enough copies of them. They can also be in your Cardmarket cart already. Check them before you order.',
    list: [...rows.slice(0, MAX_UNSHOWN).map(one => ({ title: one.cardName, text: one.short, actions: actions(one) })), ...(more > 0 ? [{ title: `${more} more`, text: rows.slice(MAX_UNSHOWN).map(one => `${one.cardName} at ${one.sellerName}`).join(', '), actions: [] }] : [])] }];
}

// What has to be looked at before the plan can be trusted: the amber box, most important first.
function needsOf({ result, blocked, failed, unshown, wizard, canDrop, known }) {
  const change = { action: 'adjust', label: 'Change what I accept' };
  const missing = (result?.insufficientGroups || []).map((group, index) => {
    const name = group.displayCardName || group.cardName, none = !group.allocatedQuantity;
    return {
      key: `missing-${index}`, title: none ? `${name} was not found` : `Only ${group.allocatedQuantity} of ${group.desiredQuantity} copies of ${name} found`,
      text: group.missingFromResult && none && !group.selectedWant?.minCondition ? 'Choose the lowest condition you accept in Cart. Without it no offer can be used.'
        : `${group.missingFromResult && none && wizard && !group.replacesPrinting ? 'It is not in your Wizard result, and none' : 'None'} of the sellers compared has ${none ? 'a copy' : 'another copy'} that fits your list.`,
      actions: [group.missingFromResult && canDrop && { action: 'drop-missing', detail: { group: index }, label: none ? 'Leave it out' : 'Buy only these' }, change].filter(Boolean)
    };
  });
  return [
    blocked && { key: 'blocked', title: 'Something could not be read', text: blocked },
    failed && { key: 'failed', title: 'The plan could not be worked out', text: 'Press “Try again” below. If it happens again, read your cart or Wizard result again.' },
    ...missing,
    result?.overLimit && { key: 'limit', title: 'Too many copies of one printing', text: 'Cardmarket takes at most 8 copies of one printing from different sellers. More of it has to come from one seller.', actions: [change] },
    result?.unresolvedSellers?.length && { key: 'shipping', title: `Shipping is unknown at ${count(result.unresolvedSellers.length, 'seller')}`, text: 'Enter the country or the shipping cost at the end of this page.' },
    ...unshownNeeds(unshown.rows, known)
  ].filter(Boolean);
}

// result: the plan on screen (while a search runs, the one from before it). outcomes: what became of each
// loaded offer (mergeCandidateOffers). check: stockStepModel, null when nobody can search here. cards: cardStepModel. search: the run
// of panel-plan-search.mjs. choices: what the user can choose instead (panel-plan-choices.mjs). busy: the plan is being worked out.
// blocked: why no plan can be made. known: an address of Cardmarket, for links.
export function planStepModel({ parsed, result, outcomes = [], check = null, countries, confirmed = false, choices = null, busy = false, confirming = false, blocked = '', error = '', editable = true, buy = null, cards = null, search: run = null, extra = null, known = '' } = {}) {
  const wizard = parsed?.source === 'wizard-capture', running = Boolean(run?.active || check?.running || cards?.running);
  const before = check?.phase === 'before' && !running && !check.ending, waiting = busy || check?.ending === true || Boolean(result && choices?.waiting);
  const copies = result ? sum(result.selectedOffers || [], offer => Number(offer.requiredQuantity) || 1) : 0, missing = sum(result?.insufficientGroups || [], group => group.missingQuantity);
  const proof = result?.partialPlan || choices?.waiting || !choices?.proof ? '' : proofText(choices);
  const search = searchModel({ check, cards, run, wizard, waiting, proof, order: { copies, missing, choices: choices?.own?.count || 0, cards: parsed?.sellers.flatMap(seller => seller.items || []).length || 0 } });
  const common = { error, editable, wizard, search, adjust: editable && !before && !running ? { action: 'adjust', label: 'Change quantities or printings' } : null, how: [], savers: [], extra: null, buy: null };
  const later = label => ({ label, action: '', disabled: true, note: running ? 'Keep this Cardmarket tab open. You can use other tabs.' : '' });
  const needs = more => [searchTrouble({ check, cards, model: search }), ...needsOf({ result: null, blocked, unshown: unshownModel([]), known, ...more })].filter(Boolean);
  if (before || !result) {
    const now = { ...common, ...currentModel(parsed, check, wizard) };
    if (running) return { ...now, needs: [], primary: later('Use this plan') };
    if (before) {
      const { start } = search;
      return { ...now, needs: needs(), primary: { ...start, ...(blocked ? { disabled: true, note: '' } : {}), skip: { label: `Skip and keep ${wizard ? 'the Wizard result' : 'my cart'}`, action: 'skip-sync', disabled: Boolean(blocked) } } };
    }
    const failed = !blocked && !waiting;
    return { ...now, needs: needs({ failed }), primary: blocked ? later('Use this plan') : waiting ? later('Working out the cheapest way…') : { label: 'Try again', action: 'optimize', disabled: false, note: '' } };
  }

  const costBy = new Map(result.sellerCosts.map(cost => [cost.sellerIndex, cost]));
  const costs = result.usedSellers.filter(({ sellerIndex }) => costBy.has(sellerIndex)).map(({ seller, sellerIndex }) => ({ seller, cost: costBy.get(sellerIndex) }));
  const badge = badgeFor(result, costs, confirmed), review = badge?.text === 'Needs review';
  const unshown = unshownModel(result.unshownCopies || []);
  const primary = running ? later('Use this plan') : waiting ? later('Working out the cheapest way…')
    : result.partialPlan ? { label: 'Use this plan', action: 'confirm', disabled: true, note: missing ? `First decide about the missing ${missing === 1 ? 'card' : 'cards'}.` : 'First look at the box above.' }
      : confirmed ? { label: 'Open your cart on Cardmarket', action: 'open-cart', disabled: false, note: 'Plan confirmed. The marks are on your cart page.' }
        : { label: confirming ? 'Confirming…' : 'Use this plan', action: 'confirm', disabled: confirming, note: NOTE };
  const now = result.comparisonShipments ?? parsed.sellers.filter(seller => seller.items?.length).length;
  const sellers = planSellers({ result, outcomes, check: check?.phase === 'skipped' ? null : check, countries, wizard, choices, notes: buy?.notes });
  const canDrop = Boolean(extra?.adding && editable && !confirmed && !running && !waiting);
  return {
    ...common, mode: 'plan', total: panelMoney(result.selectedTotal), badge, label: '',
    saving: missing ? { text: `${count(missing, 'copy', 'copies')} missing`, tone: 'warn' } : review ? { text: 'not complete', tone: 'warn' } : savingOf(result, unshown, wizard),
    shipments: result.usedSellers.length, shipmentsLabel: missing ? { text: result.usedSellers.length === 1 ? 'shipment' : 'shipments', fewer: '' } : shipmentsLabel(result.usedSellers.length, now),
    needs: needs({ result, unshown, wizard, canDrop }), sellers, savers: saveLines(sellers), sellersTitle: `Buy from ${count(sellers.buy.length, 'seller')}`,
    extra: running || waiting ? null : planOffer(extra, { wizard, cost: result.addedCost, money: panelMoney, fixed: confirmed || !editable }),
    buy, dial: { rows: choices?.rows || [], searching: Boolean(choices?.searching && !choices.waiting && !result.partialPlan), proof }, own: choices?.own || null,
    sums: sumsOf(result, costs, { wizard, review }), how: [...howLines(result, costs, wizard), proof && `${proof}.`.replace('….', '…')].filter(Boolean), primary
  };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
// "estimate" opens the sums it stands for.
const SUMS = 'plan-sums';
function sumsButton({ badge, mode }, open, flip) {
  const text = badge ? badge.text === 'Needs review' ? 'details' : badge.text.toLowerCase() : mode === 'now' ? 'details' : 'the sum';
  const node = button(`p-est${badge?.text === 'Confirmed' ? ' p-good' : ''}`, text, flip, SUMS);
  node.append(icon(badge?.text === 'Confirmed' ? 'check' : 'info'));
  node.setAttribute('aria-expanded', String(open));
  return node;
}
const sumsNode = ({ sums, badge, how }) => el('div', 'x-sums', ...sums.map(rows => el('div', '', ...rows.map(([label, amount, kind]) => el('p', kind || '', el('span', '', label), el('span', '', amount))))),
  badge?.tip && el('span', 'x-small', badge.tip), ...how.map(text => el('span', 'x-small', text)));

// Price against shipments: the plan on screen among the cheapest plans found for fewer shipments.
function dialNode({ rows, searching, proof }, run) {
  if (!rows.length) return searching && el('p', 'p-dial-wait', icon('loader'), 'Comparing price and shipments…');
  const node = el('div', 'p-dial', ...rows.map(({ parcels, text, selected }) => {
    const choice = button('', '', () => { if (!selected) run('choose-shipments', { parcels }); }, `shipments-${parcels}`), proven = selected && proof.startsWith('Checked');
    choice.append(el('b', '', String(parcels)), el('span', '', proven && icon('check'), text));
    choice.setAttribute('aria-pressed', String(selected));
    choice.setAttribute('aria-label', `${count(parcels, 'shipment')}, ${text === 'cheapest' ? 'cheapest found' : `${text.slice(1)} more than the cheapest found`}${proven ? `. ${proof}` : ''}`);
    if (proven) choice.title = proof;
    return choice;
  }));
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', 'How many shipments');
  return el('div', 'p-ask-dial', el('p', '', el('b', '', 'How many shipments? '), el('span', 'x-small', 'Fewer parcels, higher price.')), node);
}

// What the exact calculation (exact-plan.mjs) says about the plan on screen.
const proofText = ({ proof, limit }) => (proof === 'checking' ? 'Checking whether a cheaper plan exists…' : `Checked: no cheaper plan with ${limit === null ? 'these offers' : count(limit, 'shipment')}`);

const ownNode = (own, run) => own && el('div', 'p-own', icon('hand'), el('span', '', `${count(own.count, 'choice')} of yours${own.above ? `, ${own.above}` : ''}`),
  button('link-btn', own.count > 1 ? 'Undo all' : 'Undo it', () => run('undo-swaps'), 'undo-swaps'));

// The closed lines at the end: what they are for stands in them.
function moreLines({ sellers, savers, buy, wizard, mode }, run) {
  if (mode !== 'plan') return null;
  const rows = list => list.map(seller => sellerNode(seller, run)), others = [...sellers.save, ...sellers.rest], noted = buy ? new Set(buy.notes.map(note => note.demand)).size : 0;
  const lines = [
    savers.length > 0 && boxFold('plan-save', { glyph: 'package', color: 'violet', title: 'Save one more shipment', sub: 'Buy a card elsewhere for a little more', value: savers.length }, savers.map(line => offerLine(line, run))),
    sellers.gone.length > 0 && boxFold('plan-gone', { glyph: 'store', color: 'slate', title: wizard ? 'Wizard sellers left out' : 'Sellers leaving your cart', sub: wizard ? 'Your plan gets their cards elsewhere' : 'Your plan does not need them any more', value: sellers.gone.length, flush: true }, rows(sellers.gone)),
    others.length > 0 && boxFold('plan-rest', { glyph: 'list', color: 'teal', title: 'Other sellers compared', sub: 'What they have, and why it is not in your plan', value: others.length, flush: true }, rows(others)),
    buy && boxFold('plan-buy', { glyph: 'sparkles', color: 'rose', title: 'Other versions of your cards', sub: 'Cheaper printings and coming reprints', value: noted || '' }, buyBlock(buy, run))
  ].filter(Boolean);
  return lines.length > 0 && box(...lines);
}

const containers = new WeakMap();
const spoken = ({ total, saving, shipments, shipmentsLabel: { text, fewer } }) => `Plan: ${[total, saving.text, `${shipments} ${text.replace(/,$/, '')}`, fewer].filter(Boolean).join(', ')}`;
// Parts that are redrawn on their own, so a running search leaves the list alone.
export function drawPlanStep(root, model, run) {
  if (!containers.has(root)) {
    const parts = { top: el('div', 'p-stack'), dial: el('div', 'p-choices'), needs: el('div', 'p-stack'), search: el('div', 'p-search'), body: el('div', 'p-stack') };
    containers.set(root, parts);
    root.replaceChildren(...Object.values(parts));
  }
  const parts = containers.get(root), { search, primary, needs, dial: rows = { rows: [], searching: false, proof: '' }, own = null, extra = null, ...shown } = model;
  const { total, label, saving, badge, shipments, shipmentsLabel: side, sums, how, mode, error } = shown, open = isOpened(SUMS);
  mountView(parts.top, { total, label, saving, badge, shipments, side, sums, how, mode, open, error }, () => {
    const tone = { good: 'p-save', warn: 'p-doubt' }[saving.tone] || 'p-plain';
    const flip = () => { setOpened(SUMS, !isOpened(SUMS)); drawPlanStep(root, model, run); };
    return [keyNumber({
      value: total, side: shipments,
      label: [label, saving.text && el('strong', tone, el('span', '', saving.text)), sums.length > 0 && sumsButton(shown, open, flip)].filter(Boolean),
      sideLabel: [side.text, side.fewer && el('strong', 'p-save', side.fewer)].filter(Boolean)
    }), open && sums.length > 0 && sumsNode(shown), error && alertBox('danger', '', error)];
  });
  // A plan that is ready, or another one the user chose, is said once; not while it is being worked out.
  if (mode !== 'plan') announceSummary(root, '');
  else if (!primary.label.endsWith('…')) announceSummary(root, spoken(shown));
  parts.dial.hidden = !rows.rows.length && !rows.searching && !own && !extra;
  mountView(parts.dial, { rows, own, extra }, () => [dialNode(rows, run), ownNode(own, run), extraLine(extra, run)]);
  parts.needs.hidden = !needs.length;
  mountView(parts.needs, needs, () => [needBox(needs, run)]);
  drawSearch(parts.search, search, run);
  mountView(parts.body, shown, () => [
    shipmentRows(shown.sellers, shown.sellersTitle, run), moreLines(shown, run),
    shown.adjust && button('link-btn p-start', shown.adjust.label, () => run(shown.adjust.action), 'plan-adjust')
  ]);
}
