// Panel surface controller: derives the existing flow, routes app controls, and persists
// cart choices. Shell navigation is UI-only; reopened steps cannot mutate a confirmed plan.
import { state, elements, ui } from "./app-context.mjs?v=20261218a";
import { host, CONFIRMED_PLAN_KEY, SELLER_STOCK_SYNC_PROGRESS_MESSAGE, sellerStockChannelError } from "./host.mjs?v=20261221b";
import { initPanelCaptures } from "./panel-captures.mjs?v=20261222c";
import { CAPTURES_KEY } from "./page-captures.mjs?v=20261220a";
import { adoptedSellerStockRun, buildSellerStockPlan, deriveSellerStockSource } from "./seller-stock-sync.mjs?v=20261221c";
import { createStore } from "./store.mjs?v=20261222c";
import { detectPageType } from "./page-type.mjs?v=20261218a";
import { setMessage } from "./view-helpers.mjs?v=20261218a";
import { clearInput, importCartPayload, parseCurrentInput } from "./input-flow.mjs?v=20261218a";
import { runOptimizationPlaceholder } from "./optimize-run.mjs?v=20261221a";
import { buildOfferGroups } from "./offer-groups.mjs?v=20261221a";
import { buildCanonicalCartSnapshot, createCartFingerprint, stableStringify } from "./confirmed-plan.mjs?v=20261221a";
import {
  STEP_IDS,
  INITIAL_FLOW,
  cartKeyOf,
  describeSteps,
  flowForCart,
  primaryAction,
  isPlanCurrent,
  reduceFlow,
  sellerFromOffersUrl,
  pageTypeOf,
  summarizeConfirmedPlan,
  walkKeyOf,
  walkRowsToShow
} from "./panel-steps.mjs?v=20261222b";
import { initPanelTheme } from "./panel-theme.mjs?v=20261222a";
import { initPanelTooltip } from "./panel-tooltip.mjs?v=20261222a";
import { createStepViews } from "./panel-step-views.mjs?v=20261222a";
import { classifyCartRead } from "./panel-step-cart.mjs?v=20261222a";
import { initPanelWatchlist } from "./panel-watchlist.mjs?v=20261222a";
import { renderPanelHome, loadHomeData, HOME_STORAGE_KEYS } from "./panel-home.mjs?v=20261222c";

