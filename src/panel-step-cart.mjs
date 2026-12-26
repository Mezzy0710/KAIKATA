// Cart screen of the side panel: what it shows (pure model) and its DOM. It joins the cart or Wizard
// result with its wants list (panel-step-lists.mjs). Reading and importing stay with the app's own
// controls; see STEP_ACTIONS in panel-flow.mjs.
import { parseExtractedCartPayload } from './importer.mjs?v=20261230a1';
import { onlyExpectedAdditions } from './cart-change.mjs?v=20261230a1';
import { buildCanonicalCartSnapshot, stableStringify } from './confirmed-plan.mjs?v=20261230a1';
import { captureAge, resultKey, resultPage } from './page-captures.mjs?v=20261230a1';
import { isFreshResult, otherResults } from './wizard-results.mjs?v=20261230a1';
import { cartTotalNow, observedShippingOf } from './seller-cost.mjs?v=20261230a1';
import { absentBox, listBox, listChoices, listNeeds, listNotes, listSource, listsStepModel, withAnswers } from './panel-step-lists.mjs?v=20261230a1';
import { conditionCode } from './panel-icons.mjs?v=20261230a1';
import { box, boxFold, boxRow, needBox, sign } from './panel-box.mjs?v=20261230a1';
import { cardRow } from './panel-card-row.mjs?v=20261230a1';
import { button, cardmarketUrl, count, el, icon, keyNumber, mountView, pageLink, panelMoney, sellerRow } from './panel-view.mjs?v=20261230a1';
import { announceSummary } from './panel-a11y.mjs';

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
    items: (seller.items || []).map(item => ({ name: item.cardName, quantity: Number(item.quantity) || 1, condition: conditionCode(item), price: panelMoney(item.price), picture: { productId: String(item.productId || ''), set: item.setName || '' } }))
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
      mode: 'empty', notice, storageError, editable,
      options: [
        { id: 'wizard', glyph: 'wand', color: 'blue', title: 'On a wants list', text: 'Usual start: run Cardmarket’s Shopping Wizard on your list. It picks sellers, KAIKATA improves on that.', button: 'Wizard', open: type === 'wizard', href: link('Wants/ShoppingWizard') },
        { id: 'cart', glyph: 'cart', color: 'teal', title: 'Already in your cart', text: 'KAIKATA looks for a cheaper way to buy the same cards.', button: 'Cart', open: type === 'cart', href: link('ShoppingCart') }
      ],
      primary: readable
        ? { ...readable, label: busy ? 'Reading…' : readable.label, disabled: busy, note: 'Only reads the page. Buys nothing.' }
        : { label: 'Read my cards', action: '', disabled: true, note: 'First open one of the two pages' }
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
  const reread = editable && readable ? { action: readable.action, label: busy ? 'Reading…' : newResult ? 'Read this result too' : 'Read again', disabled: busy, more: newResult } : null;
  const lists = listsStepModel({ parsed, offerGroups, demandGroups, desired, preferences, captures, accepted, editable, activePage, cartUrl, now });
  const wanted = [...(lists.rows || []), ...(lists.kept || []), ...(lists.absent || []).filter(row => row.waiting)];
  const none = wanted.length > 0 && wanted.every(row => Number(row.qty) === 0);
  const primary = none ? { ...lists.primary, disabled: true, note: 'Every card is set to 0' } : lists.primary;
  const total = sellers.every(seller => known(seller.total)) ? panelMoney(cartTotalNow(sellers)) : 'Unknown';
  return {
    // A failed save is also one of the list's errors: said once.
    mode: 'read', notice, storageError: lists.errors.some(error => error.text === storageError) ? '' : storageError, editable, wizard, lists, reread,
    total, label: wizard ? 'your Wizard result' : 'your cart now',
    shipments: sellers.length,
    results: {
      text: wizard ? count(others + 1, 'Wizard result') : 'Cart', count: others + 1, age,
      // One result is one strategy; what a second one finds joins the plan.
      more: wizard && editable ? { here: newResult, open: link('Wants/ShoppingWizard'), earlier: link('Wants/ShoppingWizard/Results') } : null,
      dropped: dropped ? `${count(dropped, 'result is', 'results are')} over 24 hours old and no longer used.` : ''
    },
    notes: parsed.warnings || [],
    sellers: sellers.map(sellerView),
    primary: { ...primary, disabled: primary.disabled || busy }
  };
}

const STEPS = [['Cart', 'KAIKATA reads which cards you want to buy.'], ['Plan', 'It looks for cheaper copies and fewer shipments. You choose what you like.'],
  ['Apply', 'It puts the cards in your Cardmarket cart, only if you say yes. You pay on Cardmarket yourself.']];
