// Panel surface controller: derives the existing flow, routes app controls, and persists
// cart choices. Shell navigation is UI-only; reopened steps cannot mutate a confirmed plan.
import { state, elements, ui } from "./app-context.mjs?v=20261225s";
import { host, CONFIRMED_PLAN_KEY, CHECK_PROGRESS_KEY } from "./host.mjs?v=20261225s";
import { initPanelCaptures } from "./panel-captures.mjs?v=20261225s";
import { createStore } from "./store.mjs?v=20261225s";
import { detectPageType } from "./page-type.mjs?v=20261225s";
import { setMessage } from "./view-helpers.mjs?v=20261225s";
import { clearInput, importCartPayload, parseCurrentInput } from "./input-flow.mjs?v=20261225s";
import { runOptimizationPlaceholder } from "./optimize-run.mjs?v=20261225s";
import { buildOfferGroups, unresolvedOfferRows } from "./offer-groups.mjs?v=20261225s";
import { loadCandidatesFromExtension, setPlanCartOnly, stockCaptures } from "./candidates-flow.mjs?v=20261225s";
import { captureNotes } from "./candidate-impact.mjs?v=20261225s";
import { createStockStep } from "./panel-step-stock.mjs?v=20261225s";
import { buildCanonicalCartSnapshot, createCartFingerprint, stableStringify } from "./confirmed-plan.mjs?v=20261225s";
import {
  STEP_IDS,
  INITIAL_FLOW,
  cartKeyOf,
  checkPhase,
  describeSteps,
  flowForCart,
  primaryAction,
  isCartOnly,
  isPlanCurrent,
  isPlanDone,
  reduceFlow,
  restoreFlow,
  sellerFromOffersUrl,
  pageTypeOf,
  summarizeConfirmedPlan,
  walkKeyOf
} from "./panel-steps.mjs?v=20261225s";
import { planProgress } from "./plan-progress.mjs?v=20261225s";
import { cardmarketUrl, icon, showToast as toast } from "./panel-view.mjs?v=20261225s";
import { initPanelTheme } from "./panel-theme.mjs?v=20261225s";
import { initPanelTooltip } from "./panel-tooltip.mjs?v=20261225s";
import { createStepViews } from "./panel-step-views.mjs?v=20261225s";
import { classifyCartRead } from "./panel-step-cart.mjs?v=20261225s";
import { initPanelWatchlist } from "./panel-watchlist.mjs?v=20261225s";
import { renderPanelHome, loadHomeData, HOME_STORAGE_KEYS } from "./panel-home.mjs?v=20261225s";

import { drawStepBar, drawActions, isEditableReopen, confirmPanelPlanClear } from "./panel-shell.mjs?v=20261225s";

