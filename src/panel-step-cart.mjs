// Cart step of the side panel: what it shows (pure model) and its DOM. Reading and importing stay
// with the app's own controls; see STEP_ACTIONS in panel-flow.mjs.
import { parseExtractedCartPayload } from './importer.mjs?v=20261224g';
import { onlyExpectedAdditions } from './cart-change.mjs?v=20261224g';
import { buildCanonicalCartSnapshot, stableStringify } from './confirmed-plan.mjs?v=20261224g';
import { captureAge, resultPage } from './page-captures.mjs?v=20261224g';
import { otherResults } from './wizard-results.mjs?v=20261224g';
import { alertBox, badge, button, cardmarketUrl, count, disclosure, el, mountView, pageLink, panelMoney } from './panel-view.mjs?v=20261224g';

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

const copiesOf = seller => (seller.items || []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
const known = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

// What re-reading the cart means while a plan is confirmed for it. In Check the cart is compared
// with the plan (src/plan-progress.mjs) and never imported: removing the planned rows, or putting
// a Wizard result in the cart, is what the plan asks for.
export function classifyCartRead({ payload, current, shippingData, confirmedPlan, progress, step = 'cart' }) {
  if (!confirmedPlan) return 'new';
  if (step === 'verify') return 'check';
  const read = parseExtractedCartPayload(JSON.stringify(payload), shippingData);
  if (!read.ok) return 'changed';
  const snapshot = parsed => stableStringify(buildCanonicalCartSnapshot(parsed));
  if (snapshot(current) === snapshot(read.parsed)) return 'same';
  return progress?.sessionId === confirmedPlan.sessionId
    && onlyExpectedAdditions(current, read.parsed, confirmedPlan.addRows, progress) ? 'additions' : 'changed';
}

// notice: { tone, text } from the last read; a changed Cardmarket page arrives here as "danger".
export function cartStepModel({ parsed, activePage = {}, busy = false, notice = null, storageError = '', editable = true, cartUrl = '', readAt = null, wizardResults = [], now = Date.now() } = {}) {
  const sellers = parsed?.sellers || [];
  const type = activePage.type || 'other';
  const readable = type === 'cart' ? { label: 'Read this cart', action: 'read-cart' }
    : type === 'wizard' ? { label: 'Read this Wizard result', action: 'read-wizard' } : null;
  if (!sellers.length) {
    const link = path => cardmarketUrl(path, activePage.url, cartUrl);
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
  const cards = sellers.reduce((sum, seller) => sum + copiesOf(seller), 0);
  // Further Wizard results of the last 24 hours, whose offers join the plan (wizard-results.mjs).
  const others = wizard ? otherResults(wizardResults, sellers, now).length : 0;
  const page = resultPage({ sourceUrl: activePage.url });
  const newResult = wizard && type === 'wizard' && page !== '' && !wizardResults.some(result => resultPage(result) === page);
  const notes = parsed.warnings || [];
  const total = sellers.every(seller => known(seller.total))
    ? panelMoney(sellers.reduce((sum, seller) => sum + Number(seller.total), 0)) : 'Unknown';
  return {
    mode: 'read', notice, storageError, editable, notes, wizard,
    alert: notes.length
      ? { tone: 'warning', strong: wizard ? 'Wizard result read.' : 'Cart read.', text: `${count(notes.length, 'detail needs', 'details need')} a look below.` }
      : others > 0
        ? { tone: 'success', strong: `${others + 1} Wizard results read.`, text: 'The plan can use the offers of all of them. The best one is shown here and is what the plan is compared with.' }
      : wizard
        ? { tone: 'success', strong: 'Wizard result read.', text: `${count(sellers.length, 'seller')} and ${count(cards, 'card')}. Trustee fees are not listed there.` }
        : { tone: 'success', strong: 'Cart read.', text: `All ${count(sellers.length, 'seller block')} and ${count(cards, 'card')} matched the page.` },
    stats: [[String(cards), 'cards'], [String(sellers.length), 'sellers'], [total, wizard ? 'Wizard total' : 'cart total']],
    sellers: sellers.map(seller => ({
      code: countryCode(seller.sellerCountry), country: seller.sellerCountry || 'Unknown country',
      name: seller.sellerName, cards: count(copiesOf(seller), 'card'), total: panelMoney(seller.total)
    })),
    reread: editable && readable ? { action: readable.action, label: busy ? 'Reading…' : newResult ? 'Read this result too' : 'Refresh', age: readAt ? captureAge({ capturedAt: new Date(readAt).toISOString() }, now).text : '', disabled: busy } : null,
    primary: { label: 'Use this cart →', action: 'use-cart', disabled: busy, note: '' }
  };
}

export function drawCartStep(root, model, run) {
  mountView(root, model, () => {
    const notice = el('div', 'p-stack',
      model.storageError && alertBox('danger', '', model.storageError),
      model.storageError && model.editable && button('btn btn-sm btn-outline p-start', 'Try again', () => run('retry'), 'cart-retry'),
      model.notice && alertBox(model.notice.tone, '', model.notice.text));
    notice.hidden = !model.storageError && !model.notice;
    if (model.mode === 'empty') {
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
    const list = model.sellers.map(seller => {
      const code = el('span', 'cc', seller.code);
      code.title = seller.country;
      return el('div', 'item', code, el('span', 'p-min', el('span', 'title', seller.name), el('span', 'meta', ` · ${seller.cards}`)), el('span', 'end', seller.total));
    });
    return [notice, alertBox(model.alert.tone, model.alert.strong, model.alert.text),
      el('div', 'stats', ...model.stats.map(([value, label]) => el('div', 'stat', el('div', 'v', value), el('div', 'k', label)))),
      disclosure('cart-sellers', false, [el('span', '', `Sellers in this ${model.wizard ? 'result' : 'cart'}`), el('span', 'p-hint', String(model.sellers.length))], list),
      model.notes.length > 0 && disclosure('cart-notes', false, [el('span', '', 'Details to check'), el('span', 'p-hint', String(model.notes.length))],
        model.notes.map(note => el('p', 'p-note-row', note))),
      model.reread && el('div', 'p-row', Object.assign(button('btn btn-sm btn-outline', model.reread.label, () => run(model.reread.action), 'cart-reread'), { disabled: model.reread.disabled }), model.reread.age && el('span', 'p-hint', model.reread.age))];
  });
}
