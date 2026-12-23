// Panel-only review. Captures feed the existing optimizer only through explicit 6C adapters.
import { createCaptureStore, captureAge, listLabel, validCapture } from './page-captures.mjs?v=20261220a';
import { importCartPayload } from './input-flow.mjs?v=20261223c';
import { applyWantsCapture, loadCandidatesFromExtension } from './candidates-flow.mjs?v=20261223c';
import { wizardCaptureToCartPayload } from './offer-demand-adapter.mjs?v=20261223c';
import { recognizeWantsList } from './wizard-list-match.mjs?v=20261223c';
import { state, ui } from './app-context.mjs?v=20261223c';

const el = (tag, text, className = '') => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const money = value => typeof value === 'number' && Number.isFinite(value) ? `€${value.toFixed(2)}` : 'Unknown';
const valueText = value => value == null ? 'Unknown' : Array.isArray(value) ? value.join(', ') || 'None' : String(value);
function warnings(parent, values, prefix = '') {
  for (const warning of values || []) parent.append(el('p', `${prefix}${warning}`, 'workflow-hint'));
}
function ageNode(capture) {
  const age = captureAge(capture);
  const node = el('p', `${age.text}${capture ? ` · ${new Date(capture.capturedAt).toLocaleString()}` : ''}${age.stale ? ' · Older than 24 hours — refresh before using this data.' : ''}`, 'workflow-hint');
  node.dataset.captureAge = '';
  return node;
}
function detail(title) {
  const node = el('details');
  node.append(el('summary', title));
  return node;
}

