// Controller of the step views: feeds their models from the app's state and sends each
// action to the existing control. The flow itself stays in panel-flow.mjs.
import { buildOfferGroups } from './offer-groups.mjs?v=20261230a1';
import { englishUrl } from './page-type.mjs?v=20261230a1';
import { state } from './app-context.mjs?v=20261230a1';
import { cartStepModel, drawCartStep } from './panel-step-cart.mjs?v=20261230a1';
import { createBuyCheck } from './panel-plan-buy.mjs?v=20261230a1';
import { createCardStep } from './panel-step-cards.mjs?v=20261230a1';
import { createPlanSearch } from './panel-plan-search.mjs?v=20261230a1';
import { isOpened, restoreOpened, setOpened } from './panel-box.mjs?v=20261230a1';
import { MORE_CARDS } from './panel-step-lists.mjs?v=20261230a1';
import { drawPlanStep, planStepModel } from './panel-step-plan.mjs?v=20261230a1';
import { applyStepModel, drawApplyStep, wizardAddress } from './panel-step-apply.mjs?v=20261230a1';
import { createOfferSearch } from './offer-search.mjs?v=20261230a1';
import { sendCurrentConfirmedPlanToExtension } from './plan-confirm.mjs?v=20261230a1';
import { normalizeSellerName } from './candidates.mjs?v=20261230a1';
import { currentPlanChoices, currentRunPlan, finishPlan, planCaptures, planChoicesInput, stockCountries, stockOutcomes } from './candidates-flow.mjs?v=20261230a1';
import { missingCards } from './missing-cards.mjs?v=20261230a1';
import { createCartPress, pressRows } from './cart-press.mjs?v=20261230a1';
import { confirmPress, pressQuestion } from './panel-press-confirm.mjs?v=20261230a1';
import { createChoiceRunner } from './plan-choice-engine.mjs?v=20261230a1';
import { createExactRunner } from './exact-runner.mjs?v=20261230a1';
import { createPlanChoicesPanel } from './panel-plan-choices.mjs?v=20261230a1';
import { svgIcon } from './panel-icons.mjs?v=20261230a1';
import { button, count, el, panelMoney } from './panel-view.mjs?v=20261230a1';
import { announce, isShown, setDisabled } from './panel-a11y.mjs';

const q = selector => document.querySelector(selector);