let stockLoaded = false; // the stock and the wants list are back after the start
let homeVisible = true, watchSummary = {}, guideMeta = null, cartReadAt = null, restoringCart = false;
function showPanelView(id) {
  homeVisible = id === 'home';
  q('#panelHome').classList.toggle('hidden', !homeVisible);
  if (homeVisible) { q('#optimizerView').classList.add('hidden'); q('#watchlistView').classList.add('hidden'); }
  else q(id === 'watchlist' ? '#openWatchlistView' : '#openOptimizerView').click();
  renderPanelSteps();
}
async function refreshHomeData() {
  try {
    const data = await loadHomeData(host.storage);
    ({ watchSummary, guideMeta } = data);
    watchlist?.update({ guide: guideMeta, entries: data.entries, alerts: data.alerts });
  } catch (error) {
    watchSummary = { failed: true };
    watchlist?.update({ guide: guideMeta, error: `Your saved watchlist could not be read: ${error.message}` });
  }
  renderPanelSteps();
}
let savedWants, watchlist = null;
const stock = createStockStep({
  host, dispatchFlow: action => dispatchFlow(action), redraw: () => renderPanelSteps(),
  read: () => ({
    parsed: state.parsed, phase: checkPhase(flow), captures: stockCaptures(), activePage,
    storageError: stepViews.captures?.view.saveError || "", excludedNote: captureNotes({ excluded: state.candidateExcluded }).excludedLine
  }),
  loadStock: () => loadCandidatesFromExtension()
});
// Everything a plan depends on besides the captures. The review edits these objects in place.
let demandGroups = null, demandRevision = 0;
function planInputs() {
  const sellers = state.parsed?.sellers || [];
  if (demandGroups !== state.activeDemandGroups) { demandGroups = state.activeDemandGroups; demandRevision += 1; }
  return JSON.stringify([demandRevision, state.desiredQuantityByCard, state.variantPreferences, sellers.map(seller => [seller.sellerCountry, seller.shippingCostOverride]), state.candidateSignature, checkPhase(flow)]);
}
const stepViews = createStepViews({
  context: () => {
    const view = stepView(), missing = unresolvedOfferRows(state.parsed?.sellers || []);
    return {
      activePage, cartReadAt, offerGroups: lastOfferGroups, accepted: flow.listsAccepted, confirmedPlan, storedPlan, progress: view.progress, planCurrent: isPlanCurrent(view),
      finished: isPlanDone(view), planBusy: preparing, stockLoaded,
      planBlocked: missing.length ? `The ${missing.map(row => `${row.field} of ${row.context}`).join(', ')} could not be read. Read your cart again.` : ''
    };
  },
  dispatchFlow: action => dispatchFlow(action), redraw: () => { renderPanelSteps(); schedulePanelPersist(); }, toast, stock,
  controls: {
    release: () => clearPanelPlan('plan'), // a swap in a confirmed plan asks like "Change and re-plan"
    makePlan: () => dispatchFlow({ type: 'accept-lists', cartKey: lastCartKey }),
    openCart: () => openCart(), checkCart: () => checkCart(), planOpenCart: () => planOpenCart(), preparePlan: force => preparePlan(force),
    edit: async (step, options) => {
      if (!isPlanCurrent(stepView())) openPanelStepForEditing(step);
      else if (!await clearPanelPlan(step)) return;
      if (options?.listOpen) stepViews.openList();
    },
    walkDone: () => finishWalk(),
    planDone: () => { dispatchFlow({ type: 'plan-done', walkKey: walkKeyOf(confirmedPlan) }); showPanelView('home'); }
  }
});
// Once the seller check ended or was skipped, Plan always shows a plan: it is prepared when the user
// gets there, and again after a reload or a change, but not while sellers are being read (every one of
// them would start it again). One failed run is not repeated for the same inputs.
let preparing = false, failedInputs = '';
async function preparePlan(force = false) {
  const inputs = planInputs(), check = stock.model();
  if (check.phase === 'before' || check.running || check.ending || preparing || !state.shippingData || (!force && inputs === failedInputs) || unresolvedOfferRows(state.parsed?.sellers || []).length) return;
  preparing = true;
  try { await runOptimizationPlaceholder(); } catch (error) { console.warn('[KAIKATA] Could not prepare the plan.', error); }
  preparing = false;
  failedInputs = state.optimizationResult && !state.optimizationStale ? '' : inputs;
  renderPanelSteps();
}
let clearingPlan = false;
// step: reopen it for editing. payload: a cart that was just read and starts a new plan.
async function clearPanelPlan(step = null, payload = null) {
  if (clearingPlan) return false;
  clearingPlan = true;
  try {
    const stored = await host.storage.get(PLAN_KEYS);
    if ((step || payload || PLAN_KEYS.some(key => stored?.[key])) && !await confirmPanelPlanClear()) return false;
    // Shared storage must succeed before the UI claims the plan is cleared.
    await host.storage.remove(PLAN_KEYS);
    await store.clearPanelState();
    ++confirmToken; confirmedPlan = null; storedPlan = null; checkRecord = null; planStored = false;
    cartChangeWarning = false; stepViews.notice = null; lastSavedSignature = '';
    if (step) {
      flow = reduceFlow({ ...flow, walkDoneFor: '', planDoneFor: '' }, { type: 'reopen', step, editable: true });
      ui.render(); schedulePanelPersist();
    } else {
      flow = reduceFlow(flow, { type: 'reset' });
      if (payload) { importCartPayload(payload); stepViews.openReadCart(); }
      else { clearInput(); showPanelView('optimizer'); }
    }
    toast('Old plan cleared');
    return true;
  } catch { toast('Could not clear the old plan. Try again.'); return false; }
  finally { clearingPlan = false; }
}
// “Adjust quantities or printings”; confirmed plans stay read-only.
export function openPanelStepForEditing(step = 'cart') {
  if (isPanel()) dispatchFlow({ type: 'reopen', step, editable: !isPlanCurrent(stepView()) });
}

