// Panel surface controller: derives the existing flow, routes app controls, and persists
// cart choices. Shell navigation is UI-only; reopened steps cannot mutate a confirmed plan.
import { state, elements, ui } from "./app-context.mjs?v=20270101a1";
import { host, ADD_PROGRESS_KEY, CONFIRMED_PLAN_KEY, CHECK_PROGRESS_KEY } from "./host.mjs?v=20270101a1";
import { initPanelCaptures } from "./panel-captures.mjs?v=20270101a1";
import { createSaver, createStore } from "./store.mjs?v=20270101a1";
import { detectPageType, englishUrl } from "./page-type.mjs?v=20270101a1";
import { clearInput, importCartPayload, parseCurrentInput } from "./input-flow.mjs?v=20270101a1";
import { runPlan } from "./optimize-run.mjs?v=20270101a1";
import { buildOfferGroups, unresolvedOfferRows } from "./offer-groups.mjs?v=20270101a1";
import { lastInputs, loadCandidatesFromExtension, planHold, setPlanCartOnly, setPlanHold, stockCaptures } from "./candidates-flow.mjs?v=20270101a1";
import { captureNotes } from "./candidate-impact.mjs?v=20270101a1";
import { createStockStep } from "./panel-step-stock.mjs?v=20270101a1";
import { buildCanonicalCartSnapshot, createCartFingerprint, stableStringify } from "./confirmed-plan.mjs?v=20270101a1";
import {
  STEP_IDS,
  INITIAL_FLOW,
  cartKeyOf,
  checkPhase,
  describeSteps,
  flowForCart,
  isCartOnly,
  isPlanCurrent,
  isPlanDone,
  isWalkDone,
  reduceFlow,
  restoreFlow,
  sellerFromOffersUrl,
  summarizeConfirmedPlan,
  walkKeyOf
} from "./panel-steps.mjs?v=20270101a1";
import { cartRecord, correctedAdditions, planProgress } from "./plan-progress.mjs?v=20270101a1";
import { CLEARLY_DEARER, dearerParcels, realParcels } from "./plan-parcels.mjs?v=20270101a1";
import { buildHold, lessWanted, planBase } from "./plan-hold.mjs?v=20270101a1";
import { alertBox, button, cardmarketUrl, icon, panelMoney, showToast as toast } from "./panel-view.mjs?v=20270101a1";
import { needBox, openedLines } from "./panel-box.mjs?v=20270101a1";
import { initPanelTheme } from "./panel-theme.mjs?v=20270101a1";
import { initCardPictures } from "./panel-card-picture.mjs?v=20270101e1";
import { initPanelTooltip } from "./panel-tooltip.mjs?v=20270101a1";
import { announce, focusHeading, initAnnouncer, leaveHidden } from "./panel-a11y.mjs";
import { createStepViews } from "./panel-step-views.mjs?v=20270101a1";
import { classifyCartRead } from "./panel-step-cart.mjs?v=20270101a1";
import { buildShippingIndex } from "./parser.mjs?v=20270101a1";
import { initPanelWatchlist, watchPrefill } from "./panel-watchlist.mjs?v=20270101f1";
import { initPriceGuide } from "./panel-price-guide.mjs?v=20270101f1";
import { lookupFor } from "./panel-price-model.mjs?v=20270101f1";
import { GUIDE_CHANGED_KEY, createGuideStore } from "./guide-store.mjs";
import { createPriceHistory } from "./price-history.mjs";
import { initDecks } from "./panel-decks.mjs";
import { renderPanelHome, loadHomeData, HOME_STORAGE_KEYS } from "./panel-home.mjs?v=20270101e1";

import { drawStepBar, drawActions, isEditableReopen, confirmPanelPlanClear } from "./panel-shell.mjs?v=20270101a1";

