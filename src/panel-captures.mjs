// Reads, stores and applies wants lists and Wizard results for the panel. It has no screen of its
// own: the step views show its `view` (lists, the list in use, every failure) and call its actions.
import { createCaptureStore, firstReading, validCapture } from './page-captures.mjs?v=20261225n1';
import { importCartPayload } from './input-flow.mjs?v=20261225n1';
import { applyWantsCapture, loadCandidatesFromExtension, stockCovers } from './candidates-flow.mjs?v=20261225n1';
import { chosenCondition, chosenOnly, conditionChoice, wizardCaptureToCartPayload } from './offer-demand-adapter.mjs?v=20261225n1';
import { buildShippingIndex } from './parser.mjs?v=20261225n1';
import { calculateShippingCost } from './shipping.mjs?v=20261225n1';
import { suggestSellers, topSellersState } from './seller-stock-sync.mjs?v=20261225n1';
import { buildOfferGroups } from './offer-groups.mjs?v=20261225n1';
import { baseResult, sameWishes } from './wizard-results.mjs?v=20261225n1';
import { recognizeWantsList } from './wizard-list-match.mjs?v=20261225n1';
import { dropFromPlan, liftLeftOut, missingCards, restoreLeftOut } from './missing-cards.mjs?v=20261225n1';
import { state, ui } from './app-context.mjs?v=20261225n1';

const LOAD_ERROR = 'Your saved wants lists could not be loaded. Try again, so nothing saved is overwritten.';

