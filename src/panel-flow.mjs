// Panel surface controller: derives the existing flow, routes app controls, and persists
// cart choices. Shell navigation is UI-only; reopened steps cannot mutate a confirmed plan.
import { state, elements, ui } from "./app-context.mjs?v=20261218a";
import { host, CONFIRMED_PLAN_KEY, CHECK_PROGRESS_KEY } from "./host.mjs?v=20261223c";
import { initPanelCaptures } from "./panel-captures.mjs?v=20261223c";
import { createStore } from "./store.mjs?v=20261223c";
import { detectPageType } from "./page-type.mjs?v=20261218a";
import { setMessage } from "./view-helpers.mjs?v=20261218a";
import { clearInput, importCartPayload, parseCurrentInput } from "./input-flow.mjs?v=20261223c";
import { runOptimizationPlaceholder } from "./optimize-run.mjs?v=20261223c";
import { buildOfferGroups, unresolvedOfferRows } from "./offer-groups.mjs?v=20261223b";
import { mergeStock, setPlanCartOnly } from "./candidates-flow.mjs?v=20261223c";
import { captureNotes } from "./candidate-impact.mjs?v=20261223c";
import { optimizeCart } from "./cart-optimizer.mjs?v=20261223b";
import { createStockComparer, createStockStep } from "./panel-step-stock.mjs?v=20261223c";
import { buildCanonicalCartSnapshot, createCartFingerprint, stableStringify } from "./confirmed-plan.mjs?v=20261221a";
import {
  STEP_IDS,
  INITIAL_FLOW,
  cartKeyOf,
  describeSteps,
  flowForCart,
  primaryAction,
  isCartOnly,
  isPlanCurrent,
  reduceFlow,
  restoreFlow,
  sellerFromOffersUrl,
  pageTypeOf,
  summarizeConfirmedPlan,
  walkKeyOf,
  walkRowsToShow
} from "./panel-steps.mjs?v=20261223c";
import { planProgress } from "./plan-progress.mjs?v=20261223c";
import { cardmarketUrl } from "./panel-view.mjs?v=20261222a";
import { initPanelTheme } from "./panel-theme.mjs?v=20261222a";
import { initPanelTooltip } from "./panel-tooltip.mjs?v=20261222a";
import { createStepViews } from "./panel-step-views.mjs?v=20261223c";
import { classifyCartRead } from "./panel-step-cart.mjs?v=20261223c";
import { initPanelWatchlist } from "./panel-watchlist.mjs?v=20261223c";
import { renderPanelHome, loadHomeData, HOME_STORAGE_KEYS } from "./panel-home.mjs?v=20261223c";

import { drawStepBar, drawActions, isEditableReopen, confirmPanelPlanClear } from "./panel-shell.mjs?v=20261223c";

