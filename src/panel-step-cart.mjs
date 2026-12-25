// Cart screen of the side panel: what it shows (pure model) and its DOM. It joins the cart or Wizard
// result with its wants list (panel-step-lists.mjs). Reading and importing stay with the app's own
// controls; see STEP_ACTIONS in panel-flow.mjs.
import { parseExtractedCartPayload } from './importer.mjs?v=20261225y4';
import { onlyExpectedAdditions } from './cart-change.mjs?v=20261225y4';
import { buildCanonicalCartSnapshot, stableStringify } from './confirmed-plan.mjs?v=20261225z1';
import { captureAge, resultKey, resultPage } from './page-captures.mjs?v=20261225y4';
import { isFreshResult, otherResults } from './wizard-results.mjs?v=20261225y4';
import { cartTotalNow, observedShippingOf } from './seller-cost.mjs?v=20261225y4';
import { listAlerts, listChoices, listFold, listQuestions, listsStepModel } from './panel-step-lists.mjs?v=20261225y4';
import { conditionPill } from './panel-icons.mjs?v=20261225y4';
import { alertBox, badge, button, cardmarketUrl, count, el, fold, icon, keyNumber, mountView, pageLink, panelMoney, sellerRow } from './panel-view.mjs?v=20261225y4';

let countryCodes = null;
export function countryCode(name) {
  if (!countryCodes) {
    countryCodes = new Map([['czech republic', 'CZ']]);
    const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
    for (let a = 65; a <= 90; a += 1) {
      for (let b = 65; b <= 90; b += 1) {
        const code = String.fromCharCode(a, b), label = names.of(code)?.toLowerCase();
        // Skips retired codes: DD and UK resolve to DE and GB.
        if (label && !countryCodes.has(label) && new Intl.Locale(`und-${code}`).region === code) countryCodes.set(label, code);
      }
    }
  }
  return countryCodes.get(String(name || '').trim().toLowerCase()) || '?';
}

const CONDITION_CODES = { mint: 'MT', 'near mint': 'NM', excellent: 'EX', good: 'GD', 'light played': 'LP', played: 'PL', poor: 'PO' };
export const conditionCode = item => item.conditionCode || CONDITION_CODES[String(item.condition || '').toLowerCase()] || item.condition;
const known = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

// What re-reading the cart means while a plan is confirmed for it. In Apply the cart is compared
// with the plan (src/plan-progress.mjs) and never imported: removing the planned rows, or putting
// a Wizard result in the cart, is what the plan asks for.
export function classifyCartRead({ payload, current, shippingData, confirmedPlan, progress, step = 'cart' }) {
  if (!confirmedPlan) return 'new';
  if (step === 'verify' || step === 'apply') return 'check';
  const read = parseExtractedCartPayload(JSON.stringify(payload), shippingData);
  if (!read.ok) return 'changed';
  const snapshot = parsed => stableStringify(buildCanonicalCartSnapshot(parsed));
  if (snapshot(current) === snapshot(read.parsed)) return 'same';
  return progress?.sessionId === confirmedPlan.sessionId
    && onlyExpectedAdditions(current, read.parsed, confirmedPlan.addRows, progress) ? 'additions' : 'changed';
}

export function sellerView(seller, index) {
  const shipping = known(seller.shippingCostOverride) ? Number(seller.shippingCostOverride) : observedShippingOf(seller);
  return {
    key: `seller-${index}`, name: seller.sellerName, country: seller.sellerCountry,
    shipping: known(shipping) ? panelMoney(shipping) : '',
    total: panelMoney(known(seller.total) ? cartTotalNow([seller]) : null),
    items: (seller.items || []).map(item => ({ name: item.cardName, quantity: Number(item.quantity) || 1, condition: conditionCode(item), price: panelMoney(item.price) }))
  };
}

