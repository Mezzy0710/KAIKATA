// Controller of the step views: feeds their models from the app's state and sends each
// action to the existing control. The flow itself stays in panel-flow.mjs.
import { state, elements } from './app-context.mjs?v=20261225s';
import { cartStepModel, drawCartStep } from './panel-step-cart.mjs?v=20261225s';
import { drawPlanStep, planStepModel } from './panel-step-plan.mjs?v=20261225s';
import { addStepModel, drawAddStep, groupAdds } from './panel-step-add.mjs?v=20261225s';
import { checkStepModel, drawCheckStep } from './panel-step-check.mjs?v=20261225s';
import { sendCurrentConfirmedPlanToExtension } from './plan-confirm.mjs?v=20261225s';
import { normalizeSellerName } from './candidates.mjs?v=20261225s';
import { currentPlanChoices, currentRunPlan, finishPlan, planChoicesInput, stockCountries, stockOutcomes } from './candidates-flow.mjs?v=20261225s';
import { createChoiceRunner } from './plan-choice-engine.mjs?v=20261225s';
import { createPlanChoicesPanel } from './panel-plan-choices.mjs?v=20261225s';
import { svgIcon } from './panel-icons.mjs?v=20261225s';
import { button, el } from './panel-view.mjs?v=20261225s';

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

