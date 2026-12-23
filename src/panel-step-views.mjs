// Controller of the Cart, Lists and Stock views: feeds their models from the app's state and sends each
// action to the existing control. The flow itself stays in panel-flow.mjs.
import { state, elements } from './app-context.mjs?v=20261218a';
import { cartStepModel, drawCartStep } from './panel-step-cart.mjs?v=20261223c';
import { drawListsStep, listsStepModel } from './panel-step-lists.mjs?v=20261223b';
import { drawStockStep } from './panel-step-stock.mjs?v=20261223c';
import { el } from './panel-view.mjs?v=20261222a';

const q = selector => document.querySelector(selector);

// Changes a quantity or preference through the app's own (hidden) review controls.
function changeReview(cardName, selector, value) {
  // Expanding a card redraws the review, so the row is looked up again.
  const row = () => [...elements.desiredCardsReview.querySelectorAll('.card-accordion')].find(node => node.dataset.cardName === cardName);
  if (row() && !row().querySelector(selector)) row().querySelector('[data-action="toggle-card"]')?.click();
  const input = row()?.querySelector(selector);
  if (!input) return;
  input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

export function createStepViews({ context, dispatchFlow, redraw, toast, stock }) {
  let busy = false;
  const views = { captures: null, notice: null, primary: null, run, draw, mount, whileReading, openReadCart };

  const actions = {
    'read-cart': () => elements.panelReadCartButton?.click(),
    'read-wizard': async () => {
      const read = await whileReading(async () => ({ ok: await views.captures?.readWizard() }));
      if (!read) return;
      if (read.ok) return openReadCart();
      views.notice = { tone: 'danger', text: views.captures?.view.error || read.error || 'Could not read the Wizard result.' };
      redraw();
    },
    'use-cart': () => { views.notice = null; dispatchFlow({ type: 'close-reopened' }); },
    'accept-lists': () => q('[data-step-primary="lists"]')?.click(),
    'read-list': () => views.captures?.readList(),
    'use-stored': ({ id }) => views.captures?.useStored(id),
    'select-list': ({ id }) => views.captures?.selectList(id),
    'skip-list': () => {
      const fewer = context().offerGroups.some(group => (state.desiredQuantityByCard[group.cardName] ?? 1) < group.requiredQuantity);
      actions['accept-lists']();
      if (fewer) toast('The plan buys fewer copies of some cards than your cart holds. Go back to Lists to change that.');
    },
    accept: ({ key }) => views.captures?.accept(key),
    retry: () => views.captures?.retry(),
    quantity: ({ cardName, value }) => changeReview(cardName, '[data-card-qty]', value),
    preference: ({ cardName, variantKey, value }) => changeReview(cardName, `[data-variant-pref][data-variant-key="${CSS.escape(variantKey)}"]`, value)
  };
  function run(action, detail = {}) { return actions[action] ? actions[action](detail) : stock.run(action); }

  // One read at a time. Resolves to null when one is already running.
  async function whileReading(read) {
    if (busy) return null;
    busy = true; views.notice = null; redraw();
    try { return await read(); }
    catch (error) { return { ok: false, error: `Could not read the page: ${error.message}` }; }
    finally { busy = false; }
  }

  // A cart that was just read stays open for a check before the flow goes on.
  function openReadCart() {
    const found = Boolean(state.parsed?.sellers?.length);
    if (!found) views.notice = { tone: 'danger', text: 'No cards were found on this page. Open your filled cart or a Wizard result and read it again.' };
    dispatchFlow(found ? { type: 'reopen', step: 'cart', editable: true } : { type: 'close-reopened' });
  }

  function mount(body) {
    for (const [step, id] of [['cart', 'panelCartView'], ['lists', 'panelListsView'], ['sync', 'panelStockView']]) {
      const node = el('div', 'p-stack');
      node.id = id;
      body(step)?.append(node);
    }
  }

  function draw(open, reviewing) {
    const { activePage, offerGroups, accepted } = context();
    const common = { parsed: state.parsed, activePage, cartUrl: state.cardmarketCartUrl, editable: !reviewing };
    let model = null;
    if (open === 'cart') {
      model = cartStepModel({ ...common, busy, notice: views.notice, storageError: views.captures?.view.saveError });
      drawCartStep(q('#panelCartView'), model, run);
    } else if (open === 'lists') {
      model = listsStepModel({ ...common, accepted, offerGroups, captures: views.captures?.view, demandGroups: state.activeDemandGroups,
        desired: state.desiredQuantityByCard, preferences: state.variantPreferences });
      drawListsStep(q('#panelListsView'), model, run);
    } else if (open === 'sync') {
      model = stock.model(!reviewing);
      drawStockStep(q('#panelStockView'), model, run);
    }
    views.primary = model && !reviewing ? model.primary : null;
    if (views.primary) { q('#panelPrimary').textContent = views.primary.label; q('#panelPrimary').disabled = views.primary.disabled; }
    drawNote(views.primary?.note || '', views.primary?.noteAbove === true);
    // The capture review's controls are the views above in these steps.
    if (model && q('#panelCaptures')) q('#panelCaptures').hidden = true;
  }

  function drawNote(text, above) {
    let note = q('#panelPrimaryNote');
    if (!note) {
      note = el('p', 'p-note'); note.id = 'panelPrimaryNote';
      q('#panelActions').append(note);
      q('#panelPrimary').setAttribute('aria-describedby', note.id);
    }
    note.textContent = text; note.hidden = !text; note.dataset.above = String(above);
  }
  return views;
}