// notice: { tone, text } from the last read; a changed Cardmarket page arrives here as "danger".
// The rest after `now` is what the wants list needs (see listsStepModel).
export function cartStepModel({ parsed, activePage = {}, busy = false, notice = null, storageError = '', editable = true, cartUrl = '', readAt = null, wizardResults = [], now = Date.now(),
  offerGroups = [], demandGroups = null, desired = {}, preferences = {}, captures = null, accepted = false } = {}) {
  const sellers = parsed?.sellers || [];
  const type = activePage.type || 'other';
  const readable = type === 'cart' ? { label: 'Read this cart', action: 'read-cart' }
    : type === 'wizard' ? { label: 'Read this Wizard result', action: 'read-wizard' } : null;
  const link = path => cardmarketUrl(path, activePage.url, cartUrl);
  if (!sellers.length) {
    return {
      mode: 'empty', notice, storageError, editable, hint: !readable && !notice,
      options: [
        { id: 'wizard', title: 'Shopping Wizard result', text: 'Usual start: run the Wizard on your wants list.', open: type === 'wizard', href: link('Wants/ShoppingWizard') },
        { id: 'cart', title: 'Cardmarket cart', text: 'Cards you already put in your cart.', open: type === 'cart', href: link('ShoppingCart') }
      ],
      primary: readable
        ? { ...readable, label: busy ? 'Reading…' : readable.label, disabled: busy, note: '' }
        : { label: 'Read cart', action: '', disabled: true, note: 'Waiting for a cart or Wizard page' }
    };
  }
  const wizard = parsed.source === 'wizard-capture';
  // Further Wizard results of the last 24 hours, whose offers join the plan (wizard-results.mjs).
  const others = wizard ? otherResults(wizardResults, sellers, now).length : 0;
  const imported = resultKey(sellers);
  const dropped = wizard ? wizardResults.filter(result => !isFreshResult(result, now) && resultKey(result.data.sellers) !== imported).length : 0;
  const page = resultPage({ sourceUrl: activePage.url });
  const newResult = wizard && type === 'wizard' && page !== '' && !wizardResults.some(result => resultPage(result) === page);
  const age = readAt ? captureAge({ capturedAt: new Date(readAt).toISOString() }, now).text : '';
  const reread = editable && readable ? { action: readable.action, label: busy ? 'Reading…' : newResult ? 'Read this result too' : 'Refresh', disabled: busy } : null;
  const lists = listsStepModel({ parsed, offerGroups, demandGroups, desired, preferences, captures, accepted, editable, activePage, cartUrl, now });
  // While the list is open in the tab the footer reads it; otherwise it waits for the user's choice.
  const primary = lists.mode !== 'unread' ? lists.primary
    : lists.openId ? lists.primary : { label: 'Make a plan', action: '', disabled: true, note: 'Choose a wants list first' };
  const total = sellers.every(seller => known(seller.total)) ? panelMoney(cartTotalNow(sellers)) : 'Unknown';
  return {
    // A failed save is also one of the list's errors: said once.
    mode: 'read', notice, storageError: lists.errors.some(error => error.text === storageError) ? '' : storageError, editable, wizard, lists, reread,
    total, label: wizard ? 'your Wizard result' : 'your cart now', estimate: sellers.some(seller => seller.trusteeUnknown === true),
    shipments: sellers.length,
    results: {
      text: wizard ? `${count(others + 1, 'Wizard result')} read` : 'Cart read', age,
      add: wizard && editable && !reread ? link('Wants/ShoppingWizard') : '',
      dropped: dropped ? `${count(dropped, 'result is', 'results are')} over 24 hours old and no longer used.` : ''
    },
    notes: parsed.warnings || [],
    sellers: sellers.map(sellerView),
    primary: { ...primary, disabled: primary.disabled || busy }
  };
}

function emptyScreen(model, notice) {
  return [notice, el('p', 'p-text', 'Start from either one. KAIKATA reads the page you have open.'),
    ...model.options.map(option => {
      const node = el('div', `p-option${option.open ? ' active' : ''}`,
        el('span', '', el('h3', 'p-title', option.title), el('span', 'p-hint', option.text)),
        option.open ? badge('success', 'check', 'Open') : pageLink('btn btn-sm btn-outline', 'Open ↗', option.href));
      node.dataset.source = option.id;
      return node;
    }),
    model.hint && alertBox('info', '', 'Open your cart or a Wizard result in the Cardmarket tab. This panel updates by itself.')];
}

function sellerNode(seller) {
  return sellerRow({ key: seller.key, name: seller.name, country: seller.country, shipping: seller.shipping, total: seller.total,
    body: seller.items.map(item => el('div', 'p-offer', el('span', 'p-min', `${item.quantity}× ${item.name}`), conditionPill(item.condition), el('span', 'p-price', item.price))) });
}

export function drawCartStep(root, model, run) {
  mountView(root, model, () => {
    const notice = el('div', 'p-stack',
      model.storageError && alertBox('danger', '', model.storageError),
      model.storageError && model.editable && button('btn btn-sm btn-outline p-start', 'Try again', () => run('retry'), 'cart-retry'),
      model.notice && alertBox(model.notice.tone, '', model.notice.text));
    notice.hidden = !model.storageError && !model.notice;
    if (model.mode === 'empty') return emptyScreen(model, notice);
    let estimate = '';
    if (model.estimate) {
      estimate = el('span', 'p-est', 'estimate', icon('info'));
      estimate.tabIndex = 0;
      estimate.dataset.tip = 'The Wizard does not list trustee fees, so KAIKATA estimates them.';
    }
    const { results, lists } = model;
    const reread = model.reread && Object.assign(button('link-btn p-end', model.reread.label, () => run(model.reread.action), 'cart-reread'), { disabled: model.reread.disabled });
    return [notice,
      keyNumber({ value: model.total, label: estimate ? [`${model.label},`, estimate] : model.label, side: model.shipments, sideLabel: model.shipments === 1 ? 'shipment' : 'shipments' }),
      el('div', 'p-status', icon(model.wizard ? 'wand' : 'cart'), el('span', 'p-min', results.text, results.age && el('span', 'p-hint', results.age)),
        reread || (results.add && pageLink('link-btn p-end', 'Add another ↗', results.add))),
      results.dropped && el('p', 'p-hint', results.dropped),
      ...listAlerts(lists, run),
      ...listQuestions(lists, run),
      ...(lists.mode === 'unread' ? listChoices(lists, run) : []),
      el('div', 'p-folds',
        listFold(lists, run),
        model.notes.length > 0 && fold('cart-notes', { glyph: 'alert', label: 'Details to check', note: String(model.notes.length) }, model.notes.map(note => el('p', 'p-note-row', note))),
        fold('cart-sellers', { glyph: 'store', label: count(model.sellers.length, 'seller'), note: 'with shipping' }, model.sellers.map(sellerNode)))];
  });
}