const PERSIST_DELAY_MS = 400;
const ADD_PROGRESS_KEY = "cartforgeAddProgressV1";
// Everything stored for one confirmed plan: cleared together.
const PLAN_KEYS = [CONFIRMED_PLAN_KEY, ADD_PROGRESS_KEY, CHECK_PROGRESS_KEY];

let store = null;
let persistEnabled = false;
let persistTimer = null;
let lastSavedSignature = "";

// Step flow (UI only; see src/panel-steps.mjs).
let stepsActive = false;
let flow = { ...INITIAL_FLOW };
let activePage = { type: "other", seller: "", url: "" };
let activePageKnown = false;
let confirmedPlan = null; // summarizeConfirmedPlan() of the stored plan, if it fits the cart
let storedPlan = null; // that plan itself
let planStored = false; // anything of a plan is stored, whether it fits the cart or not
let checkRecord = null; // what the cart page last held, compared with it (planProgress)
let cartChangeWarning = false;
let confirmToken = 0;
let lastParsed = null;
let lastCartKey = "";
let lastOfferGroups = [];

export function isPanel() {
  return host.kind === "extension" && host.surface === "panel";
}

// Called by boot once the shipping data is loaded, before an incoming cart is read.
export async function initPanel() {
  if (!isPanel()) return false;
  store = createStore({ storage: host.storage });
  try {
    await store.init();
  } catch (error) {
    console.warn("[KAIKATA] Store migration failed.", error);
  }

  elements.panelBar?.classList.remove("hidden");
  document.body.classList.add("surface-panel");
  elements.panelReadCartButton?.addEventListener("click", readCartFromActivePage);
  host.onActivePageChanged(refreshActivePage);
  // Quantity and variant edits change state without a full render.
  for (const type of ["change", "click"]) {
    elements.desiredCardsReview?.addEventListener(type, () => {
      schedulePanelPersist();
      renderPanelSteps();
    });
  }
  buildStepFlow();
  q('#panelHeader').classList.remove('hidden');
  await initPanelTheme({ store, button: q('#panelThemeButton'), onError: toast, drawIcon: name => q('#panelThemeButton').replaceChildren(icon(name)) });
  initPanelTooltip();
  for (const [id, name] of [['#panelGoHome', 'home'], ['#panelReset', 'restart'], ['#panelStepInfo', 'info'], ['#panelBack', 'left']]) q(id).prepend(icon(name));
  q('#panelGoHome').addEventListener('click', () => showPanelView('home'));
  q('#panelReset').addEventListener('click', () => clearPanelPlan());
  q('#panelReturn').addEventListener('click', () => dispatchFlow({ type: 'close-reopened' }));
  q('#panelBack').addEventListener('click', () => {
    const previous = STEP_IDS.slice(0, STEP_IDS.indexOf(lastRendered)).reverse()
      .find(id => !describeSteps(stepView(), activePage).find(step => step.id === id).skipped);
    if (previous) openPanelStepForEditing(previous);
  });
  q('#panelPrimary').addEventListener('click', () => {
    if (flow.open && !isEditableReopen(stepView()) && flow.open !== describeSteps(stepView(), activePage).find(step => step.status === 'current').id) dispatchFlow({ type: 'close-reopened' });
    else if (stepViews.primary) stepViews.run(stepViews.primary.action);
    else q(`[data-step-primary="${lastRendered}"]`)?.click();
  });
  for (const id of ['#openWatchlistView', '#openOptimizerView']) q(id).addEventListener('click', () => {
    homeVisible = false; q('#panelHome').classList.add('hidden');
  });
  // Watch intents open the existing view directly rather than clicking navigation.
  new MutationObserver(() => {
    if (!q('#watchlistView').classList.contains('hidden')) { homeVisible = false; q('#panelHome').classList.add('hidden'); }
    drawHeader();
  }).observe(q('#watchlistView'), { attributes: true, attributeFilter: ['class'] });
  await stock.init();
  // The plan is confirmed by a button in the plan card, but the cart tab and other panels
  // write it too: follow the stored plan.
  globalThis.chrome?.storage?.onChanged?.addListener?.((changes, areaName) => {
    if (areaName === 'local' && HOME_STORAGE_KEYS.some(key => changes[key])) refreshHomeData();
    if (areaName === "local" && PLAN_KEYS.some(key => changes?.[key])) refreshConfirmedPlan();
  });
  globalThis.window?.addEventListener?.("kaikata-seller-stock-context-changed", () => { void stock.refresh(); });

  await restorePanelState();
  homeVisible = true;
  persistEnabled = true;
  stepsActive = Boolean(document.querySelector("#stepFlow"));
  showPanelView('home');
  await refreshActivePage();
  refreshConfirmedPlan();
  watchlist = initPanelWatchlist({ host, view: q('#watchlistView'), toast, captures: () => stepViews.captures?.view, refresh: refreshHomeData });
  await initPanelCaptures(host, { saved: savedWants, mayUseList: () => !flow.listsAccepted, onChange: api => { stepViews.captures = api; watchlist?.redraw(); renderPanelSteps(); schedulePanelPersist(); } });
  await refreshHomeData();
  await stock.refresh();
  stockLoaded = true;
  renderPanelSteps();
  q("#panelHeader").setAttribute("aria-busy", "false");
  return true;
}