// options.saved: { listId, overrides, quantities, addMissing } of the wants list in use before a reload, null when none
// was used, undefined for older saves. options.mayUseList(): false once the user went on without a list.
// options.onChange(api) runs after every change; options.importCart replaces the import in tests.
export async function initPanelCaptures(host, { saved, mayUseList = () => true, importCart = importCartPayload, onChange = () => {} } = {}) {
  if (host.surface !== 'panel') return;
  const store = createCaptureStore(host.storage);
  let busy = false;
  let applied = null; // the capture in use: { parsed, capture, entries, quantities (the list's own) }
  let adding = null; // the user added the list's missing cards: { parsed, listId, lifted } (missing-cards.mjs)
  let choosing = false; // the user asked for another list than the one in use
  let recognized = null; // { parsed, kind, ids }: which stored lists fit the Wizard result
  let demandOverrides = { ...(saved?.overrides || {}) };
  let manualError = '', saveError = '', loadError = false;
  const readErrors = new Map(); // tab → { url, text }: why the automatic read of its wants list failed
  const seen = new Map(); // tab → the URL that was read
  let scanQueue = Promise.resolve();
  const changed = () => { state.wizardResults = store.state.wizards; state.wantsLists = store.state.lists; onChange(api); };

  // Entries keep every reason, also the ones the user already accepted.
  function applyCapture(capture, quantities = {}) {
    if (adding?.parsed !== state.parsed || adding?.listId !== capture.data.id) adding = null;
    const entries = applyWantsCapture(capture, chosenOnly(demandOverrides), { addMissing: Boolean(adding) }).ambiguities;
    applyWantsCapture(capture, demandOverrides, { addMissing: Boolean(adding) });
    applied = { parsed: state.parsed, capture, entries, quantities: { ...state.desiredQuantityByCard } };
    choosing = false;
    keepQuantities(quantities);
  }
  // Importing resets what the user chose per card; put it back for the cards that are still wanted.
  function keepPreferences(previous) {
    const kept = Object.entries(previous).filter(([key]) => state.desiredQuantityByCard[key] !== undefined);
    state.variantPreferences = { ...state.variantPreferences, ...Object.fromEntries(kept) };
    if (kept.length) ui.render();
  }
  // Applying resets the quantities to the list's; keep the ones the user changed.
  function keepQuantities(previous) {
    const kept = Object.keys(state.desiredQuantityByCard).filter(key => previous[key] !== undefined);
    for (const key of kept) state.desiredQuantityByCard[key] = previous[key];
    if (kept.length) ui.render();
  }
  // The quantities that differ from the wants list's, or without a list from the imported result's.
  function userQuantities() {
    const own = applied?.parsed === state.parsed ? applied.quantities : state.parsed?.source !== 'wizard-capture' ? null
      : Object.fromEntries(buildOfferGroups(state.parsed.sellers).map(group => [group.cardName, group.requiredQuantity]));
    return own ? Object.fromEntries(Object.entries(state.desiredQuantityByCard).filter(([key, quantity]) => quantity !== own[key])) : {};
  }
  function accept(key) {
    if (!applied) return;
    const code = chosenCondition(demandOverrides[key]);
    demandOverrides[key] = [...(code ? [conditionChoice(code)] : []), ...(applied.entries.find(entry => entry.key === key)?.reasons || [])];
    applyAgain();
  }
  // The same list with other choices: quantities and versions stay.
  function applyAgain(quantities = { ...state.desiredQuantityByCard }) {
    const preferences = state.variantPreferences || {};
    applyCapture(applied.capture, quantities);
    keepPreferences(preferences);
    changed();
  }
  const isApplied = () => applied?.parsed === state.parsed;
  // Off for every new cart: it may hold only a part of the list on purpose.
  function addMissing() {
    if (!isApplied()) return;
    const { open } = missingCards({ view: api.view, demandGroups: state.activeDemandGroups });
    const { overrides, lifted } = liftLeftOut(demandOverrides, open.map(card => card.key));
    demandOverrides = overrides;
    adding = { parsed: state.parsed, listId: applied.capture.data.id, lifted: { ...adding?.lifted, ...lifted } };
    applyAgain();
  }
  function undoMissing() {
    if (!isApplied() || !adding) return;
    demandOverrides = restoreLeftOut(demandOverrides, adding.lifted);
    adding = null;
    applyAgain();
  }
  function dropMissing(insufficientGroups) {
    if (!isApplied()) return;
    const { overrides, quantities } = dropFromPlan(insufficientGroups, demandOverrides, state.desiredQuantityByCard);
    demandOverrides = overrides;
    applyAgain(quantities);
  }
  // The user's minimum condition for a row whose list shows none; null asks again. What was accepted
  // for that row before is asked again, because the rule it was accepted under changed.
  function chooseCondition(key, code) {
    if (!applied) return;
    if (code) demandOverrides[key] = [conditionChoice(code)];
    else delete demandOverrides[key];
    applyAgain();
  }
  async function selectList(id) {
    await persist(() => store.select(id));
    if (state.parsed?.sellers?.length) await loadCandidatesFromExtension();
  }
  async function useStored(id) {
    const capture = store.state.lists[id]?.capture;
    if (!capture || !state.parsed?.sellers?.length) return;
    if (store.state.selectedListId !== id) await selectList(id);
    applyCapture(capture);
    changed();
  }
  // The Wizard page names no wants list: look for the stored list its articles fit. Only a single
  // fresh match is used without asking, and never in place of a list the user already chose.
  async function recognizeList() {
    const parsed = state.parsed;
    if (loadError || parsed?.source !== 'wizard-capture' || !parsed.sellers?.length) { recognized = null; return; }
    recognized = { parsed, ...recognizeWantsList({ sellers: parsed.sellers, lists: Object.values(store.state.lists) }) };
    if (recognized.kind === 'one' && applied?.parsed !== parsed && mayUseList()) await useStored(recognized.ids[0]);
    else changed();
  }
  // After a reload: the list that was in use, or for older saves the selected one.
  function reapply() {
    const listId = saved === undefined ? store.state.selectedListId : saved?.listId;
    const capture = store.state.lists[listId]?.capture;
    if (!capture || applied || !state.parsed?.sellers?.length) return;
    if (saved?.addMissing) adding = { parsed: state.parsed, listId, lifted: saved.addMissing };
    applyCapture(capture, saved?.quantities);
  }

  async function persist(action) {
    try { await action(); saveError = ''; globalThis.window?.dispatchEvent(new Event('kaikata-seller-stock-context-changed')); }
    catch (error) { saveError = `Your wants lists are not saved: ${error.message}. They stay here while this panel is open.`; }
    changed();
  }
  // Resolves to the capture that was read. Throws with the reason otherwise; stored captures are kept.
  async function readPage(kind, page) {
    const result = await host.readCapturePage(kind, page || await host.getActivePage());
    if (!result?.ok) throw Object.assign(new Error(result?.error || 'The page could not be read. Try again.'), { code: result?.code });
    if (!validCapture(result.capture, kind)) throw new Error('The page could not be read completely. Reload it and try again.');
    await persist(() => store.capture(result.capture));
    return kind === 'wizard' ? firstReading(store.state.wizards, result.capture) : result.capture;
  }
  // The page in the active tab, on the user's click. Resolves to null when it could not be read.
  async function readActivePage(kind) {
    if (busy) return null;
    if (loadError) { manualError = ''; changed(); return null; } // never write over data that could not be loaded
    busy = true; manualError = '';
    changed();
    try { return await readPage(kind); }
    catch (error) { manualError = error.code === 'language' ? '' : error.message; return null; } // the panel's banner says it
    finally { busy = false; changed(); }
  }
  // Open wants lists are read by themselves: once per loaded URL, at the start and after navigation.
  // Activating a tab alone does not make old data look newly read.
  async function scan(event) {
    if (loadError) return;
    if (event?.reload) seen.delete(event.tabId);
    let pages;
    try { pages = await host.getOpenCapturePages(); readErrors.delete('scan'); }
    catch { readErrors.set('scan', { text: 'KAIKATA could not look for open wants lists. Open your list and read it here.' }); changed(); return; }
    for (const tabId of [...readErrors.keys()]) if (!pages.some(page => page.tabId === tabId)) readErrors.delete(tabId);
    for (const page of pages) {
      if (seen.get(page.tabId) === page.url) continue;
      seen.set(page.tabId, page.url);
      try { await readPage('wants-list', page); readErrors.delete(page.tabId); }
      catch (error) { readErrors.set(page.tabId, { url: page.url, text: `This wants list could not be read. ${error.message}` }); }
      await recognizeList();
    }
    changed();
  }
  const scheduleScan = event => { scanQueue = scanQueue.catch(() => {}).then(() => scan(event)); return scanQueue; };

  async function load() {
    try { await store.load(); loadError = false; saveError = ''; }
    catch { loadError = true; saveError = LOAD_ERROR; changed(); return; }
    reapply();
    await recognizeList();
    changed();
  }

  const api = {
    get view() {
      const current = item => (item?.parsed === state.parsed ? item : null);
      return {
        busy, loadError, saveError, error: manualError, readErrors: [...readErrors.values()], selectedId: store.state.selectedListId, overrides: demandOverrides,
        lists: Object.values(store.state.lists), wizard: store.state.wizard, applied: current(applied), recognized: current(recognized), adding: Boolean(current(adding)), lifted: current(adding)?.lifted,
        choosing: choosing && Boolean(current(applied))
      };
    },
    // The "Sellers with the Most Cards" table of one stored list, as it was read last: { state, found, sellers }.
    // sellers: those worth checking next (suggestSellers), without the ones of the order.
    topSellers(listId, captures = state.candidateSellers) {
      const topSellers = store.state.lists[listId]?.capture?.data.topSellers, found = topSellersState(topSellers);
      if (found !== 'loaded') return { state: found, found: 0, sellers: [] };
      const records = buildShippingIndex(state.shippingData);
      return {
        state: found, found: topSellers.sellers.length,
        sellers: suggestSellers({
          topSellers, sellers: state.parsed?.sellers, captures, wantsListId: listId,
          shippingFrom: country => calculateShippingCost({ shippingRecords: records, country, cardCount: 1, orderValue: 1 }).cost
        })
      };
    },
    // Reads the open wants list page again for that table. The list in use and the user's choices stay as
    // they are. Resolves to what to tell the user, '' when the table is there.
    async readTopSellers(listId) {
      const capture = await readActivePage('wants-list');
      if (!capture) {
        const reason = manualError || saveError || 'The page could not be read. Try again.';
        manualError = ''; // said in Plan, not once more in Cart
        return reason;
      }
      if (capture.data.id !== listId) return `This is another wants list. Open ${store.state.lists[listId]?.name || 'the one you use'} and read its sellers there.`;
      return topSellersState(store.state.lists[listId]?.capture?.data.topSellers) === 'loaded' ? '' : 'The table is not loaded on this page yet. Press “Load sellers with most cards” there, wait for the sellers, then read it again.';
    },
    async readList() {
      const capture = await readActivePage('wants-list');
      if (!capture) return false;
      await useStored(capture.data.id);
      await recognizeList();
      return true;
    },
    async readWizard() {
      const capture = await readActivePage('wizard');
      if (!capture) return false;
      // Several results of one order: the best one is imported, the others add their offers to the plan.
      const base = baseResult(capture, store.state.wizards, Object.values(store.state.lists), Date.now(), { stock: state.candidateSellers, covers: stockCovers });
      const before = { adding: adding?.parsed === state.parsed ? adding : null, list: applied?.parsed === state.parsed ? applied : null, sellers: state.parsed?.sellers || [], quantities: userQuantities(), preferences: state.variantPreferences || {} };
      try { importCart(wizardCaptureToCartPayload(base)); }
      catch (error) { manualError = error.message; changed(); return false; }
      if (before.adding) adding = { ...before.adding, parsed: state.parsed };
      await recognizeList();
      // Another result for the list in use keeps that list, as it was read last, and always the quantities
      // the user changed and the versions they excluded or preferred. Without a list they stay if the result holds the same cards and copies.
      const listId = before.list?.capture.data.id;
      if (listId && recognized?.ids.includes(listId)) {
        applyCapture(store.state.lists[listId].capture, before.quantities);
        keepPreferences(before.preferences);
      } else if (!before.list && !(applied?.parsed === state.parsed) && sameWishes(before.sellers, state.parsed.sellers)) {
        keepQuantities(before.quantities);
        keepPreferences(before.preferences);
      }
      changed();
      return true;
    },
    async retry() {
      if (!loadError) return persist(() => store.retry());
      await load();
      return scheduleScan();
    },
    choose(on) { choosing = on; changed(); },
    accept, chooseCondition, addMissing, undoMissing, dropMissing, selectList, useStored
  };

  await load();
  if (state.parsed?.sellers?.length) await loadCandidatesFromExtension();
  host.onActivePageChanged(scheduleScan);
  await scheduleScan();
}