let stockLoaded = false; // the stock and the wants list are back after the start
let homeVisible = true, watchSummary = {}, guideMeta, cartReadAt = null, restoringCart = false;
function openFromHome(id) { showPanelView(id); focusHeading(); }
function showPanelView(id) {
  if (id !== 'watchlist') watchlist?.dropForm();
  if (id === 'guide') { priceGuide?.openStart(); return; }
  if (id === 'decks') { decks?.open(); return; }
  homeVisible = id === 'home';
  q('#panelHome').classList.toggle('hidden', !homeVisible);
  if (homeVisible) { q('#optimizerView').classList.add('hidden'); q('#watchlistView').classList.add('hidden'); hideGuide(); }
  else {
    q('#watchlistView').classList.toggle('hidden', id !== 'watchlist');
    q('#optimizerView').classList.toggle('hidden', id === 'watchlist');
    hideGuide();
  }
  renderPanelSteps();
}
// The Price Guide is a view of its own; the other views hide while it is up.
// So are the decks.
function showOwnView(own) {
  homeVisible = false;
  if (own !== '#guideView') priceGuide?.hide(); else decks?.hide();
  for (const id of ['#panelHome', '#optimizerView', '#watchlistView', '#guideView', '#decksView']) q(id).classList.toggle('hidden', id !== own);
  drawHeader();
}
function hideGuide() {
  for (const id of ['#guideView', '#decksView']) q(id).classList.add('hidden');
  priceGuide?.hide(); decks?.hide();
}
function showWatchlistView() {
  hideGuide();
  q('#watchlistView').classList.remove('hidden');
}
// The price view reaches the watch form on the Watchlist and comes back.
function openWatchForm(prefill, done) {
  showWatchlistView();
  watchlist.openForm(prefill, done);
}
let watchScroll = 0;
function openPricesFromWatch(entry) {
  watchScroll = window.scrollY;
  return priceGuide?.openScope(entry, () => { showWatchlistView(); window.scrollTo(0, watchScroll); q(`[data-key="prices-${CSS.escape(entry.id)}"]`)?.focus({ preventScroll: true }); }) ?? false;
}
// A version named under a card of the plan: its prices, and Back returns to the plan.
function openVersion({ idProduct, foil, cardName }) {
  const metacardId = guideMeta && lookupFor(guideMeta)?.productFor(idProduct)?.idMetacard;
  if (!metacardId) return toast('No daily prices for this version.');
  const scroll = window.scrollY;
  priceGuide?.openCard({ metacardId, name: cardName, scope: String(idProduct), finish: foil ? 'foil' : 'nonfoil' }, () => {
    hideGuide();
    q('#optimizerView').classList.remove('hidden');
    renderPanelSteps();
    focusHeading();
    window.scrollTo(0, scroll);
  });
}
const seenSetNames = () => {
  const lookup = guideMeta && lookupFor(guideMeta), names = new Map();
  const captures = stepViews.captures?.view;
  for (const item of [...(captures?.lists || []).flatMap(list => list.capture?.data.wants || []), ...(captures?.wizard?.data.sellers || []).flatMap(seller => seller.articles || [])]) {
    const set = lookup?.productFor(item.idProduct)?.idExpansion;
    if (item.expansion && set != null) names.set(set, item.expansion);
  }
  return names;
};
const cartCardNames = () => (state.parsed?.sellers || []).flatMap(seller => seller.items.map(item => item.cardName));
// The stored price guide has several MB: read once, and again only when another day was stored.
let guideRead = null;
function readGuide() {
  const mine = guideRead = createGuideStore({ storage: host.storage }).load().then(
    guide => { if (mine === guideRead) guideMeta = guide; },
    error => { guideMeta ??= null; console.warn("[KAIKATA] The stored prices could not be read.", error?.message); });
  return mine;
}
// The shipping table is loaded before the panel starts.
let shippingIndex = null;
const shippingTable = () => (shippingIndex ||= state.shippingData && buildShippingIndex(state.shippingData));
async function refreshHomeData() {
  await (guideRead || readGuide());
  try {
    const data = await loadHomeData(host.storage, guideMeta, Date.now(), shippingTable());
    ({ watchSummary } = data);
    watchlist?.update({ guide: guideMeta, entries: data.entries, alerts: data.alerts, readings: data.readings, home: data.home });
    priceGuide?.update({ guide: guideMeta, entries: data.entries });
    decks?.update(guideMeta);
  } catch (error) {
    watchSummary = { failed: true };
    watchlist?.update({ guide: guideMeta, error: `Your saved watchlist could not be read: ${error.message}` });
  }
  renderPanelSteps();
  pricesOpened();
}
// The public price files, the one thing that loads without a press (price-history.mjs decides what is due).
let prices = null;
const pricesOpened = () => prices?.open({ view: ['#watchlistView', '#guideView', '#decksView'].some(id => !q(id).classList.contains('hidden')), guide: guideMeta });
let savedWants, watchlist = null, priceGuide = null, decks = null;
const stock = createStockStep({
  host, dispatchFlow: action => dispatchFlow(action), redraw: () => renderPanelSteps(),
  read: () => ({
    parsed: state.parsed, phase: checkPhase(flow), captures: stockCaptures(), activePage,
    storageError: stepViews.captures?.view.saveError || "", excludedNote: captureNotes({ excluded: state.candidateExcluded }).excludedLine
  }),
  loadStock: () => loadCandidatesFromExtension(),
  topSellers: (listId, captures) => stepViews.captures?.topSellers(listId, captures) || null, readTopSellers: listId => stepViews.captures.readTopSellers(listId)
});
// Everything a plan depends on besides the captures. The review edits these objects in place.
let demandGroups = null, demandRevision = 0;
function planInputs() {
  const sellers = state.parsed?.sellers || [];
  if (demandGroups !== state.activeDemandGroups) { demandGroups = state.activeDemandGroups; demandRevision += 1; }
  return JSON.stringify([demandRevision, state.desiredQuantityByCard, state.variantPreferences, sellers.map(seller => [seller.sellerCountry, seller.shippingCostOverride]), state.candidateSignature, state.cardPages.map(page => page.capturedAt), checkPhase(flow), planHold()?.at]);
}
const stepViews = createStepViews({
  context: () => {
    const view = stepView(), missing = unresolvedOfferRows(state.parsed?.sellers || []);
    return {
      guide: guideMeta, activePage, cartReadAt, offerGroups: lastOfferGroups, accepted: flow.listsAccepted, confirmedPlan, storedPlan, progress: view.progress, planCurrent: isPlanCurrent(view),
      finished: isPlanDone(view), declared: isWalkDone(view), checked: checkRecord?.status === "ok" && checkRecord.carried !== true, planBusy: preparing, stockLoaded, parcels: dearerParcels(realParcels(storedPlan, checkRecord)), parcelsRead: realParcels(storedPlan, checkRecord).length,
      planBlocked: missing.length ? `The ${missing.map(row => `${row.field} of ${row.context}`).join(', ')} could not be read. Read your cart again.` : ''
    };
  },
  dispatchFlow: action => dispatchFlow(action), redraw: () => { renderPanelSteps(); schedulePanelPersist(); }, toast, stock, host,
  controls: {
    // A swap in a confirmed plan asks like "Change and re-plan". With cards in the cart there is a new run first.
    release: async () => {
      if (!await clearPanelPlan('plan')) return false;
      if (!state.optimizationResult || state.optimizationStale) await preparePlan(true);
      return true;
    },
    openVersion: version => openVersion(version),
    makePlan: () => dispatchFlow({ type: 'accept-lists', cartKey: lastCartKey }),
    // Reading needs the cart page in front; on any other page the press does nothing.
    readCart: () => (activePage.type === 'cart' ? readCartFromActivePage() : null),
    cartUrl: () => cartUrl(), settlePlan: async () => { if (!state.optimizationResult || state.optimizationStale) await preparePlan(); await choicesReady(); }, checkCart: () => checkCart(), tookCheck: progress => { checkRecord = progress; renderPanelSteps(); }, planOpenCart: () => planOpenCart(), planWithout: (row, why) => planWithout(row, why), buyWithout: row => buyWithout(row), planWithRealCosts: () => planWithRealCosts(), preparePlan: force => preparePlan(force),
    edit: async (step, options) => {
      if (!isPlanCurrent(stepView())) openPanelStepForEditing(step);
      else if (!await clearPanelPlan(step)) return;
      if (options?.listOpen) stepViews.openList();
    },
    planConfirmed: base => { boughtBase = base; dispatchFlow({ type: 'close-reopened' }); },
    planDone: () => dispatchFlow({ type: 'plan-done', walkKey: walkKeyOf(confirmedPlan) })
  }
});
// Once the seller check ended or was skipped, Plan always shows a plan: it is prepared when the user
// gets there, and again after a reload or a change, but not while sellers are being read (every one of
// them would start it again). One failed run is not repeated for the same inputs.
let preparing = false, preparation = null, failedInputs = '';
// Resolves when the plan is there, also one that is already being prepared.
const preparePlan = force => (preparing ? preparation : (preparation = prepareNow(force)));
async function prepareNow(force = false) {
  const inputs = planInputs(), check = stock.model();
  if (check.phase === 'before' || check.running || check.ending || !state.shippingData || (!force && inputs === failedInputs) || unresolvedOfferRows(state.parsed?.sellers || []).length) return;
  preparing = true;
  try {
    await runPlan();
  } catch (error) { console.warn('[KAIKATA] Could not prepare the plan.', error); }
  preparing = false;
  failedInputs = state.optimizationResult && !state.optimizationStale ? '' : inputs;
  renderPanelSteps();
}
// ── planning again while part of a plan is in the cart (plan-hold.mjs) ──
let boughtBase = null; // planBase() of the confirmed plan
const baseOfPlan = () => (boughtBase?.sessionId === storedPlan?.optimizationSessionId ? boughtBase
  : storedPlan && isPlanCurrent(stepView()) ? planBase(storedPlan.optimizationSessionId, state.optimizationResult, lastInputs()) : null);