export async function refreshActivePage() {
  if (!isPanel()) return;
  const page = await host.getActivePage();
  const info = detectPageType(page.url);
  // Navigating is a choice of its own: a step the user reopened gives way to the page.
  if (stepsActive && activePageKnown && info.type !== activePage.type) flow = reduceFlow(flow, { type: "page-type-change" });
  if (page.url !== activePage.url) stepViews.notice = null;
  activePageKnown = true;
  activePage = { type: info.type, seller: info.type === "seller-offers" ? sellerFromOffersUrl(page.url) : "", url: page.url };
  stock.pageChanged();
  if (elements.panelPageType) {
    elements.panelPageType.textContent = info.type === 'wizard' ? 'Wizard' : info.label;
    elements.panelPageType.closest('.page-chip')?.classList.toggle('off', info.type === 'other');
  }
  if (elements.panelReadCartButton) {
    elements.panelReadCartButton.disabled = info.type !== "cart";
  }
  renderPanelSteps();
  return info;
}

// Check: the cart page compares its rows with the confirmed plan. Never an import.
async function checkCart() {
  const result = await stepViews.whileReading(() => host.checkActiveCart(storedPlan));
  if (!result) return null;
  if (result.ok) checkRecord = result.progress;
  else stepViews.notice = { tone: "danger", text: result.code === "no-script" || !result.error ? "The cart page did not answer. Reload it on Cardmarket and read it again." : result.error };
  renderPanelSteps();
  return result;
}

// Only offered when the cart holds cards the plan does not know. Read first, then ask.
async function planOpenCart() {
  const result = await stepViews.whileReading(() => host.readActiveCart());
  if (result?.ok) await clearPanelPlan(null, result.payload);
  else if (result) stepViews.notice = { tone: "danger", text: result.error || "Could not read the cart." };
  renderPanelSteps();
}

export async function readCartFromActivePage() {
  if (classifyCartRead({ confirmedPlan, step: lastRendered }) === "check") return checkCart();
  const result = await stepViews.whileReading(() => host.readActiveCart());
  if (!result) return null; // a read is already running
  if (!result.ok) {
    // "Cardmarket page changed" must be loud: nothing was imported.
    stepViews.notice = { tone: "danger", text: result.error || "Could not read the cart." };
    if (result.code === "page-changed") setMessage(result.error);
    renderPanelSteps();
    return result;
  }
  const progress = confirmedPlan ? (await host.storage.get(ADD_PROGRESS_KEY))?.[ADD_PROGRESS_KEY] : null;
  const outcome = classifyCartRead({ payload: result.payload, current: state.parsed, shippingData: state.shippingData, confirmedPlan, progress });
  cartChangeWarning = outcome === "changed";
  setPanelMessage(cartChangeWarning ? "Your cart has changes beyond the confirmed additions. Review and optimize it again." : "");
  if (outcome === "same" || outcome === "additions") {
    stepViews.notice = { tone: "info", text: outcome === "same" ? "This cart matches your confirmed plan's original cart."
      : "Cart additions match your confirmed plan. The original plan is preserved." };
    renderPanelSteps();
    return result;
  }
  if (cartChangeWarning) stepViews.notice = { tone: "warning", text: elements.panelMessage?.textContent || "" };
  flow = reduceFlow(flow, { type: "close-reopened" });
  importCartPayload(result.payload);
  stepViews.openReadCart();
  return result;
}