// options.saved: { listId, overrides, quantities } of the wants list in use before a reload, null when none
// was used, undefined for older saves. options.mayUseList(): false once the user went on without a list.
// options.onChange(api) runs after every change of this review.
export async function initPanelCaptures(host, parent, { saved, mayUseList = () => true, onChange = () => {} } = {}) {
  if (host.surface !== 'panel' || !parent) return;
  const store = createCaptureStore(host.storage);
  const root = detail('Wants lists and Wizard review');
  root.id = 'panelCaptures';
  const actions = el('div', undefined, 'panel-bar-actions');
  const readList = el('button', 'Read active wants list', 'ghost-button');
  const readWizard = el('button', 'Read active Wizard', 'ghost-button');
  const refresh = el('button', 'Refresh selected list', 'ghost-button');
  const applyWants = el('button', 'Use selected list for required cards', 'ghost-button');
  const importWizard = el('button', 'Import Wizard result into optimizer', 'ghost-button');
  const retrySave = el('button', 'Retry saving', 'ghost-button');
  for (const button of [readList, readWizard, refresh, retrySave, applyWants, importWizard]) button.type = 'button';
  const label = el('label', 'Wants list');
  const select = el('select');
  select.id = 'panelWantsList';
  label.htmlFor = select.id;
  const status = el('p', '', 'workflow-hint');
  status.setAttribute('role', 'status');
  const saveStatus = el('p', '', 'workflow-hint');
  saveStatus.setAttribute('role', 'alert');
  const review = el('div');
  review.id = 'panelCaptureReview';
  actions.append(readList, readWizard, refresh, applyWants, importWizard);
  root.append(actions, label, select, status, saveStatus, retrySave, review);
  parent.append(root);
  let busy = false;
  let appliedEntries = null;
  let applied = null; // the capture in use: { parsed, capture, entries }
  let manualError = '';
  let choosing = false; // the user asked for another list than the one in use
  let recognized = null; // { parsed, kind, ids }: which stored lists fit the Wizard result
  let demandOverrides = { ...(saved?.overrides || {}) };
  let saveError = '';
  let loadError = false;
  let lastFailedCapture = null;
  const readErrors = new Map();
  const seen = new Map();
  let scanQueue = Promise.resolve();

  function updateFreshnessSummary() {
    const selected = store.state.lists[store.state.selectedListId]?.capture;
    const stale = [selected, store.state.wizard].some(capture => captureAge(capture).stale);
    root.querySelector('summary').textContent = `Wants lists and Wizard review${stale ? ' · Data older than 24 hours' : ''}`;
  }
  function render() {
    updateFreshnessSummary();
    select.replaceChildren();
    const entries = Object.values(store.state.lists);
    if (!entries.length) select.append(el('option', 'No lists discovered — open a wants-list page'));
    for (const entry of entries) {
      const option = el('option', listLabel(entry));
      option.value = entry.id;
      select.append(option);
    }
    select.value = store.state.selectedListId;
    select.disabled = loadError || !entries.length;
    for (const button of [readList, readWizard, refresh]) button.disabled = busy || loadError;
    refresh.disabled ||= !store.state.selectedListId;
    const selectedCapture = store.state.lists[store.state.selectedListId]?.capture;
    applyWants.disabled = busy || loadError || !selectedCapture || captureAge(selectedCapture).stale;
    importWizard.disabled = busy || loadError || !store.state.wizard;
    saveStatus.textContent = saveError;
    retrySave.hidden = !saveError;
    retrySave.textContent = loadError ? 'Retry loading' : 'Retry saving';
    review.replaceChildren();
    warnings(review, [...readErrors.values()]);
    const selected = store.state.lists[store.state.selectedListId];
    if (selected) {
      review.append(el('h3', selected.name), ageNode(selected.capture));
      if (!selected.capture) review.append(el('p', 'Not read yet. Open this list on Cardmarket, then refresh.'));
      else {
        const data = selected.capture.data;
        warnings(review, data.warnings);
        const wants = detail(`${data.wants.length} parsed want rows · ${valueText(data.cardCount)} reported cards`);
        for (const want of data.wants) {
          const row = detail(`${valueText(want.quantity)}× ${want.cardName || 'Unknown card'}`);
          row.append(el('p', `Expansion: ${want.productPath === 'any' ? 'Any' : valueText(want.expansion)} · Languages: ${want.languageAny ? 'Any' : valueText(want.languages)} · Minimum condition: ${valueText(want.minCondition)}`));
          row.append(el('p', `Foil: ${valueText(want.foil)} · Signed: ${valueText(want.signed)} · Altered: ${valueText(want.altered)} · Buy Price: ${want.buyPrice == null ? 'Not set / unread (see warnings)' : money(want.buyPrice)} · Email alarm: ${valueText(want.emailAlarm)}`));
          warnings(review, want.warnings, `${want.cardName || `Row ${want.row}`}: `);
          wants.append(row);
        }
        review.append(wants);
      }
    }
    const wizard = store.state.wizard;
    if (wizard) {
      review.append(el('h3', 'Wizard results'), ageNode(wizard));
      const data = wizard.data;
      const summary = data.summary;
      review.append(el('p', `Reported articles ${money(summary?.articleValue)} · Shipping ${money(summary?.shipping)} · Total ${money(summary?.total)}`));
      review.append(el('p', 'Trustee fee is not separately reported. Import uses observed shipping. Trustee fees remain unknown.', 'workflow-hint'));
      warnings(review, data.warnings);
      for (const seller of data.sellers) {
        const group = detail(`${seller.sellerName || 'Unknown seller'} · ${seller.country || 'Unknown country'} · ${money(seller.total)}`);
        group.append(el('p', `Articles ${money(seller.articleValue)} · Shipping ${money(seller.shipping)} · Total ${money(seller.total)}`));
        warnings(review, seller.warnings, `${seller.sellerName || 'Seller'}: `);
        const ul = el('ul');
        for (const article of seller.articles) {
          ul.append(el('li', `${valueText(article.quantity)}× ${article.cardName || 'Unknown card'} · ${valueText(article.condition)} · ${valueText(article.language)} · ${valueText(article.expansion)} · ${money(article.unitPrice)} each · Article ${valueText(article.idArticle)}`));
          warnings(review, article.warnings, `${seller.sellerName || 'Seller'} / ${article.cardName || 'Article'}: `);
        }
        group.append(ul);
        review.append(group);
      }
    }
    if (lastFailedCapture) {
      const failed = detail('Last unsuccessful read — partial data for review only');
      failed.open = true;
      const pre = el('pre', JSON.stringify(lastFailedCapture.data, null, 2));
      pre.style.whiteSpace = 'pre-wrap';
      failed.append(pre);
      review.append(failed);
    }
    review.append(el('p', 'Use the selected list button to apply its row quantities and restrictions to cards already in the cart or Wizard result.', 'workflow-hint'));
    if (appliedEntries && appliedEntries.length) {
      for (const entry of appliedEntries) {
        const row = detail(`Want row ${entry.row ?? '?'} · ${entry.cardName || 'Unknown card'} needs review`);
        warnings(row, entry.reasons);
        const allow = el('input');
        allow.type = 'checkbox';
        allow.checked = Boolean(demandOverrides[entry.key]);
        allow.dataset.allowWantKey = entry.key;
        const label = el('label', 'Allow this row with unresolved fields');
        label.prepend(allow);
        row.append(label);
        review.append(row);
      }
    }
    onChange(api);
  }
  const selectedCapture = () => store.state.lists[store.state.selectedListId]?.capture;
  // Entries keep every reason, also the ones the user already accepted.
  function applyCapture(capture, quantities = {}) {
    const entries = applyWantsCapture(capture, {}).ambiguities;
    const result = applyWantsCapture(capture, demandOverrides);
    applied = { parsed: state.parsed, capture, entries };
    choosing = false;
    appliedEntries = entries;
    keepQuantities(quantities);
    return result;
  }
  // Applying resets the quantities to the list's; keep the ones the user changed.
  function keepQuantities(previous) {
    const kept = Object.keys(state.desiredQuantityByCard).filter(key => previous[key] !== undefined);
    for (const key of kept) state.desiredQuantityByCard[key] = previous[key];
    if (kept.length) ui.render();
  }
  function setOverride(key, allowed) {
    const entries = applied?.entries || appliedEntries || [];
    const capture = applied?.capture || selectedCapture();
    if (allowed) demandOverrides[key] = entries.find(entry => entry.key === key)?.reasons || [];
    else delete demandOverrides[key];
    if (!capture) return;
    const quantities = { ...state.desiredQuantityByCard };
    applyWantsCapture(capture, demandOverrides);
    keepQuantities(quantities);
    render();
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
    render();
  }
  // The Wizard page names no wants list: look for the stored list its articles fit. Only a single
  // fresh match is used without asking, and never in place of a list the user already chose.
  async function recognizeList() {
    const parsed = state.parsed;
    if (loadError || parsed?.source !== 'wizard-capture' || !parsed.sellers?.length) { recognized = null; return; }
    recognized = { parsed, ...recognizeWantsList({ sellers: parsed.sellers, lists: Object.values(store.state.lists) }) };
    if (recognized.kind === 'one' && applied?.parsed !== parsed && mayUseList()) await useStored(recognized.ids[0]);
    else render();
  }
  const api = {
    get view() {
      return {
        busy, loadError, saveError, error: manualError, selectedId: store.state.selectedListId, overrides: demandOverrides,
        lists: Object.values(store.state.lists), wizard: store.state.wizard, applied: applied?.parsed === state.parsed ? applied : null,
        recognized: recognized?.parsed === state.parsed ? recognized : null, choosing: choosing && applied?.parsed === state.parsed
      };
    },
    async readList() {
      let read = null;
      if (loadError) { manualError = saveError; render(); return false; } // never write over data that could not be read
      await manual(async () => { read = await readPage('wants-list'); });
      if (read) { await useStored(read.data.id); await recognizeList(); }
    },
    async readWizard() {
      let read = null;
      if (loadError) { manualError = saveError; render(); return false; } // never write over data that could not be read
      await manual(async () => { read = await readPage('wizard'); });
      if (!read || !importWizardResult()) return false;
      await recognizeList();
      return true;
    },
    choose(on) { choosing = on; render(); },
    accept: key => setOverride(key, true), selectList, useStored, retry: () => retrySave.click()
  };
  async function persist(action) {
    try { await action(); saveError = ''; globalThis.window?.dispatchEvent(new Event('kaikata-seller-stock-context-changed')); }
    catch (error) { saveError = `Could not save capture review: ${error.message}. Data is kept in this panel; retry saving.`; root.open = true; }
    render();
  }
  // Resolves to the capture that was read, or null.
  async function readPage(kind, page) {
    const target = page || await host.getActivePage();
    const key = target.tabId ?? kind;
    const result = await host.readCapturePage(kind, target);
    if (!result?.ok) {
      lastFailedCapture = result?.capture || null;
      status.textContent = result?.error || 'Could not read the page. Try again.';
      readErrors.set(key, `${page ? `Open list page (${page.url}): ` : ''}${status.textContent} Previous captures are kept.`);
      root.open = true;
      render();
      if (!page) manualError = status.textContent;
      return null;
    }
    try {
      if (!validCapture(result.capture, kind)) throw new Error('The page returned invalid capture data. Reload it and retry.');
      const firstCapture = !Object.keys(store.state.lists).length && !store.state.wizard;
      await persist(() => store.capture(result.capture));
      if (firstCapture) root.open = true;
      if (kind === 'wants-list' && result.capture.data.id === store.state.selectedListId) appliedEntries = null;
      readErrors.delete(key);
      lastFailedCapture = null;
      if (kind === 'wants-list' && !busy) await recognizeList();
      status.textContent = 'Page read. Review the extracted data and any warnings below.';
      render();
      return result.capture;
    } catch (error) {
      status.textContent = error.message;
      if (!page) manualError = error.message;
      readErrors.set(key, error.message);
      root.open = true;
      render();
      return null;
    }
  }
  async function manual(action) {
    if (busy) return;
    busy = true;
    manualError = '';
    root.open = true;
    status.textContent = 'Reading the open page…';
    render();
    try { await action(); }
    catch (error) { status.textContent = `Could not read the page: ${error.message}. Try again.`; manualError = status.textContent; }
    finally { busy = false; render(); }
  }
  readList.addEventListener('click', () => manual(() => readPage('wants-list')));
  readWizard.addEventListener('click', () => manual(() => readPage('wizard')));
  refresh.addEventListener('click', () => manual(async () => {
    const id = store.state.selectedListId;
    const pages = await host.getOpenCapturePages();
    const page = pages.find(p => new URL(p.url).pathname.match(/\/Wants\/(\d+)/i)?.[1] === id);
    if (!page) { status.textContent = 'Open the selected wants list on Cardmarket, then refresh. Refresh reads the open page without reloading it.'; return; }
    await readPage('wants-list', page);
  }));
  // After a reload: the list that was in use, or for older saves the selected one.
  function reapply() {
    const restored = saved === undefined ? selectedCapture() : store.state.lists[saved?.listId]?.capture;
    if (!restored || applied || !state.parsed?.sellers?.length) return;
    applyCapture(restored, saved?.quantities);
    render();
  }
  retrySave.addEventListener('click', async () => {
    if (!loadError) return persist(() => store.retry());
    try {
      await store.load();
      loadError = false;
      saveError = '';
      reapply();
      await recognizeList();
      render();
      scheduleScan();
    } catch { saveError = 'Could not restore saved captures. Retry loading to keep existing data safe.'; render(); }
  });
  select.addEventListener('change', () => selectList(select.value));
  applyWants.addEventListener('click', () => {
    const capture = selectedCapture();
    if (!capture) return;
    const result = applyCapture(capture);
    status.textContent = result.ambiguities.length
      ? 'Want quantities applied. Unresolved restrictions remain blocked; review the rows below.'
      : 'Want quantities and restrictions applied to required cards.';
    root.open = true;
    render();
  });
  function importWizardResult() {
    try {
      const payload = wizardCaptureToCartPayload(store.state.wizard);
      importCartPayload(payload);
      status.textContent = 'Wizard articles imported. Shipping is kept at the observed amount; trustee fees remain unknown.';
      root.open = true;
      render();
      return true;
    } catch (error) { status.textContent = error.message; manualError = error.message; render(); return false; }
  }
  importWizard.addEventListener('click', () => { if (importWizardResult()) void recognizeList(); });
  review.addEventListener('change', event => {
    const input = event.target.closest('[data-allow-want-key]');
    if (!input) return;
    setOverride(input.dataset.allowWantKey, input.checked);
  });
  try { await store.load(); }
  catch { loadError = true; saveError = 'Could not restore saved captures. Retry loading to keep existing data safe.'; root.open = true; }
  render();
  if (!loadError) reapply();
  await recognizeList();
  if (state.parsed?.sellers?.length) await loadCandidatesFromExtension();

  // Scan existing tabs on startup and new/navigated tabs afterwards. Each loaded URL is
  // read once; tab activation alone does not make old data appear newly captured.
  async function scan(event) {
    if (loadError) return;
    if (event?.reload) seen.delete(event.tabId);
    try {
      const pages = await host.getOpenCapturePages();
      for (const page of pages) {
        if (seen.get(page.tabId) === page.url) continue;
        seen.set(page.tabId, page.url);
        await readPage('wants-list', page);
      }
    } catch { status.textContent = 'Could not inspect open wants lists. Use Read active wants list to retry.'; root.open = true; }
  }
  const scheduleScan = event => { scanQueue = scanQueue.catch(() => {}).then(() => scan(event)); };
  host.onActivePageChanged(scheduleScan);
  await scan();
  // Refresh only age labels, never a page or a capture timestamp.
  setInterval(() => {
    updateFreshnessSummary();
    const captures = [store.state.lists[store.state.selectedListId]?.capture, store.state.wizard];
    const nodes = [...review.querySelectorAll('[data-capture-age]')];
    const values = store.state.lists[store.state.selectedListId] ? captures : captures.slice(1);
    nodes.forEach((node, i) => node.replaceWith(ageNode(values[i])));
  }, 60000);
}