function holdFor(options) {
  const progress = applyProgress();
  if (progress?.state !== 'open' && progress?.state !== 'done') return null;
  const base = baseOfPlan();
  return base && buildHold({ plan: storedPlan, progress, base, previous: planHold(), ...options });
}
const planCopies = hold => Boolean(hold?.kept.length);
// The plan on screen is not the stored one any more, because its stock is gone or read again (a day later): the
// next one keeps what is in the cart. A chosen plan that is still being looked up says nothing yet.
let keptFor = '';
function keepCartCopies() {
  if (!storedPlan || preparing || !state.optimizationResult || state.optimizationStale || stepViews.choices.pending() || isPlanCurrent(stepView())) return;
  const hold = holdFor({ all: storedPlan.source === 'wizard-capture' }), key = JSON.stringify([storedPlan.optimizationSessionId, hold?.kept, hold?.inCart, hold?.added]);
  if (!planCopies(hold) || key === keptFor) return;
  keptFor = key; setPlanHold(hold);
}
// The offer of this plan row was sold or got dearer: everything in the cart stays, the open cards are planned
// again. The hold is saved first, so a closed panel never forgets what is in the cart.
async function planWithout(row, why) {
  const { cardName, sellerIndex, sellerDisplayName } = storedPlan?.rows[row] || {}, hold = cardName && holdFor({ without: row, why });
  if (!hold) { toast('This offer could not be left out. Read your cart, then plan again.'); return; }
  if (!await planAnew(hold)) return;
  const next = (state.optimizationResult?.selectedOffers || []).find(offer => offer.cardName === cardName && offer.sellerIndex !== sellerIndex);
  toast(next ? `${cardName} now comes from ${next.sellerName || 'another seller'}` : `${cardName} from ${sellerDisplayName} is left out`);
}
// The user no longer wants the copies of this plan row that are not in the cart yet: they leave the wanted copies,
// everything in the cart stays. The new plan is shown before anything is added.
async function buyWithout(row) {
  const planned = storedPlan?.rows[row], open = applyProgress()?.rows[row]?.missing || 0, base = baseOfPlan(), before = { ...state.desiredQuantityByCard };
  const changed = base && open ? lessWanted({ base, row: planned, copies: open, wanted: before, groups: lastOfferGroups }) : null;
  if (!changed) { toast('This card could not be left out. Go back to Cart and set it to 0 there.'); return; }
  const hold = holdFor({});
  state.desiredQuantityByCard = changed;
  if (!await planAnew(hold)) { state.desiredQuantityByCard = before; return; }
  toast(`Your plan is now without ${planned.cardName}`);
}
// Gives up the confirmed plan for one with this hold. False when it could not be stored.
async function planAnew(hold) {
  setPlanHold(hold);
  try { await savePanelState(); await host.storage.remove(PLAN_KEYS); }
  catch { toast('The plan could not be changed. Try again.'); return false; }
  forgetPlan();
  dispatchFlow({ type: 'close-reopened' });
  await planAgainWith(hold);
  return true;
}
async function planAgainWith(hold) {
  setPlanHold(hold);
  await preparePlan(true);
  await choicesReady(); // the number of shipments and the offers the user chose still count
  return state.optimizationResult;
}
// A parcel costs more in the cart than planned: plan again with its real price. First with every card in the cart
// where it is, then with those of that parcel free to move, which must be clearly cheaper to count.
async function planWithRealCosts() {
  const parcels = realParcels(storedPlan, checkRecord), dearer = dearerParcels(parcels).map(one => one.sellerName);
  const stay = dearer.length && holdFor({ parcels }), move = stay && holdFor({ parcels, free: dearer });
  if (!stay) { toast('The real price could not be used. Read your cart, then plan again.'); return; }
  if (!await planAnew(stay)) return;
  const kept = state.optimizationResult, moved = await planAgainWith(move);
  const saved = moved && !moved.totalIncomplete && kept ? kept.selectedTotal - moved.selectedTotal : 0;
  if (saved > CLEARLY_DEARER) toast(`Buying cards of ${dearer.join(' and ')} elsewhere is ${panelMoney(saved)} cheaper`);
  else { await planAgainWith(stay); toast('The plan counts the real shipping now. Nothing else is clearly cheaper'); }
  await savePanelState().catch(() => schedulePanelPersist());
}
let waitingForChoices = [];
const choicesReady = () => new Promise(resolve => { waitingForChoices.push(resolve); renderPanelSteps(); });
function forgetPlan() {
  ++confirmToken; confirmedPlan = null; storedPlan = null; checkRecord = null; addProgress = null; planStored = false;
  cartChangeWarning = false; stepViews.notice = null; stepViews.search.clear();
}