function setPanelMessage(text) {
  if (elements.panelMessage) elements.panelMessage.textContent = text;
}

// ── step flow ────────────────────────────────────────────────────────────────────────────

const q = (selector, root = document) => root.querySelector(selector);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Moves the app's sections into the step cards (once). Listeners and ids travel with them.
function buildStepFlow() {
  const root = q("#stepFlow");
  if (!root) return false;
  const body = (id) => q(`[data-step-body="${id}"]`, root);
  const move = (selector, id) => {
    const node = q(selector);
    if (node && body(id)) body(id).appendChild(node);
  };
  move(".forge-intro-panel", "cart");
  move("#desiredCardsSection", "cart");
  stepViews.mount(body);
  for (const selector of [".forge-intro-panel", "#desiredCardsSection"]) if (q(selector)) q(selector).hidden = true;
  for (const selector of ["#summarySection", "#notesPanel", "#recommendationSection", "#advancedSection"]) move(selector, "plan");

  // The website's result views stay in the page (they own the plan and the shipping form) but
  // the panel shows its own Plan screen; see panel-step-views.mjs for the form.
  for (const selector of ["#summarySection", "#notesPanel", "#recommendationSection", "#advancedSection"]) if (q(selector)) q(selector).hidden = true;

  root.addEventListener("click", (event) => {
    const primary = event.target.closest("[data-step-primary]");
    if (primary && !primary.disabled) performPrimary(primary.dataset.stepPrimary);
  });
  root.classList.remove("hidden");
  return true;
}

function dispatchFlow(action) {
  flow = reduceFlow(flow, action);
  syncCartOnly();
  ui.render();
}

// A plan made with the seller stock is not a cart-only plan, and the other way round.
function syncCartOnly() {
  if (setPlanCartOnly(isCartOnly(flow)) && state.optimizationResult) state.optimizationStale = true;
}

// What deriveStep and stepSummary read: the app's state plus the panel's own UI flags.
function stepView() {
  return {
    parsed: state.parsed,
    offerGroups: lastOfferGroups,
    desiredQuantityByCard: state.desiredQuantityByCard,
    variantPreferences: state.variantPreferences,
    candidateSellers: state.candidateSellers,
    candidateStats: state.candidateStats,
    optimizationResult: state.optimizationResult,
    optimizationStale: state.optimizationStale,
    cardmarketCartUrl: state.cardmarketCartUrl,
    panelFlow: flow,
    confirmedPlan,
    progress: storedPlan ? planProgress(storedPlan, checkRecord) : null
  };
}

// A different cart (or none) starts the flow again and re-checks the stored plan against it.
function syncCartIdentity() {
  if (state.parsed === lastParsed) return;
  lastParsed = state.parsed;
  const sellers = state.parsed?.sellers || [];
  lastOfferGroups = sellers.length ? buildOfferGroups(sellers) : [];
  const key = sellers.length ? cartKeyOf(stableStringify(buildCanonicalCartSnapshot(state.parsed))) : "";
  if (key !== lastCartKey) {
    lastCartKey = key;
    if (!restoringCart) stepViews.choices.clear();
    if (key) {
      if (!restoringCart) cartReadAt = Date.now();
      // A cart that was just read opens the optimizer; a saved one waits behind "Resume" on Home.
      if (!restoringCart) {
        homeVisible = false;
        q('#panelHome').classList.add('hidden'); q('#watchlistView').classList.add('hidden');
        q('#optimizerView').classList.remove('hidden');
      }
      restoringCart = false;
    }
    flow = flowForCart(flow, key);
    // Flags restored from a save without a cart key belong to this cart.
    if (key && !flow.cartKey && (flow.listsAccepted || flow.syncSkipped || flow.syncDone)) flow = { ...flow, cartKey: key };
    syncCartOnly();
    refreshConfirmedPlan();
  }
}