// Changes a quantity or preference through the app's own (hidden) review controls.
// controls: what only the flow can do (open the cart, edit a step, clear the plan …).
export function createStepViews({ context, dispatchFlow, redraw, toast, stock, host, controls }) {
  let busy = false, confirming = false, planError = { result: null, text: '' };
  const offers = createOfferSearch({ host, redraw });
  const press = createCartPress({
    host, redraw, read: () => ({ plan: context().storedPlan, progress: context().progress }), cartUrl: () => controls.cartUrl(), tookCheck: progress => controls.tookCheck(progress),
    show: async index => ({ error: await find(index), state: offers.current?.state, tabId: offers.current?.tabId })
  });
  let shownSummary = null;
  let planOpen = false, pointerDown = false, waitingRedraw = false;
  // Copies the newest page does not show, which the user looked up: they count as there until the seller is read again.
  const lookedAt = new Set(), copyId = one => [one.sellerName, one.articleId, one.readAt].join('|');
  const lookedUp = result => result && { ...result, unshownCopies: (result.unshownCopies || []).map(one => ({ ...one, id: copyId(one) })).filter(one => !lookedAt.has(one.id)) };
  // Figures arrive while the user works: a button is never replaced between press and release.
  const quietRedraw = () => { if (pointerDown) waitingRedraw = true; else redraw(); };
  const released = () => setTimeout(() => { pointerDown = false; if (waitingRedraw) { waitingRedraw = false; redraw(); } }, 0);
  const choices = createPlanChoicesPanel({
    read: () => ({
      choices: state.optimizationResult && !state.optimizationStale ? currentPlanChoices() : null, base: currentRunPlan(), result: state.optimizationResult,
      fixed: confirming || context().planCurrent, ready: context().stockLoaded, open: planOpen
    }),
    adopt: result => { state.optimizationResult = finishPlan(result); return state.optimizationResult; },
    release: () => controls.release(), createRunner: createChoiceRunner, input: planChoicesInput, changed: quietRedraw, toast, exact: createExactRunner()
  });
  const buy = createBuyCheck({ host, redraw: quietRedraw, guide: () => context().guide });
  let buyShown = null, beforeAdding = null; // the choices when the list's missing cards were added
  const cards = createCardStep({ host, redraw, stock, read: () => {
    const { activePage, guide, planCurrent, planBusy, stockLoaded } = context(), stale = !state.optimizationResult || state.optimizationStale;
    return { activePage, guide, phase: stockLoaded ? stock.model().phase : 'before', result: stale ? null : state.optimizationResult, busy: planBusy || stale, fixed: planCurrent || confirming };
  } });
  const search = createPlanSearch({
    stock, cards, redraw, read: () => ({ parsed: state.parsed, result: state.optimizationStale ? null : state.optimizationResult }), settled: () => controls.settlePlan(), finished: searchEnded
  });
  const views = { choices, cards, planSearch: search, stillThere: () => [...lookedAt], captures: null, notice: null, primary: null, run, draw, mount, search: offers, press, whileReading, openReadCart, openList, restoreScreens };
  let listWanted = false;
  // "Change quantities or printings": the next Cart screen shows every card.
  function openList() { listWanted = true; redraw(); }

  const actions = {
    'read-cart': () => controls.readCart(),
    'read-wizard': async () => {
      const read = await whileReading(async () => ({ ok: await views.captures?.readWizard() }));
      if (!read) return;
      if (read.ok) return openReadCart();
      if (englishUrl(context().activePage.url)) return redraw(); // the banner above the steps says it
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
    condition: ({ key, code }) => views.captures?.chooseCondition(key, code),
    'add-missing': () => {
      beforeAdding = { parsed: state.parsed, choices: choices.saved() };
      views.captures?.addMissing();
      toast('Added to your plan');
    },
    // Back to the plan from before, with the choices it had.
    'undo-missing': () => {
      views.captures?.undoMissing();
      if (beforeAdding?.parsed === state.parsed) { choices.restore(beforeAdding.choices); redraw(); }
      beforeAdding = null;
      toast('Taken out of your plan again');
    },
    'drop-missing': ({ group }) => views.captures?.dropMissing([state.optimizationResult?.insufficientGroups?.[group]].filter(Boolean)),
    'still-there': ({ id }) => { lookedAt.add(id); redraw(); },
    search: () => search.start(),
    'stop-search': () => search.stop(),
    retry: () => views.captures?.retry(),
    quantity: ({ cardName, value }) => changeWanted(() => { state.desiredQuantityByCard[cardName] = Math.max(0, Number.parseInt(value, 10) || 0); }),
    confirm: async () => {
      if (confirming) return;
      const result = state.optimizationResult;
      confirming = true; planError = { result, text: '' }; redraw();
      let sent;
      try { sent = await sendCurrentConfirmedPlanToExtension(); }
      catch (error) { sent = { ok: false, error: error.message }; }
      confirming = false;
      if (sent.ok) return controls.planConfirmed(sent.base);
      planError = { result, text: `The plan could not be confirmed. ${sent.error || 'Try again.'}` };
      redraw();
    },
    adjust: () => controls.edit('cart', { listOpen: true }),
    optimize: () => controls.preparePlan(true),
    'check-buy': () => buy.load(buyShown),
    'open-version': version => controls.openVersion(version),
    swap: ({ id }) => choices.swap(id),
    'undo-swap': ({ demand }) => choices.undo(demand),
    'undo-swaps': () => choices.undoAll(),
    'choose-shipments': ({ parcels }) => choices.choose(parcels),
    'open-cart': () => open(controls.cartUrl()),
    'open-wizard': () => open(wizardAddress(context().storedPlan, context().activePage.url, state.cardmarketCartUrl)),
    'press-ask': ({ kind }) => askPress(kind),
    'press-stop': () => press.stop(),
    show: ({ index }) => show(index),
    'show-again': () => show(offers.current?.index),
    'plan-without': () => controls.planWithout(offers.current.index, offers.current.state === 'sold' ? 'sold' : 'changed'),
    // The cart page, not the checkout: that step is the user's.
    // The card stays out of the plan, what is in the cart stays there.
    'buy-without': ({ index }) => controls.buyWithout(index),
    'keep-shipping': ({ id }) => { lookedAt.add(id); toast('Shipping stays as it is in your cart'); redraw(); },
    'by-self': ({ self }) => { setOpened('apply-self', self); redraw(); },
    'plan-real': () => controls.planWithRealCosts(),
    'check-out': () => { controls.planDone(); return open(controls.cartUrl()); },
    'check-cart': () => controls.checkCart(),
    'new-plan': () => controls.planOpenCart(),
    preference: ({ cardName, variantKey, value }) => changeWanted(() => {
      const rules = state.variantPreferences[cardName] ||= {};
      if (value === 'any') delete rules[variantKey];
      else rules[variantKey] = value;
    })
  };
  // A copy count or a printing rule changed in the Cart step: the plan is made again.
  function changeWanted(change) {
    change();
    state.optimizationStale = true;
    state.optimizationResult = null;
    // A Wizard result says itself how many copies are wanted.
    if (state.parsed.source === 'wizard-capture' && !state.activeDemandGroups) {
      state.desiredQuantityByCard = Object.fromEntries(buildOfferGroups(state.parsed.sellers).map(group => [group.cardName, group.requiredQuantity]));
    }
    redraw();
  }
  function run(action, detail = {}) { return actions[action] ? actions[action](detail) : stock.run(action); }

  // Every search ends with a sentence: what came of it, or that it was stopped. A problem says so on the screen.
  function searchEnded(how, { before }) {
    const result = lookedUp(state.optimizationResult), now = result?.selectedTotal, was = before?.selectedTotal ?? result?.comparisonTotal;
    if (how === 'trouble' || !Number.isFinite(now)) return;
    const less = Number.isFinite(was) ? was - now : 0, shipments = (before?.usedSellers.length ?? result.comparisonShipments ?? 0) - result.usedSellers.length;
    const found = result.partialPlan ? 'Not every card was found' : less < 0.005 ? 'Nothing cheaper was found' : `Found a cheaper way: ${panelMoney(less)} less${shipments > 0 ? ` and ${count(shipments, 'shipment')} fewer` : ''}${result.unshownCopies.length ? ', if every copy is still there' : ''}`;
    toast(how === 'stopped' ? `You stopped. ${found}${less < 0.005 ? ' so far' : ''}` : how === 'limit' ? `${found}. One search reads at most 100 pages` : found);
  }

  // Opens a page in KAIKATA's one Cardmarket tab.
  async function open(address) {
    views.notice = null;
    const page = await host.openPage(address);
    if (!page.ok) { views.notice = { tone: 'danger', text: page.error }; redraw(); }
  }
  async function show(index) {
    if (press.current) return;
    views.notice = null;
    const error = await find(index);
    if (error) { views.notice = { tone: 'danger', text: error }; redraw(); }
  }
  async function find(index) {
    const { storedPlan, progress, activePage } = context(), row = storedPlan?.rows[index], seen = progress?.rows[index];
    if (!row || !seen) return 'This card is not in your plan any more.';
    return offers.show({ ...row, index }, {
      sessionId: storedPlan.optimizationSessionId, inCart: seen.cart, left: Math.max(0, seen.keep - seen.cart),
      copies: [...progress.rows, ...progress.unknown].reduce((sum, one) => sum + one.cart, 0), known: [activePage.url, state.cardmarketCartUrl]
    });
  }

  // Adds or removes cards in the real cart. First it says what will happen; only "yes" starts it.
  let asking = false;
  async function askPress(kind) {
    const { storedPlan: plan, progress } = context(), rows = pressRows(plan, progress, kind);
    if (asking || press.current || !rows.length) return;
    const cards = rows.map(index => ({ name: plan.rows[index].cardName, seller: progress.rows[index].sellerName, quantity: progress.rows[index][kind === 'remove' ? 'remove' : 'missing'] }));
    asking = true;
    const yes = await confirmPress(pressQuestion({ kind, cards, total: shownSummary?.total, estimate: shownSummary?.badge?.text === 'Estimate' }), q('#panelActions'));
    asking = false;
    if (!yes) return;
    views.notice = null; offers.clear();
    const { ended, error } = await press.start({ kind, sessionId: plan.optimizationSessionId, rows });
    // It stays when the Cardmarket tab moves on: the user may read it minutes later.
    if (ended === 'failed') views.notice = { tone: 'danger', text: error, stays: true };
    if (ended === 'stopped') toast('Stopped. What is in your cart stays there.');
    if (ended === 'done') toast(kind === 'remove' ? 'The cards are out of your cart' : 'All cards of the plan are in your cart');
    redraw();
  }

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

  function restoreScreens({ openLines, stillThere }, onChange) {
    restoreOpened(openLines, onChange);
    for (const id of Array.isArray(stillThere) ? stillThere : []) lookedAt.add(String(id));
  }

  function mount(body) {
    document.addEventListener('pointerdown', () => { pointerDown = true; }, true);
    for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, released, true);
    for (const [step, id] of [['cart', 'panelCartView'], ['plan', 'panelPlanView'], ['apply', 'panelApplyView']]) {
      const node = el('div', 'p-stack');
      node.id = id;
      if (step === 'plan') {
        body(step)?.prepend(node);
        // An opened seller gets its figures first.
        node.addEventListener('toggle', () => choices.setOpened([...node.querySelectorAll('.s-row[open] .s-name')].map(name => name.title)), true);
      } else body(step)?.append(node);
    }
  }

  const endOf = ({ total, saving, badge, shipments, shipmentsLabel }) => ({ total, saving, badge, shipments, shipmentsLabel });
  // Seller index of the plan → country, for the flags.
  function planCountries(plan) {
    const known = stockCountries();
    return new Map((plan?.sellers || []).map(seller => {
      const key = normalizeSellerName(seller.sellerDisplayName);
      return [seller.sellerIndex, state.parsed?.sellers?.find(one => normalizeSellerName(one.sellerName) === key)?.sellerCountry || known.get(key) || ''];
    }));
  }

  function draw(open, reviewing) {
    const { activePage, cartReadAt, offerGroups, accepted, planCurrent, storedPlan, progress, planBusy, planBlocked, finished, checked, declared, parcels, parcelsRead } = context();
    const common = { parsed: state.parsed, activePage, cartUrl: state.cardmarketCartUrl, editable: !reviewing };
    let model = null;
    planOpen = open === 'plan';
    if (open === 'cart') {
      model = cartStepModel({ ...common, readAt: cartReadAt, wizardResults: state.wizardResults, busy, notice: views.notice, storageError: views.captures?.view.saveError,
        accepted, offerGroups, captures: views.captures?.view, demandGroups: state.activeDemandGroups, desired: state.desiredQuantityByCard, preferences: state.variantPreferences });
      drawCartStep(q('#panelCartView'), model, run);
      const list = q(`#panelCartView [data-key="${MORE_CARDS}"]`);
      if (listWanted && list) list.open = true;
      listWanted = false;
    } else if (open === 'plan') {
      const check = stock.model(!reviewing && !planCurrent), waiting = planBusy || check.running || check.ending || Boolean(search.run);
      choices.sync();
      // While something is being worked out, the plan from before stays on screen.
      const result = state.optimizationStale && !waiting ? null : state.optimizationResult;
      buyShown = buy.model(result);
      model = planStepModel({ ...common, buy: buyShown, cards: reviewing ? null : cards.model(), search: search.run && { ...search.run }, known: activePage.url, extra: missingCards({ view: views.captures?.view, demandGroups: state.activeDemandGroups, captures: planCaptures }), result: lookedUp(result), outcomes: stockOutcomes(), check, countries: stockCountries(), choices: choices.view(), confirmed: planCurrent && check.phase !== 'before', busy: planBusy, confirming, blocked: planBlocked,
        error: planError.result === state.optimizationResult ? planError.text : '' });
      drawPlanStep(q('#panelPlanView'), model, run);
      // The form that fixes a missing country or shipping price is the app's own.
      q('#recommendationSection').hidden = reviewing || !model.needs.some(one => one.key === 'shipping') || model.primary.action === '';
    } else if (open === 'apply') {
      const result = state.optimizationResult, current = offers.current?.sessionId === storedPlan?.optimizationSessionId ? offers.current : null;
      shownSummary = result && endOf(planStepModel({ parsed: state.parsed, result: lookedUp(result), check: stock.model(false) }));
      model = applyStepModel({ ...common, self: isOpened('apply-self'), parcels: parcels.map(one => { const id = `shipping:${storedPlan?.optimizationSessionId}:${one.sellerName}:${one.real}`; return { ...one, id, kept: lookedAt.has(id) }; }), parcelsRead, press: press.current, plan: storedPlan, progress, checked, declared, finished, busy, notice: views.notice, search: current, countries: planCountries(storedPlan), summary: shownSummary });
      drawApplyStep(q('#panelApplyView'), model, run);
    }
    views.primary = model && !reviewing ? model.primary : null;
    const outline = views.primary?.outline === true;
    q('#panelPrimary').classList.toggle('btn-primary', !outline); q('#panelPrimary').classList.toggle('btn-outline', outline);
    if (views.primary) { q('#panelPrimary').replaceChildren(...(views.primary.glyph ? [svgIcon(views.primary.glyph)] : []), views.primary.label); setDisabled(q('#panelPrimary'), views.primary.disabled); }
    sayFooter(views.primary);
    drawNote(views.primary?.note || '', views.primary?.noteAbove === true);
    drawSkip(views.primary?.skip || null);
    drawMini(open === 'plan' ? model : null);
  }

  // What the footer says changes far away from where the user is: work that began, and the line below.
  const footerSaid = {};
  function sayFooter(primary) {
    for (const [topic, words] of Object.entries({ work: primary?.label.endsWith('…') ? primary.label : '', note: primary?.note || '' })) {
      if (words !== footerSaid[topic] && isShown(q('#panelActions'))) announce(words, { topic });
      footerSaid[topic] = words;
    }
  }

  // The second, quiet choice of the footer ("Skip, take it as it is").
  function drawSkip(skip) {
    let node = q('#panelSkip');
    if (!node) {
      node = button('link-btn p-skip', '', () => run(node.dataset.action, views.primary?.skip || {}));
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
    if (model) mini.replaceChildren(el('span', '', model.total), ...(model.saving.text ? [el('span', { good: 'p-save', warn: 'p-doubt' }[model.saving.tone] || 'p-hint', model.saving.text.replace(/, if .*/, ', not certain').replace(/ than .*/, ''))] : []),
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