let clearingPlan = false;
// step: reopen it for editing. payload: a cart that was just read and starts a new plan.
async function clearPanelPlan(step = null, payload = null) {
  if (clearingPlan) return false;
  clearingPlan = true;
  try {
    const stored = await host.storage.get(PLAN_KEYS);
    if ((step || payload || PLAN_KEYS.some(key => stored?.[key])) && !await confirmPanelPlanClear()) return false;
    // A changed plan keeps the cards the old one already put into the cart.
    const hold = step && storedPlan ? holdFor({ all: storedPlan.source === 'wizard-capture' }) : null;
    if (planCopies(hold)) { setPlanHold(hold); await savePanelState(); }
    // Shared storage must succeed before the UI claims the plan is cleared.
    await host.storage.remove(PLAN_KEYS);
    if (!step) await store.clearPanelState();
    forgetPlan(); lastSavedSignature = '';
    if (step) {
      flow = reduceFlow({ ...flow, walkDoneFor: '', planDoneFor: '' }, { type: 'reopen', step, editable: true });
      ui.render(); schedulePanelPersist();
    } else {
      flow = reduceFlow(flow, { type: 'reset' }); setPlanHold(null); boughtBase = null;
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
// Everything stored for one confirmed plan: cleared together.
const PLAN_KEYS = [CONFIRMED_PLAN_KEY, ADD_PROGRESS_KEY, CHECK_PROGRESS_KEY];

let store = null;
let persistEnabled = false;
const saver = createSaver(() => persistPanelState(), PERSIST_DELAY_MS);
let lastSavedSignature = "";

// Step flow (UI only; see src/panel-steps.mjs).
let stepsActive = false;
let flow = { ...INITIAL_FLOW };
let activePage = { type: "other", seller: "", url: "" };
let activePageKnown = false;
let confirmedPlan = null; // summarizeConfirmedPlan() of the stored plan, if it fits the cart
let storedPlan = null; // that plan itself
let planStored = false; // anything of a plan is stored, whether it fits the cart or not
let checkRecord = null; // what the cart page last held, and
let addProgress = null; // what the seller pages saw reach the cart; together: cartRecord()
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
  host.onActivePageChanged(refreshActivePage);
  buildStepFlow();
  q('#panelHeader').classList.remove('hidden');
  await initPanelTheme({ store, button: q('#panelThemeButton'), onError: toast, drawIcon: name => q('#panelThemeButton').replaceChildren(icon(name)) });
  initPanelTooltip();
  initAnnouncer();
  for (const [id, name] of [['#panelGoHome', 'home'], ['#panelReset', 'restart'], ['#panelBack', 'left']]) q(id).prepend(icon(name));
  q('#panelGoHome').addEventListener('click', () => { showPanelView('home'); announce('Home'); });
  q('#panelReset').addEventListener('click', () => clearPanelPlan());
  q('#panelReturn').addEventListener('click', () => dispatchFlow({ type: 'close-reopened' }));
  q('#panelBack').addEventListener('click', () => {
    const previous = STEP_IDS[STEP_IDS.indexOf(lastRendered) - 1];
    if (previous) openPanelStepForEditing(previous);
  });
  q('#panelPrimary').addEventListener('click', () => {
    if (flow.open && !isEditableReopen(stepView()) && flow.open !== describeSteps(stepView(), activePage).find(step => step.status === 'current').id) dispatchFlow({ type: 'close-reopened' });
    else if (stepViews.primary) stepViews.run(stepViews.primary.action, stepViews.primary);
  });
  // The price view reaches the Watchlist without showPanelView.
  new MutationObserver(() => {
    if (!q('#watchlistView').classList.contains('hidden')) { homeVisible = false; q('#panelHome').classList.add('hidden'); hideGuide(); pricesOpened(); }
    drawHeader();
  }).observe(q('#watchlistView'), { attributes: true, attributeFilter: ['class'] });
  // A cart that was just read opens the optimizer over the Price Guide.
  new MutationObserver(() => { if (!q('#optimizerView').classList.contains('hidden')) hideGuide(); })
    .observe(q('#optimizerView'), { attributes: true, attributeFilter: ['class'] });
  await stock.init();
  await stepViews.cards.init();
  // The plan is confirmed by a button in the plan card, but the cart tab and other panels
  // write it too: follow the stored plan.
  globalThis.chrome?.storage?.onChanged?.addListener?.((changes, areaName) => {
    if (areaName === 'local' && changes[GUIDE_CHANGED_KEY]) readGuide();
    if (areaName === 'local' && [GUIDE_CHANGED_KEY, ...HOME_STORAGE_KEYS].some(key => changes[key])) refreshHomeData();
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
  prices = createPriceHistory({ storage: host.storage });
  const pictures = initCardPictures({ storage: host.storage });
  watchlist = initPanelWatchlist({ host, prices, view: q('#watchlistView'), toast, pictures, captures: () => stepViews.captures?.view, refresh: refreshHomeData, openPrices: openPricesFromWatch, records: shippingTable, onHistory: () => { if (homeVisible) renderPanelSteps(); } });
  priceGuide = initPriceGuide({ host, prices, view: q('#guideView'), toast, pictures, setNames: seenSetNames, cartNames: cartCardNames, shippingRecords: shippingTable, captures: () => stepViews.captures?.view, wantsAddress: id => cardmarketUrl(id ? `Wants/${id}` : 'Wants', activePage.url, state.cardmarketCartUrl), openWatch: openWatchForm, leave: back => back(), show: () => showOwnView('#guideView') });
  decks = initDecks({ host, prices, view: q('#decksView'), toast, openCard: (...card) => priceGuide.openCard(...card), openWatch: openWatchForm, show: () => showOwnView('#decksView'), wantsAddress: () => cardmarketUrl('Wants', activePage.url, state.cardmarketCartUrl), changed: () => { if (homeVisible) renderPanelSteps(); }, redrawCard: () => priceGuide.redraw() });
  await initPanelCaptures(host, { saved: savedWants, mayUseList: () => !flow.listsAccepted, onChange: api => { stepViews.captures = api; watchlist?.redraw(); priceGuide?.redraw(); renderPanelSteps(); schedulePanelPersist(); } });
  await refreshHomeData();
  await stock.refresh();
  stockLoaded = true;
  renderPanelSteps();
  // The two buttons on Cardmarket: what they handed over before the panel was open, and from now on.
  host.onIncomingCart(takeCart);
  host.onWatchIntent(takeWatch);
  await takeCart();
  await takeWatch();
  q("#panelHeader").setAttribute("aria-busy", "false");
  return true;
}

// "Transfer to KAIKATA": the cart counts like one read with "Read my cart".
async function takeCart() {
  const payload = await host.loadIncomingCart();
  if (!payload) return;
  await refreshConfirmedPlan();
  showPanelView('optimizer');
  await useCart(payload);
}

async function takeWatch() {
  const prefill = watchPrefill(await host.loadWatchIntent());
  if (!prefill) return;
  showPanelView('watchlist');
  watchlist.openForm(prefill);
}

export async function refreshActivePage() {
  if (!isPanel()) return;
  const page = await host.getActivePage();
  const info = detectPageType(page.url);
  // Navigating is a choice of its own: a step the user reopened gives way to the page.
  if (stepsActive && activePageKnown && info.type !== activePage.type) flow = reduceFlow(flow, { type: "page-type-change" });
  if (page.url !== activePage.url && !stepViews.notice?.stays) stepViews.notice = null;
  activePageKnown = true;
  activePage = { type: info.type, seller: info.type === "seller-offers" ? sellerFromOffersUrl(page.url) : "", url: page.url };
  stock.pageChanged();
  if (elements.panelPageType) {
    elements.panelPageType.textContent = info.type === 'wizard' ? 'Wizard' : info.label;
    elements.panelPageType.closest('.page-chip')?.classList.toggle('off', info.type === 'other');
  }
  renderPanelSteps();
  return info;
}

// Apply: the cart page compares its rows with the confirmed plan. Never an import.
async function checkCart() {
  const result = await stepViews.whileReading(() => host.checkActiveCart(storedPlan));
  if (!result) return null;
  if (result.ok) checkRecord = result.progress;
  else if (result.code !== "language") stepViews.notice = { tone: "danger", text: result.code === "no-script" || !result.error ? "The cart page did not answer. Reload it on Cardmarket and read it again." : result.error };
  renderPanelSteps();
  return result;
}

// Only offered when the cart holds cards the plan does not know. Read first, then ask.
async function planOpenCart() {
  const result = await stepViews.whileReading(() => host.readActiveCart());
  if (result?.ok) await clearPanelPlan(null, result.payload);
  else if (result && result.code !== "language") stepViews.notice = { tone: "danger", text: result.error || "Could not read the cart." };
  renderPanelSteps();
}

export async function readCartFromActivePage() {
  if (classifyCartRead({ confirmedPlan, step: lastRendered }) === "check") return checkCart();
  const result = await stepViews.whileReading(() => host.readActiveCart());
  if (!result) return null; // a read is already running
  if (!result.ok) {
    if (result.code === "language") return result; // the banner above the steps says it
    // "Cardmarket page changed" must be loud: nothing was imported.
    stepViews.notice = { tone: "danger", text: result.error || "Could not read the cart." };
    renderPanelSteps();
    return result;
  }
  useCart(result.payload);
  return result;
}

// A cart from the cart page. With a confirmed plan it is compared first; in Apply it is never imported.
function useCart(payload) {
  if (classifyCartRead({ confirmedPlan, step: lastRendered }) === "check") return checkCart();
  const progress = addProgress, outcome = classifyCartRead({ payload, current: state.parsed, shippingData: state.shippingData, confirmedPlan, progress });
  cartChangeWarning = outcome === "changed";
  setPanelMessage(cartChangeWarning ? "Your cart has changes beyond the confirmed additions. Review and optimize it again." : "");
  if (outcome === "same" || outcome === "additions") {
    stepViews.notice = { tone: "info", text: outcome === "same" ? "This cart matches your confirmed plan's original cart."
      : "Cart additions match your confirmed plan. The original plan is preserved." };
    renderPanelSteps();
    return;
  }
  if (cartChangeWarning) stepViews.notice = { tone: "warning", text: elements.panelMessage?.textContent || "" };
  flow = reduceFlow(flow, { type: "close-reopened" });
  importCartPayload(payload);
  stepViews.openReadCart();
}

function setPanelMessage(text) {
  if (elements.panelMessage) elements.panelMessage.textContent = text;
}

// ── step flow ────────────────────────────────────────────────────────────────────────────

const q = (selector, root = document) => root.querySelector(selector);

// Builds the step screens in their cards (once) and moves the shipping form into the Plan card.
function buildStepFlow() {
  const root = q("#stepFlow");
  if (!root) return false;
  const body = (id) => q(`[data-step-body="${id}"]`, root);
  stepViews.mount(body);
  const form = q("#recommendationSection");
  if (form) { body("plan").appendChild(form); form.hidden = true; }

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

const applyProgress = () => (storedPlan ? planProgress(storedPlan, cartRecord(storedPlan, addProgress, checkRecord)) : null);

// What deriveStep reads: the app's state plus the panel's own UI flags.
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
    progress: applyProgress()
  };
}

// A different cart (or none) starts the flow again and re-checks the stored plan against it.
let heldCart = '';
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
    // Copies kept for another cart do not count for this one.
    if (heldCart && heldCart !== key) { setPlanHold(null); boughtBase = null; }
    heldCart = key;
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
  const plan = summary ? stored[CONFIRMED_PLAN_KEY].plan : null, corrected = correctedAdditions(plan, stored?.[ADD_PROGRESS_KEY], record);
  const added = corrected || (summary && stored[ADD_PROGRESS_KEY]?.sessionId === summary.sessionId ? stored[ADD_PROGRESS_KEY] : null);
  // The seller pages mark by this record, so it follows the cart page, too.
  if (corrected) void host.storage.set({ [ADD_PROGRESS_KEY]: corrected }).catch(() => {});
  if (JSON.stringify([summary, record, added]) === JSON.stringify([confirmedPlan, checkRecord, addProgress])) return;
  if (summary && summary.sessionId !== confirmedPlan?.sessionId) cartChangeWarning = false;
  confirmedPlan = summary;
  storedPlan = plan;
  checkRecord = record;
  addProgress = added;
  ui.render();
}

let lastRendered = null;

// Called after every app render (and after page changes). Idempotent: derives, draws, routes.
export function renderPanelSteps() {
  if (!stepsActive) return;
  syncCartIdentity();
  stepViews.choices.sync(); // first: a restored choice is the plan the confirmed one is compared with
  keepCartCopies();
  const view = stepView();
  const steps = describeSteps(view, activePage, flow.open);
  const open = steps.find((step) => step.open)?.id || "cart";
  lastRendered = open;
  if (STEP_IDS.indexOf(open) >= STEP_IDS.indexOf("plan") && (!state.optimizationResult || state.optimizationStale)) void preparePlan();

  renderPanelHome(q('#panelHome'), { ...view, activePage, planDone: isPlanDone(view), pricesCreatedAt: guideMeta?.priceGuideCreatedAt }, { ...watchSummary, jumped: watchlist?.jumped(), decks: decks?.status() }, openFromHome);
  if (!stepViews.choices.pending()) for (const resolve of waitingForChoices.splice(0)) resolve();
  drawHeader();
  drawLanguage();
  drawStepBar(steps, view, dispatchFlow, () => clearPanelPlan(lastRendered));
  drawActions(steps, view);
  for (const step of steps) drawCard(step, view);
  stepViews.draw(open, open !== steps.find((step) => step.status === "current").id && !isEditableReopen(view));
  leaveHidden(q('#optimizerView'));
  if (elements.panelMessage) elements.panelMessage.hidden = open === "cart" || !cartChangeWarning;
}

// The step bar belongs to the optimizer, "Start over" to a cart or plan there is to drop.
function drawHeader() {
  const optimizing = !q('#optimizerView').classList.contains('hidden');
  q('#panelStepBar').hidden = !optimizing;
  q('#panelReset').hidden = !optimizing || !(state.parsed?.sellers?.length || planStored);
}

// The active tab shows a page KAIKATA cannot read: say so once, above the steps, with the way out.
function drawLanguage() {
  const box = q('#panelLanguage');
  const url = activePage.type !== 'other' && englishUrl(activePage.url) ? activePage.url : '';
  if (!box || box.dataset.url === url) return;
  box.dataset.url = url;
  box.hidden = !url;
  if (!url) return box.replaceChildren();
  const german = /\/de\//.test(url), wizard = activePage.type === 'wizard' ? ' If the result is gone then, run the Shopping Wizard again.' : '';
  box.replaceChildren(needBox([{ key: 'language', title: `This Cardmarket page is ${german ? 'in German' : 'not in English'}`,
    text: `KAIKATA can only read the English pages. Opening the page in English changes nothing in your account or your cart.${wizard}`, actions: [{ action: 'english', label: 'Open it in English' }] }], async () => {
    const opened = await host.openInEnglish();
    if (!opened.ok) setPanelMessage(opened.error);
  }));
  announce('This page is not in English. KAIKATA can only read Cardmarket in English.');
}

function drawCard(step, view) {
  const card = q(`.step-card[data-step="${step.id}"]`);
  if (!card) return;
  card.hidden = !step.open;
  card.classList.toggle("is-open", step.open);
  card.classList.toggle("is-done", step.status === "done" && !step.open);
  const body = q('.step-body', card);
  if (body) { body.hidden = !step.open; body.disabled = step.open && step.status === 'done' && !isEditableReopen(view) && step.id !== 'plan'; } // Swap asks by itself
}

const cartUrl = () => cardmarketUrl("ShoppingCart", activePage.url, state.cardmarketCartUrl);

// ── persistence ──────────────────────────────────────────────────────────────────────────

// Until the capture review has loaded its data, what was restored still counts.
function wantsApplied() {
  if (!stepViews.captures || stepViews.captures.view.loadError) return savedWants;
  const { applied, overrides, lifted } = stepViews.captures.view;
  return applied ? { listId: applied.capture.data.id, overrides, ...(lifted ? { addMissing: lifted } : {}) } : null;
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
    planHold: planHold() || undefined,
    planBase: boughtBase || undefined,
    wantsApplied: wantsApplied(),
    planChoices: stepViews.choices.saved(),
    openLines: openedLines(),
    stillThere: stepViews.stillThere()
  };
}

// Now, and an error is the caller's: for what must be stored before the next step.
async function savePanelState() {
  saver.cancel();
  const snapshot = buildPanelSnapshot();
  await store.savePanelState(snapshot);
  lastSavedSignature = JSON.stringify(snapshot);
}

export function schedulePanelPersist() {
  if (!store || !persistEnabled) return;
  saver.soon();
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
  stepViews.restoreScreens(saved?.state || {}, schedulePanelPersist);
  if (!saved) return false;
  const data = saved.state;
  cartReadAt = data.cartReadAt || null;
  flow = restoreFlow(data);
  setPlanHold(data.planHold || null); boughtBase = data.planBase || null; heldCart = flow.cartKey;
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