// The stored plan only counts while it was made for this very cart (same fingerprint as the
// one the confirm button computes).
export async function refreshConfirmedPlan() {
  if (!isPanel() || !host.storage) return;
  const token = ++confirmToken;
  let summary = null, stored = null;
  try {
    stored = await host.storage.get(PLAN_KEYS);
    summary = summarizeConfirmedPlan(stored?.[CONFIRMED_PLAN_KEY], { progress: stored?.[ADD_PROGRESS_KEY] });
    if (summary && state.parsed?.sellers?.length) {
      const fingerprint = await createCartFingerprint(buildCanonicalCartSnapshot(state.parsed));
      if (fingerprint !== summary.cartFingerprint) summary = null;
    } else {
      summary = null;
    }
  } catch {
    summary = null;
  }
  if (token !== confirmToken) return;
  planStored = PLAN_KEYS.some(key => stored?.[key]);
  drawHeader();
  const record = summary ? stored[CHECK_PROGRESS_KEY] || null : null;
  if (JSON.stringify([summary, record]) === JSON.stringify([confirmedPlan, checkRecord])) return;
  if (summary && summary.sessionId !== confirmedPlan?.sessionId) cartChangeWarning = false;
  confirmedPlan = summary;
  storedPlan = summary ? stored[CONFIRMED_PLAN_KEY].plan : null;
  checkRecord = record;
  ui.render();
}

let lastRendered = null;

// Called after every app render (and after page changes). Idempotent: derives, draws, routes.
export function renderPanelSteps() {
  if (!stepsActive) return;
  syncCartIdentity();
  stepViews.choices.sync(); // first: a restored choice is the plan the confirmed one is compared with
  const view = stepView();
  const steps = describeSteps(view, activePage, flow.open);
  const open = steps.find((step) => step.open)?.id || "cart";
  lastRendered = open;
  if (STEP_IDS.indexOf(open) >= STEP_IDS.indexOf("plan") && (!state.optimizationResult || state.optimizationStale)) void preparePlan();

  renderPanelHome(q('#panelHome'), { ...view, activePage, planDone: isPlanDone(view) }, watchSummary, showPanelView);
  drawHeader();
  drawStepBar(steps, view, cartReadAt, dispatchFlow, () => clearPanelPlan(lastRendered));
  drawActions(steps, view, activePage);
  for (const step of steps) drawCard(step, view);
  stepViews.draw(open, open !== steps.find((step) => step.status === "current").id && !isEditableReopen(view));
  if (elements.panelMessage) elements.panelMessage.hidden = open === "cart" || !cartChangeWarning;
}

// The step bar belongs to the optimizer, "Start over" to a cart or plan there is to drop.
function drawHeader() {
  const optimizing = !q('#optimizerView').classList.contains('hidden');
  q('#panelStepBar').hidden = !optimizing;
  q('#panelReset').hidden = !optimizing || !(state.parsed?.sellers?.length || planStored);
}

function drawCard(step, view) {
  const card = q(`.step-card[data-step="${step.id}"]`);
  if (!card) return;
  // Upcoming steps are hidden; so is a skipped one (a walk with nothing to add).
  card.hidden = !step.open || step.skipped;
  card.classList.toggle("is-open", step.open);
  card.classList.toggle("is-done", step.status === "done" && !step.open);
  const body = q('.step-body', card);
  if (body) { body.hidden = !step.open; body.disabled = step.open && step.status === 'done' && !isEditableReopen(view) && step.id !== 'plan'; } // Swap asks by itself
  const primary = q("[data-step-primary]", card);
  if (primary && step.open) {
    const action = primaryAction(step.id, view, activePage);
    primary.textContent = action.label;
    primary.disabled = action.disabled;
  }
}

const cartUrl = () => cardmarketUrl("ShoppingCart", activePage.url, state.cardmarketCartUrl);
const openCart = () => window.open(cartUrl(), "_blank", "noopener,noreferrer");

// Check is done on the cart: open it unless the cart tab is already the active one.
function finishWalk() {
  dispatchFlow({ type: "walk-done", walkKey: walkKeyOf(confirmedPlan) });
  if (pageTypeOf(activePage) !== "cart") openCart();
}