function emptyScreen(model) {
  return [el('div', 'x-hero', el('h2', '', 'Buy your Magic cards for less'), el('p', '', 'KAIKATA compares sellers on Cardmarket and finds the cheapest way to buy your cards, shipping included.')),
    box(el('ol', 'x-how', ...STEPS.map(([name, text], index) => el('li', '', el('span', 'x-no', String(index + 1)), el('b', '', name), el('span', 'x-small', text))))),
    box(el('div', 'x-top', el('div', 'x-hd', el('h2', '', 'Where are your cards now?')), el('p', 'x-say', 'Open one of these pages. KAIKATA then reads it.')),
      ...model.options.map(option => {
        const node = el('div', `x-opt${option.open ? ' on' : ''}`, sign(option.glyph, option.color), el('span', 'x-words', el('b', '', option.title), el('span', 'x-small', option.text)),
          option.open ? el('span', 'x-good x-open', icon('check'), 'Open') : pageLink('btn btn-sm btn-outline', `${option.button} ↗`, option.href));
        node.dataset.source = option.id;
        return node;
      }))];
}

function sellerNode(seller) {
  return sellerRow({ key: seller.key, name: seller.name, country: seller.country, shipping: seller.shipping, total: seller.total,
    body: seller.items.map((item, index) => cardRow({ ...item, key: `${seller.key}-${index}`, price: `${item.quantity > 1 ? `${item.quantity} × ` : ''}${item.price}` })) });
}

// The closed lines at the end: who sells, a second Wizard result, and what was read.
function moreLines(model, run) {
  const { results, lists, wizard } = model, { more } = results;
  const list = lists.mode !== 'unread' && listSource(lists, run), ages = [wizard ? 'Wizard result' : 'Cart', lists.mode === 'read' && 'wants list'].filter(Boolean).join(' and ');
  return box(
    boxFold('cart-sellers', { glyph: 'store', color: 'teal', title: wizard ? 'Who the Wizard buys from' : 'Who your cart buys from', sub: `${count(model.sellers.length, 'seller')}, with prices and shipping`, flush: true }, model.sellers.map(sellerNode)),
    more && boxFold('cart-second', { glyph: 'wand', color: 'violet', open: more.here, title: results.count > 1 ? `${results.count} Wizard results combined` : 'Combine two Wizard results', sub: results.count > 1 ? 'KAIKATA takes the best offers of all of them' : 'Optional. Can make your plan cheaper' }, [
      el('p', 'x-lead', 'The Wizard has two strategies, and each can find sellers the other one missed. Run it once more with the other strategy and read that result here. KAIKATA keeps the best of both.'),
      el('div', 'x-acts', more.here ? button('btn btn-sm btn-outline', model.reread.label, () => run(model.reread.action), 'cart-second-read') : pageLink('btn btn-sm btn-outline', 'Open the Wizard ↗', more.open), pageLink('btn btn-sm btn-outline', 'Earlier runs ↗', more.earlier))]),
    list && boxFold('cart-source', { glyph: 'check', color: 'slate', title: 'Everything is read', sub: `${ages}${results.age ? `, ${results.age.replace(/^Read /, '')}` : ''}` }, [
      boxRow({ glyph: wizard ? 'wand' : 'cart', title: results.text, text: [count(model.sellers.length, 'seller'), results.age.replace(/^Read/, 'read')].filter(Boolean).join(', ') }, results.dropped && el('span', 'x-small', results.dropped)),
      boxRow({ glyph: 'list', ...list })]));
}

export function drawCartStep(root, model, run) {
  announceSummary(root, model.mode === 'read' ? `${model.results.text} read: ${model.total}, ${count(model.shipments, 'shipment')}` : '');
  mountView(root, model, () => {
    const trouble = [
      model.storageError && { key: 'storage', title: 'Not saved', text: model.storageError, actions: model.editable ? [{ action: 'retry', label: 'Try again' }] : [] },
      model.notice && { key: 'notice', title: 'This page could not be read', text: model.notice.text }].filter(Boolean);
    if (model.mode === 'empty') return [needBox(trouble, run), ...emptyScreen(model)];
    const { lists } = model;
    const notes = model.notes.length > 0 && { key: 'notes', title: `${count(model.notes.length, 'detail')} to check`, text: model.notes.join(' ') };
    const again = model.reread && !model.reread.more && Object.assign(button('link-btn', model.reread.label, () => run(model.reread.action), 'cart-reread'), { disabled: model.reread.disabled });
    return [
      keyNumber({ value: model.total, label: [model.label, again].filter(Boolean), side: model.shipments, sideLabel: model.shipments === 1 ? 'shipment' : 'shipments' }),
      needBox([...trouble, ...withAnswers(listNeeds(lists), lists, run), notes].filter(Boolean), run),
      ...listNotes(lists),
      lists.mode === 'unread' && listChoices(lists, run), listBox(lists, run), absentBox(lists, run), moreLines(model, run)];
  });
}