// controls: what only the flow can do (open the cart, edit a step, clear the plan …).
export function createStepViews({ context, dispatchFlow, redraw, toast, stock, controls }) {
  let busy = false, confirming = false, planError = { result: null, text: '' };
  let addSeller = '', addPlan = '', addPage = '';
  let planOpen = false, pointerDown = false, waitingRedraw = false;
  // Figures arrive while the user works: a button is never replaced between press and release.
  const quietRedraw = () => { if (pointerDown) waitingRedraw = true; else redraw(); };
  const released = () => setTimeout(() => { pointerDown = false; if (waitingRedraw) { waitingRedraw = false; redraw(); } }, 0);
  const choices = createPlanChoicesPanel({
    read: () => ({
      choices: state.optimizationResult && !state.optimizationStale ? currentPlanChoices() : null, base: currentRunPlan(), result: state.optimizationResult,
      fixed: confirming || context().planCurrent, ready: context().stockLoaded, open: planOpen
    }),
    adopt: result => { state.optimizationResult = finishPlan(result); return state.optimizationResult; },
    release: () => controls.release(), createRunner: createChoiceRunner, input: planChoicesInput, changed: quietRedraw, toast
  });
  const views = { choices, captures: null, notice: null, primary: null, run, draw, mount, whileReading, openReadCart, openList };
  let listWanted = false;
  // "Adjust quantities or printings": the next Cart screen shows the list open.
  function openList() { listWanted = true; redraw(); }

  const actions = {
    'read-cart': () => elements.panelReadCartButton?.click(),
    'read-wizard': async () => {
      const read = await whileReading(async () => ({ ok: await views.captures?.readWizard() }));
      if (!read) return;
      if (read.ok) return openReadCart();
      views.notice = { tone: 'danger', text: views.captures?.view.error || read.error || 'Could not read the Wizard result.' };
      redraw();
    },
    'accept-lists': () => { views.notice = null; controls.makePlan(); },
    'read-list': () => views.captures?.readList(),
    'use-stored': ({ id }) => views.captures?.useStored(id),
    'change-list': () => views.captures?.choose(true),
    'keep-list': () => views.captures?.choose(false),
    'select-list': ({ id }) => views.captures?.selectList(id),
    'skip-list': () => {
      const fewer = context().offerGroups.some(group => (state.desiredQuantityByCard[group.cardName] ?? 1) < group.requiredQuantity);
      actions['accept-lists']();
      if (fewer) toast('The plan buys fewer copies of some cards than your cart holds. Go back to Cart to change that.');
    },
    accept: ({ key }) => views.captures?.accept(key),
    retry: () => views.captures?.retry(),
    quantity: ({ cardName, value }) => changeReview(cardName, '[data-card-qty]', value),
    confirm: async () => {
      if (confirming) return;
      const result = state.optimizationResult;
      confirming = true; planError = { result, text: '' }; redraw();
      let sent;
      try { sent = await sendCurrentConfirmedPlanToExtension(); }
      catch (error) { sent = { ok: false, error: error.message }; }
      confirming = false;
      if (sent.ok) return dispatchFlow({ type: 'close-reopened' });
      planError = { result, text: `The plan could not be confirmed. ${sent.error || 'Try again.'}` };
      redraw();
    },
    adjust: () => controls.edit('cart', { listOpen: true }),
    optimize: () => controls.preparePlan(true),
    swap: ({ id }) => choices.swap(id),
    'undo-swap': ({ demand }) => choices.undo(demand),
    'undo-swaps': () => choices.undoAll(),
    'choose-shipments': ({ parcels }) => choices.choose(parcels),
    'open-cart': () => controls.openCart(),
    'next-seller': () => { addSeller = views.primary?.next || addSeller; redraw(); },
    'walk-done': () => controls.walkDone(),
    'check-cart': () => controls.checkCart(),
    'new-plan': () => controls.planOpenCart(),
    'plan-done': () => controls.planDone(),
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
    document.addEventListener('pointerdown', () => { pointerDown = true; }, true);
    for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, released, true);
    for (const [step, id] of [['cart', 'panelCartView'], ['plan', 'panelPlanView'], ['walk', 'panelAddView'], ['verify', 'panelCheckView']]) {
      const node = el('div', 'p-stack');
      node.id = id;
      if (step === 'plan') {
        body(step)?.prepend(node);
        // An opened seller gets its figures first.
        node.addEventListener('toggle', () => choices.setOpened([...node.querySelectorAll('.s-row[open] .s-name')].map(name => name.title)), true);
      } else body(step)?.append(node);
    }
  }

  // The seller on the Add card: the user's choice, or the planned seller whose page they open.
  function addModel(common, confirmedPlan) {
    if (addPlan !== confirmedPlan?.sessionId) { addPlan = confirmedPlan?.sessionId; addSeller = ''; addPage = ''; }
    const addRows = confirmedPlan?.addRows || [], { url = '', seller = '' } = common.activePage;
    if (url !== addPage) {
      addPage = url;
      const key = normalizeSellerName(seller);
      if (key && groupAdds(addRows).some(group => group.key === key)) addSeller = key;
    }
    const model = addStepModel({ ...common, addRows, seller: addSeller });
    addSeller = model.key || '';
    return { ...model, primary: { ...model.primary, next: model.next } };
  }

  function draw(open, reviewing) {
    const { activePage, cartReadAt, offerGroups, accepted, confirmedPlan, planCurrent, storedPlan, progress, planBusy, planBlocked, finished } = context();
    const common = { parsed: state.parsed, activePage, cartUrl: state.cardmarketCartUrl, editable: !reviewing };
    let model = null;
    planOpen = open === 'plan';
    if (open === 'cart') {
      model = cartStepModel({ ...common, readAt: cartReadAt, wizardResults: state.wizardResults, busy, notice: views.notice, storageError: views.captures?.view.saveError,
        accepted, offerGroups, captures: views.captures?.view, demandGroups: state.activeDemandGroups, desired: state.desiredQuantityByCard, preferences: state.variantPreferences });
      drawCartStep(q('#panelCartView'), model, run);
      const list = q('#panelCartView [data-key="cart-list"]');
      if (listWanted && list) { list.open = true; listWanted = false; }
    } else if (open === 'plan') {
      const check = stock.model(!reviewing && !planCurrent), waiting = planBusy || check.running || check.ending;
      choices.sync();
      // While something is being worked out, the plan from before stays on screen.
      const result = state.optimizationStale && !waiting ? null : state.optimizationResult;
      model = planStepModel({ ...common, result, outcomes: stockOutcomes(), check, countries: stockCountries(), choices: choices.view(), confirmed: planCurrent && check.phase !== 'before', busy: planBusy, confirming, blocked: planBlocked,
        error: planError.result === state.optimizationResult ? planError.text : '' });
      drawPlanStep(q('#panelPlanView'), model, run);
      // The form that fixes a missing country or shipping price is the app's own.
      q('#recommendationSection').hidden = reviewing || !model.unresolved || model.primary.action === '';
    } else if (open === 'walk') {
      model = addModel(common, confirmedPlan);
      drawAddStep(q('#panelAddView'), model);
    } else if (open === 'verify') {
      const result = state.optimizationResult;
      model = checkStepModel({ ...common, plan: storedPlan, progress, usedSellers: result?.usedSellers.length, busy, notice: views.notice, finished,
        estimated: result ? planStepModel({ parsed: state.parsed, result }).badge?.text === 'Estimate' : false });
      drawCheckStep(q('#panelCheckView'), model, run);
    }
    views.primary = model && !reviewing ? model.primary : null;
    const outline = views.primary?.outline === true;
    q('#panelPrimary').classList.toggle('btn-primary', !outline); q('#panelPrimary').classList.toggle('btn-outline', outline);
    if (views.primary) { q('#panelPrimary').replaceChildren(...(views.primary.glyph ? [svgIcon(views.primary.glyph)] : []), views.primary.label); q('#panelPrimary').disabled = views.primary.disabled; }
    drawNote(views.primary?.note || '', views.primary?.noteAbove === true);
    drawSkip(views.primary?.skip || null);
    drawMini(open === 'plan' ? model : null);
  }

  // The second, quiet choice of the footer ("Skip, take it as it is").
  function drawSkip(skip) {
    let node = q('#panelSkip');
    if (!node) {
      node = button('link-btn p-skip', '', () => run(node.dataset.action));
      node.id = 'panelSkip';
      q('#panelActions').append(node);
    }
    node.hidden = !skip;
    if (skip) { node.textContent = skip.label; node.dataset.action = skip.action; node.disabled = skip.disabled; }
  }

  // Total, saving and shipments stay in sight once the key number has scrolled away. The bar repeats
  // what the screen says, so screen readers skip it.
  let mini = null;
  function drawMini(model) {
    if (!mini) {
      mini = el('div', 'p-mini');
      mini.setAttribute('aria-hidden', 'true');
      q('.panel-top').append(mini);
      window.addEventListener('scroll', placeMini, { passive: true });
    }
    mini.dataset.used = String(Boolean(model));
    if (model) mini.replaceChildren(el('span', '', model.total), ...(model.saving.text ? [el('span', { good: 'p-save', warn: 'p-doubt' }[model.saving.tone] || 'p-hint', model.saving.text.replace(/, if .*/, ', not certain'))] : []),
      el('span', 'p-mini-end', svgIcon('package'), `${model.shipments} ${model.shipments === 1 ? 'shipment' : 'shipments'}`));
    placeMini();
  }
  function placeMini() {
    const key = q('#panelPlanView .p-key');
    mini.classList.toggle('on', mini.dataset.used === 'true' && Boolean(key?.getClientRects().length) && key.getBoundingClientRect().bottom < q('.panel-top').getBoundingClientRect().bottom);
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