let homeVisible = true, watchSummary = {}, guideMeta = null, cartReadAt = null, restoringCart = false;
let toastTimer;
function toast(text) {
  let node = document.querySelector('#panelToast');
  if (!node) { node = el('div', 'toast'); node.id = 'panelToast'; node.setAttribute('role', 'status'); document.body.append(node); }
  node.textContent = text; node.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { node.hidden = true; }, 2600);
}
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
    watchSummary = {};
    watchlist?.update({ guide: guideMeta, error: `Your saved watchlist could not be read: ${error.message}` });
  }
  renderPanelSteps();
}
let savedWants, watchlist = null;
const stock = createStockStep({
  host, dispatchFlow: action => dispatchFlow(action), redraw: () => renderPanelSteps(),
  read: () => ({
    parsed: state.parsed, captures: state.candidateSellers, activePage,
    storageError: stepViews.captures?.view.saveError || "", excludedNote: captureNotes({ excluded: state.candidateExcluded }).excludedLine
  }),
  comparer: createStockComparer({ read: stockContext, merge: mergeStock, optimize: optimizeCart, onChange: () => renderPanelSteps() })
});
// Everything the savings depend on besides the captures. The review edits these objects in place.
let demandGroups = null, demandRevision = 0;
function stockContext() {
  const sellers = state.parsed?.sellers || [];
  if (demandGroups !== state.activeDemandGroups) { demandGroups = state.activeDemandGroups; demandRevision += 1; }
  return {
    parsed: state.parsed,
    key: JSON.stringify([demandRevision, state.desiredQuantityByCard, state.variantPreferences, sellers.map(seller => [seller.sellerCountry, seller.shippingCostOverride])]),
    offerGroups: () => state.activeDemandGroups || buildOfferGroups(sellers),
    unresolved: unresolvedOfferRows(sellers).length > 0
  };
}
const stepViews = createStepViews({
  context: () => ({ activePage, offerGroups: lastOfferGroups, accepted: flow.listsAccepted }),
  dispatchFlow: action => dispatchFlow(action), redraw: () => renderPanelSteps(), toast, stock
});
let clearingPlan = false;
// step: reopen it for editing. payload: a cart that was just read and starts a new plan.
async function clearPanelPlan(step = null, payload = null) {
  if (clearingPlan) return;
  clearingPlan = true;
  try {
    const stored = await host.storage.get(PLAN_KEYS);
    if ((step || payload || PLAN_KEYS.some(key => stored?.[key])) && !await confirmPanelPlanClear()) return;
    // Shared storage must succeed before the UI claims the plan is cleared.
    await host.storage.remove(PLAN_KEYS);
    await store.clearPanelState();
    ++confirmToken; confirmedPlan = null; storedPlan = null; checkRecord = null;
    cartChangeWarning = false; stepViews.notice = null; lastSavedSignature = '';
    if (step) {
      flow = reduceFlow({ ...flow, walkDoneFor: '' }, { type: 'reopen', step, editable: true });
      ui.render(); schedulePanelPersist();
    } else {
      flow = reduceFlow(flow, { type: 'reset' });
      if (payload) { importCartPayload(payload); stepViews.openReadCart(); }
      else { clearInput(); showPanelView('optimizer'); }
    }
    toast('Old plan cleared');
  } catch { toast('Could not clear the old plan. Try again.'); }
  finally { clearingPlan = false; }
}
// Part C can use this for “Adjust quantities or printings”; confirmed plans stay read-only.
export function openPanelStepForEditing(step = 'lists') {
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
let checkRecord = null; // what the cart page last held, compared with it (planProgress)
let cartChangeWarning = false;
let confirmToken = 0;
let lastParsed = null;
let lastCartKey = "";
let lastOfferGroups = [];
let verifyBuiltFor = null;
let walkHolder = null;
let verifyHolder = null;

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
  elements.panelOpenTabButton?.addEventListener("click", () => host.openInTab());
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
  await initPanelTheme({ store, button: q('#panelThemeButton'), onError: toast });
  initPanelTooltip();
  for (const id of ['#panelHomeButton', '#panelStepHome']) q(id).addEventListener('click', () => showPanelView('home'));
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
  }).observe(q('#watchlistView'), { attributes: true, attributeFilter: ['class'] });
  await stock.init();
  // The plan is confirmed by a button in the plan card, but the cart tab and other panels
  // write it too: follow the stored plan.
  globalThis.chrome?.storage?.onChanged?.addListener?.((changes, areaName) => {
    if (areaName === 'local' && HOME_STORAGE_KEYS.some(key => changes[key])) refreshHomeData();
    if (areaName === "local" && PLAN_KEYS.some(key => changes?.[key])) refreshConfirmedPlan();
  });
  globalThis.window?.addEventListener?.("kaikata-seller-stock-context-changed", () => { void stock.refresh(); });

  const restored = await restorePanelState();
  homeVisible = !restored;
  persistEnabled = true;
  stepsActive = Boolean(document.querySelector("#stepFlow"));
  await refreshActivePage();
  refreshConfirmedPlan();
  watchlist = initPanelWatchlist({ host, view: q('#watchlistView'), onHome: () => showPanelView('home'), toast, captures: () => stepViews.captures?.view, refresh: refreshHomeData });
  await initPanelCaptures(host, elements.panelBar, { saved: savedWants, onChange: api => { stepViews.captures = api; renderPanelSteps(); schedulePanelPersist(); } });
  await refreshHomeData();
  if (homeVisible) showPanelView('home');
  await stock.refresh();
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
    elements.panelPageType.textContent = info.label;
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
  move("#desiredCardsSection", "lists");
  stepViews.mount(body);
  for (const selector of [".forge-intro-panel", "#desiredCardsSection"]) if (q(selector)) q(selector).hidden = true;
  for (const selector of ["#summarySection", "#notesPanel", "#recommendationSection", "#advancedSection"]) move(selector, "plan");

  walkHolder = el("div", "step-walk");
  verifyHolder = el("div", "step-verify");
  body("walk")?.appendChild(walkHolder);
  body("verify")?.appendChild(verifyHolder);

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
    if (key) {
      if (!restoringCart) cartReadAt = Date.now();
      restoringCart = false; homeVisible = false;
      q('#panelHome').classList.add('hidden'); q('#watchlistView').classList.add('hidden');
      q('#optimizerView').classList.remove('hidden');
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
  const view = stepView();
  const steps = describeSteps(view, activePage, flow.open);
  const open = steps.find((step) => step.open)?.id || "cart";
  lastRendered = open;

  renderPanelHome(q('#panelHome'), { ...view, activePage }, watchSummary, guideMeta, showPanelView);
  drawStepBar(steps, view, cartReadAt, dispatchFlow, () => clearPanelPlan(lastRendered));
  drawActions(steps, view, activePage);
  for (const step of steps) drawCard(step, view);
  stepViews.draw(open, open !== steps.find((step) => step.status === "current").id && !isEditableReopen(view));
  if (elements.panelMessage) elements.panelMessage.hidden = open === "cart" || !cartChangeWarning;
  routeVerifyList();
  drawWalk(view);
}