import { drawStepBar, drawActions, isEditableReopen, confirmPanelPlanClear } from "./panel-shell.mjs?v=20261222c";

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
const stepViews = createStepViews({
  context: () => ({ activePage, offerGroups: lastOfferGroups, accepted: flow.listsAccepted }),
  dispatchFlow: action => dispatchFlow(action), redraw: () => renderPanelSteps(), toast
});
let clearingPlan = false;
async function clearPanelPlan(step = null) {
  if (clearingPlan) return;
  clearingPlan = true;
  try {
    const stored = await host.storage.get([CONFIRMED_PLAN_KEY, ADD_PROGRESS_KEY]);
    if ((step || stored?.[CONFIRMED_PLAN_KEY] || stored?.[ADD_PROGRESS_KEY]) && !await confirmPanelPlanClear()) return;
    // Shared storage must succeed before the UI claims the plan is cleared.
    await host.storage.remove([CONFIRMED_PLAN_KEY, ADD_PROGRESS_KEY]);
    await store.clearPanelState();
    ++confirmToken; confirmedPlan = null; cartChangeWarning = false; stepViews.notice = null; lastSavedSignature = '';
    if (step) {
      flow = reduceFlow({ ...flow, walkDoneFor: '' }, { type: 'reopen', step, editable: true });
      ui.render(); schedulePanelPersist();
    } else {
      flow = reduceFlow(flow, { type: 'reset' });
      clearInput(); showPanelView('optimizer');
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
let cartChangeWarning = false;
let stockCaptureBusy = false;
let stockCaptureMessage = "";
let stockSyncBusy = false;
let stockSyncMessage = "";
let stockSyncPlan = null;
let stockSyncLock = null;
let stockSyncRunId = "";
let stockSyncTabId = null;
let stockSyncReached = false;
let stockSyncSavedSellerCount = 0;
let stockSyncPreviewPromise = null;
let confirmToken = 0;
let lastParsed = null;
let lastCartKey = "";
let lastOfferGroups = [];
let verifyBuiltFor = null;
let syncHolder = null;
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
  // Read the active run before subscribing, so a reopened panel can match its progress events.
  adoptSellerStockSyncLock(await host.getSellerStockSyncLock?.() || null);
  // The plan is confirmed by a button in the plan card, but the cart tab and other panels
  // write it too: follow the stored plan.
  globalThis.chrome?.storage?.onChanged?.addListener?.((changes, areaName) => {
    if (areaName === 'local' && HOME_STORAGE_KEYS.some(key => changes[key])) refreshHomeData();
    if (areaName === "local" && (changes?.[CONFIRMED_PLAN_KEY] || changes?.[ADD_PROGRESS_KEY])) refreshConfirmedPlan();
  });
  globalThis.chrome?.runtime?.onMessage?.addListener?.(onSellerStockSyncProgress);
  host.onSellerStockSyncLockChanged?.(() => {
    void host.getSellerStockSyncLock().then((lock) => { adoptSellerStockSyncLock(lock); routeSyncStatus(); });
  });
  globalThis.window?.addEventListener?.("kaikata-seller-stock-context-changed", () => { void refreshSellerStockPreview(); });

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
  await refreshSellerStockPreview();
  q("#panelHeader").setAttribute("aria-busy", "false");
  return true;
}

function adoptSellerStockSyncLock(lock) {
  stockSyncLock = lock;
  ({ runId: stockSyncRunId, tabId: stockSyncTabId } = adoptedSellerStockRun({
    lock, busy: stockSyncBusy, runId: stockSyncRunId, tabId: stockSyncTabId
  }));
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
  stockCaptureMessage = "";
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

export async function readCartFromActivePage() {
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

  syncHolder = el("div", "step-sync");
  walkHolder = el("div", "step-walk");
  verifyHolder = el("div", "step-verify");
  body("sync")?.appendChild(syncHolder);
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
  ui.render();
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
    confirmedPlan
  };
}

// A different cart (or none) starts the flow again and re-checks the stored plan against it.
function syncCartIdentity() {
  if (state.parsed === lastParsed) return;
  lastParsed = state.parsed;
  void refreshSellerStockPreview();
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
    if (key && !flow.cartKey && (flow.listsAccepted || flow.syncSkipped)) flow = { ...flow, cartKey: key };
    refreshConfirmedPlan();
  }
}

// The stored plan only counts while it was made for this very cart (same fingerprint as the
// one the confirm button computes).
export async function refreshConfirmedPlan() {
  if (!isPanel() || !host.storage) return;
  const token = ++confirmToken;
  let summary = null;
  try {
    const stored = await host.storage.get([CONFIRMED_PLAN_KEY, ADD_PROGRESS_KEY]);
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
  if (JSON.stringify(summary) === JSON.stringify(confirmedPlan)) return;
  if (summary && summary.sessionId !== confirmedPlan?.sessionId) cartChangeWarning = false;
  confirmedPlan = summary;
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
  routeSyncStatus();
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

// The primary buttons drive the app's own controls; nothing is re-implemented here.
function performPrimary(stepId) {
  const action = primaryAction(stepId, stepView(), activePage).action;
  flow = reduceFlow(flow, { type: "close-reopened" });
  switch (action) {
    case "accept-lists":
      dispatchFlow({ type: "accept-lists", cartKey: lastCartKey });
      return;
    case "skip-sync":
      dispatchFlow({ type: "skip-sync" });
      return;
    case "walk-done":
      dispatchFlow({ type: "walk-done", walkKey: walkKeyOf(confirmedPlan) });
      // Verify is checked on the cart: open it unless the cart tab is already the active one.
      if (pageTypeOf(activePage) !== "cart" && state.cardmarketCartUrl) {
        window.open(state.cardmarketCartUrl, "_blank", "noopener,noreferrer");
      }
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
      if (state.cardmarketCartUrl) window.open(state.cardmarketCartUrl, "_blank", "noopener,noreferrer");
      return;
    default:
      ui.render();
  }
}

// Sync card: the wants-stock status the review area renders moves here. Keeps the last one if
// the review area was not re-rendered since.
function routeSyncStatus() {
  if (!syncHolder) return;
  const fresh = [...(elements.desiredCardsReview?.querySelectorAll(".candidate-status") || [])];
  const status = fresh.length ? fresh : [...syncHolder.querySelectorAll(".candidate-status")];
  const nodes = status.length ? status : [el("p", "step-hint", "Use one bounded stock check from any open Cardmarket tab, or continue without new captures.")];
  if (stockSyncPlan) {
    const preview = stockSyncPreviewText(stockSyncPlan);
    if (preview) nodes.push(el("p", "step-hint", preview));
  }
  if (stockSyncPlan) {
    if (!stockSyncLock && !stockSyncBusy) nodes.push(el("p", "step-hint", "Keep this Cardmarket tab open; use another tab meanwhile."));
    const running = Boolean(stockSyncLock || stockSyncBusy);
    const check = el("button", "btn btn-outline-primary", running ? "Stop" : "Check seller stock");
    check.type = "button";
    check.disabled = running ? !(stockSyncLock?.tabId != null || stockSyncTabId != null) : (!stockSyncPlan?.canRun || !isCardmarketUrl(activePage.url));
    check.addEventListener("click", () => running ? cancelSellerStockSync() : runSellerStockSync());
    if (running) nodes.push(el("p", "step-hint", "Stock check running"));
    nodes.push(check);
  }
  if (activePage.type === "seller-offers" && /[?&]idWantslist=\d+/i.test(activePage.url)) {
    for (const [mode, label] of [["full", "Load this seller's stock"], ["page", "Capture this page only"]]) {
      const button = el("button", "btn btn-outline-primary", label);
      button.type = "button";
      button.disabled = stockCaptureBusy;
      button.addEventListener("click", () => captureStock(mode));
      nodes.push(button);
    }
  }
  if (stockSyncMessage) nodes.push(el("p", "step-hint", stockSyncMessage));
  if (stockCaptureMessage) nodes.push(el("p", "step-hint", stockCaptureMessage));
  syncHolder.replaceChildren(...nodes);
}

let stockSyncSourceContext = null;
let stockSyncPreviewAgain = false;

async function refreshSellerStockPreview() {
  if (!isPanel() || !host.storage) return null;
  if (stockSyncPreviewPromise) {
    stockSyncPreviewAgain = true;
    return stockSyncPreviewPromise;
  }
  stockSyncPreviewPromise = (async () => {
    let stored = {};
    try { stored = await host.storage.get(CAPTURES_KEY); } catch { /* The review area reports storage errors. */ }
    adoptSellerStockSyncLock(await host.getSellerStockSyncLock?.() || null);
    const captureState = stored?.[CAPTURES_KEY] || {};
    const wantsListId = String(captureState.selectedListId || "");
    const derived = deriveSellerStockSource({
      parsedSellers: state.parsed?.sellers || [],
      parsedSource: state.parsed?.source || "",
      wizardCapture: captureState.wizard || null
    });
    let cached = [];
    if (wantsListId) {
      try {
        const response = await host.getCandidates({ wantsListIds: [wantsListId] });
        if (response?.ok) cached = response.sellers || [];
      } catch { /* New captures can still run; the content script rechecks its cache. */ }
    }
    stockSyncSourceContext = derived;
    stockSyncPlan = buildSellerStockPlan({
      sellers: derived.sellers,
      source: derived.source,
      wantsListId,
      captures: cached,
      missingSellerCount: derived.missingSellerCount
    });
    routeSyncStatus();
    return stockSyncPlan;
  })();
  try { return await stockSyncPreviewPromise; }
  finally {
    stockSyncPreviewPromise = null;
    if (stockSyncPreviewAgain) {
      stockSyncPreviewAgain = false;
      void refreshSellerStockPreview();
    }
  }
}

function stockSyncPreviewText(plan) {
  const missing = plan.missingSellerNames
    ? ` · ${plan.missingSellerNames} seller name${plan.missingSellerNames === 1 ? "" : "s"} unavailable, skipped`
    : "";
  if (!plan.wantsListId) return "Select a Wants list above before checking seller stock.";
  if (!plan.sellerCount && stockSyncSourceContext?.staleWizard) return "The saved Wizard result is older than 24 hours. Re-read it before checking its sellers.";
  if (!plan.sellerCount) return `Read a cart or Wizard result with seller names before checking stock.${missing}`;
  if (!plan.targets.length) return `${plan.sellerCount} sellers from ${plan.source || "the current input"}; all have fresh captures, which will be reused by the optimizer.${missing}`;
  return `${plan.sellerCount} sellers from ${plan.source || "the current input"} · ${plan.cachedCount} fresh captures reused · up to ${plan.pageBudget} page requests (${plan.minPages} minimum) · ${plan.estimatedDuration}, plus page load time.${missing}`;
}

function isCardmarketUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && /(^|\.)cardmarket\.com$/i.test(url.hostname);
  } catch { return false; }
}

let stockSyncSequence = 0;
async function runSellerStockSync() {
  if (stockSyncBusy) return;
  const plan = await refreshSellerStockPreview();
  if (!plan?.canRun) {
    stockSyncMessage = plan?.sellerCount
      ? "All seller stock for this Wants list is fresh and will be reused."
      : "Choose a Wants list and read a cart or Wizard result with seller names first.";
    routeSyncStatus();
    return;
  }
  const page = await host.getActivePage();
  if (!isCardmarketUrl(page.url)) {
    stockSyncMessage = "Open any Cardmarket tab, then check seller stock.";
    routeSyncStatus();
    return;
  }
  stockSyncBusy = true;
  stockSyncReached = false;
  stockSyncSavedSellerCount = 0;
  stockSyncRunId = `stock-${Date.now()}-${++stockSyncSequence}`;
  stockSyncTabId = page.tabId;
  stockSyncMessage = `Starting a stock check for ${plan.targets.length} seller(s)…`;
  routeSyncStatus();
  const runId = stockSyncRunId;
  try {
    const result = await host.runSellerStockSync({ page, runId, targets: plan.targets, maxPages: plan.pageBudget });
    if (!result?.ok) {
      stockSyncMessage = result?.code === "no-script"
        ? sellerStockChannelError({ reached: stockSyncReached, savedSellerCount: stockSyncSavedSellerCount })
        : (result?.error || "Could not check seller stock.");
    } else {
      const saved = `${result.offersSaved || 0} validated offer(s) from ${result.completedSellers || 0} seller(s)`;
      const reused = result.cachedSellers ? ` · reused ${result.cachedSellers} fresh capture(s)` : "";
      const pages = ` · ${result.pagesFetched || 0}/${result.pageBudget || plan.pageBudget} pages`;
      stockSyncMessage = result.stoppedReason
        ? `${result.cancelled ? "Stopped" : "Partial results kept"}: ${result.stoppedReason} ${saved}${reused}${pages}.`
        : `Stock check finished: ${saved}${reused}${pages}.`;
    }
  } catch (error) {
    stockSyncMessage = stockSyncReached
      ? sellerStockChannelError({ reached: true, savedSellerCount: stockSyncSavedSellerCount })
      : (error?.message || "Seller stock check failed.");
  } finally {
    stockSyncBusy = false;
    stockSyncRunId = "";
    stockSyncTabId = null;
    stockSyncReached = false;
    stockSyncSavedSellerCount = 0;
    routeSyncStatus();
    await refreshSellerStockPreview();
  }
}

async function cancelSellerStockSync() {
  const runId = stockSyncLock?.runId || stockSyncRunId;
  const tabId = stockSyncLock?.tabId ?? stockSyncTabId;
  if (!runId || tabId == null) return;
  stockSyncMessage = "Stopping the run and keeping any offers already captured…";
  routeSyncStatus();
  await host.cancelSellerStockSync({ tabId, runId });
}

function onSellerStockSyncProgress(message) {
  if (message?.type !== SELLER_STOCK_SYNC_PROGRESS_MESSAGE || message.runId !== stockSyncRunId) return false;
  const progress = message.progress || {};
  if (progress.phase === "started") stockSyncReached = true;
  if (Number.isFinite(progress.savedSellerCount)) stockSyncSavedSellerCount = progress.savedSellerCount;
  if (progress.phase === "waiting" || progress.phase === "waiting-page") {
    stockSyncMessage = `Waiting ${Math.ceil((progress.waitingMs || 0) / 1000)} s before ${progress.sellerName || "the next page"}…`;
  } else if (progress.phase === "page") {
    stockSyncMessage = `Checking ${progress.sellerName} · page ${progress.page || 1}${progress.sellerPages ? ` of ${progress.sellerPages}` : ""} · ${progress.pagesFetched || 0}/${progress.pageBudget || 40} pages · ${progress.offersSaved || 0} offers found.`;
  } else if (progress.phase === "seller-complete") {
    stockSyncMessage = `${progress.sellerName}: ${progress.offersSaved || 0} offers retained · ${progress.pagesFetched || 0}/${progress.pageBudget || 40} pages used.`;
  }
  routeSyncStatus();
  return false;
}

async function captureStock(mode) {
  if (stockCaptureBusy) return;
  stockCaptureBusy = true;
  stockCaptureMessage = mode === "full" ? "Loading seller stock…" : "Reading this page…";
  routeSyncStatus();
  const result = await host.captureActiveSellerStock(mode);
  stockCaptureBusy = false;
  stockCaptureMessage = result?.ok
    ? `Loaded ${result.offerCount} offers from ${result.sellerName}${result.stoppedReason ? ` · Stopped: ${result.stoppedReason}` : ""}.`
    : result?.error || "Could not read seller stock.";
  routeSyncStatus();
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
  // A save from before the step flow that had reached a plan is past lists and seller stock.
  const legacyPast = data.listsAccepted === undefined && data.wasOptimized === true;
  flow = {
    ...INITIAL_FLOW,
    listsAccepted: data.listsAccepted === true || legacyPast,
    syncSkipped: data.syncSkipped === true || legacyPast,
    walkDoneFor: typeof data.walkDoneFor === "string" ? data.walkDoneFor : "",
    cartKey: typeof data.flowCartKey === "string" ? data.flowCartKey : "",
    open: STEP_IDS.includes(data.openStep) ? data.openStep : null,
    editable: data.openStep === "cart" && data.listsAccepted !== true
  };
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