// The primary buttons drive the app's own controls; nothing is re-implemented here.
function performPrimary(stepId) {
  const action = primaryAction(stepId, stepView(), activePage).action;
  flow = reduceFlow(flow, { type: "close-reopened" });
  switch (action) {
    case "walk-done":
      finishWalk();
      return;
    case "open-cart":
      ui.render();
      openCart();
      return;
    case "check-cart":
      void checkCart();
      return;
    default:
      ui.render();
  }
}

// ── persistence ──────────────────────────────────────────────────────────────────────────

// Until the capture review has loaded its data, what was restored still counts.
function wantsApplied() {
  if (!stepViews.captures || stepViews.captures.view.loadError) return savedWants;
  const { applied, overrides } = stepViews.captures.view;
  return applied ? { listId: applied.capture.data.id, overrides } : null;
}

export function buildPanelSnapshot() {
  return {
    cartText: String(elements.cartInput?.value || ""),
    cartReadAt,
    desiredQuantityByCard: state.desiredQuantityByCard,
    variantPreferences: state.variantPreferences,
    inputSource: state.inputSource,
    lastImportedFingerprint: state.lastImportedFingerprint,
    cardmarketCartUrl: state.cardmarketCartUrl,
    showManualFallback: state.showManualFallback,
    wasOptimized: Boolean(state.optimizationResult),
    // The step the user reopened ("" = follow the flow) and what they moved past, for this cart.
    // The current step itself is derived again on load, so it can never be stale.
    openStep: flow.open || "",
    listsAccepted: flow.listsAccepted,
    syncSkipped: flow.syncSkipped,
    syncDone: flow.syncDone,
    walkDoneFor: flow.walkDoneFor,
    planDoneFor: flow.planDoneFor,
    flowCartKey: flow.cartKey,
    wantsApplied: wantsApplied(),
    planChoices: stepViews.choices.saved()
  };
}

export function schedulePanelPersist() {
  if (!store || !persistEnabled) return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistPanelState, PERSIST_DELAY_MS);
}

async function persistPanelState() {
  if (!store || !persistEnabled) return;
  const snapshot = buildPanelSnapshot();
  const hasCart = Boolean(state.parsed?.sellerCount) && snapshot.cartText.trim();
  const signature = hasCart ? JSON.stringify(snapshot) : "";
  if (signature === lastSavedSignature) return;
  lastSavedSignature = signature;
  try {
    if (hasCart) await store.savePanelState(snapshot);
    else await store.clearPanelState();
  } catch (error) {
    if (lastSavedSignature === signature) lastSavedSignature = null; // not saved: the next change tries again
    console.warn("[KAIKATA] Could not save the panel state.", error);
  }
}

async function restorePanelState() {
  let saved = null;
  try {
    saved = await store.loadPanelState();
  } catch {
    saved = null;
  }
  if (!saved) return false;
  const data = saved.state;
  cartReadAt = data.cartReadAt || null;
  flow = restoreFlow(data);
  stepViews.choices.restore(data.planChoices);
  syncCartOnly();
  savedWants = data.wantsApplied && { ...data.wantsApplied, quantities: { ...data.desiredQuantityByCard } };
  elements.cartInput.value = data.cartText;
  if (typeof data.cardmarketCartUrl === "string") state.cardmarketCartUrl = data.cardmarketCartUrl;
  // Re-parsing is what keeps the restored cart consistent with this version of the parser.
  parseCurrentInput({ autoReveal: true });
  if (data.desiredQuantityByCard && typeof data.desiredQuantityByCard === "object") {
    state.desiredQuantityByCard = { ...state.desiredQuantityByCard, ...data.desiredQuantityByCard };
  }
  if (data.variantPreferences && typeof data.variantPreferences === "object") {
    state.variantPreferences = data.variantPreferences;
  }
  if (typeof data.showManualFallback === "boolean") state.showManualFallback = data.showManualFallback;
  lastSavedSignature = JSON.stringify(buildPanelSnapshot());
  restoringCart = Boolean(state.parsed?.sellers?.length);
  // The Plan step prepares the plan again once the wants list and the seller stock are back.
  state.optimizationStale = true;
  return true;
}

// Test hook: the step the panel last drew as open.
export function openStepForTests() {
  return lastRendered;
}