function drawCard(step, view) {
  const card = q(`.step-card[data-step="${step.id}"]`);
  if (!card) return;
  // Upcoming steps are hidden; so is a skipped one (a walk with nothing to add).
  card.hidden = !step.open || step.skipped;
  card.classList.toggle("is-open", step.open);
  card.classList.toggle("is-done", step.status === "done" && !step.open);
  const body = q('.step-body', card);
  if (body) { body.hidden = !step.open; body.disabled = step.open && step.status === 'done' && !isEditableReopen(view); }
  const primary = q("[data-step-primary]", card);
  if (primary && step.open) {
    const action = primaryAction(step.id, view, activePage);
    primary.textContent = action.label;
    primary.disabled = action.disabled;
  }
}

const cartUrl = () => cardmarketUrl("ShoppingCart", activePage.url, state.cardmarketCartUrl);
const openCart = () => window.open(cartUrl(), "_blank", "noopener,noreferrer");

// The primary buttons drive the app's own controls; nothing is re-implemented here.
function performPrimary(stepId) {
  const action = primaryAction(stepId, stepView(), activePage).action;
  flow = reduceFlow(flow, { type: "close-reopened" });
  switch (action) {
    case "accept-lists":
      dispatchFlow({ type: "accept-lists", cartKey: lastCartKey });
      return;
    case "skip-sync":
    case "finish-sync":
      dispatchFlow({ type: action });
      return;
    case "walk-done":
      dispatchFlow({ type: "walk-done", walkKey: walkKeyOf(confirmedPlan) });
      // Verify is checked on the cart: open it unless the cart tab is already the active one.
      if (pageTypeOf(activePage) !== "cart") openCart();
      return;
    case "optimize":
      ui.render();
      elements.runOptimizationButton?.click();
      return;
    case "confirm":
      ui.render();
      q("#confirmPlanButton")?.click();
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

// Verify card: the cut lists the plan view renders ("Remove from this seller:", dropped
// sellers) move here, each under its seller. Rebuilt when a render produced new ones or the
// plan changed.
function routeVerifyList() {
  if (!verifyHolder) return;
  const result = state.optimizationResult;
  if (!result) {
    verifyBuiltFor = null;
    verifyHolder.replaceChildren();
    return;
  }
  const output = elements.optimizationOutput;
  const cuts = [...(output?.querySelectorAll("article .seller-cut-list") || [])];
  const dropped = output?.querySelector(".dropped-sellers-section") || null;
  // The originals stay in the plan card (it shows what the plan cuts before you confirm);
  // verify gets copies. The plan view re-renders its HTML on every render, so copy each time.
  verifyBuiltFor = result;
  const nodes = [el("p", "step-hint", "Check these against the marks on your cart (KEEP / REMOVE).")];
  for (const cut of cuts) {
    const group = el("div", "step-cut");
    group.appendChild(el("h3", "step-cut-seller", q(".seller-info-primary h3", cut.closest("article"))?.textContent || "Seller"));
    group.appendChild(cut.cloneNode(true));
    nodes.push(group);
  }
  if (dropped) nodes.push(dropped.cloneNode(true));
  if (nodes.length === 1) nodes.push(el("p", "step-hint", "Nothing to remove: every row in your cart stays."));
  verifyHolder.replaceChildren(...nodes);
}

// Walk card: what to add at the seller whose offers page is open (all sellers if unknown).
function drawWalk(view) {
  if (!walkHolder) return;
  const sellers = new Map();
  const rows = walkRowsToShow(view, pageTypeOf(activePage) === "seller-offers" ? activePage.seller : "");
  for (const row of rows) {
    if (!sellers.has(row.sellerName)) sellers.set(row.sellerName, []);
    sellers.get(row.sellerName).push(row);
  }
  const groups = [];
  for (const [name, list] of sellers) {
    const group = el("div", "step-walk-seller");
    group.appendChild(el("h3", "step-walk-name", `Add at ${name}`));
    const ul = el("ul", "step-walk-list");
    for (const row of list) {
      const parts = [`${row.quantity}× ${row.cardName}`, row.condition, row.foil ? "Foil" : "", row.unitPrice ? `€${row.unitPrice.toFixed(2)}` : "", `${row.addedQuantity || 0}/${row.quantity} in cart`].filter(Boolean);
      ul.appendChild(el("li", "", parts.join(" · ")));
    }
    group.appendChild(ul);
    groups.push(group);
  }
  walkHolder.replaceChildren(...groups);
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
    flowCartKey: flow.cartKey,
    wantsApplied: wantsApplied()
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
  cartReadAt = data.cartReadAt || null; restoringCart = true;
  flow = restoreFlow(data);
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
  if (data.wasOptimized && state.parsed?.sellerCount && state.shippingData) {
    runOptimizationPlaceholder();
  } else {
    state.optimizationStale = true;
  }
  return true;
}

// Test hook: the step the panel last drew as open.
export function openStepForTests() {
  return lastRendered;
}
