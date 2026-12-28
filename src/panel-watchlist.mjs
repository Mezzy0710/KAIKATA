// Watchlist view of the side panel. Rules, storage, price hits and the download are the existing
// watchlist, alert and price-guide modules; this file only shows them.
import { acceptedLanguages, createWatchlistStore } from './watchlist.mjs';
import { alertText } from './watchlist-alerts.mjs';
import { hasCardNames } from './price-guide.mjs';
import { createGuideStore } from './guide-store.mjs';
import { describePriceGuide, downloadPriceGuide } from './price-guide-loader.mjs';
import { createdAtMs } from './price-files.mjs';
import { GUIDE_MAX_AGE_MS } from './price-hit.mjs';
import { checkedHit, DEFAULT_HOME, nextPage } from './watch-check.mjs?v=20270101c1';
import { checkBoxModel, checkBoxNodes, costsModel, createWatchCheck } from './panel-watch-check.mjs?v=20270101a1';
import { languageOffer } from './language-offer.mjs?v=20270101c1';
import { copyModel } from './panel-language-offer.mjs?v=20270101c1';
import { createOfferCheck } from './panel-offer-check.mjs?v=20270101c1';
import { dataAge } from './panel-home.mjs?v=20270101a1';
import { button, count, el, icon, mountView, panelMoney, conditionText } from './panel-view.mjs?v=20270101a1';
import { needBox } from './panel-box.mjs?v=20270101a1';
import { announce } from './panel-a11y.mjs';
import { initShockEmails } from './panel-shock-emails.mjs';
import { productPageAddress } from './seller-page-address.mjs?v=20270101c1';
import { lookupFor, searchCards, guidePrices, printingIds, watchChart } from './panel-price-model.mjs?v=20270101c1';
import { WATCH_FORM_DEFAULTS, createWatchForm, formFromWatch, formState, setName, watchEdits, watchFromForm } from './panel-watch-form.mjs?v=20270101c1';
import { MARK_AT, emptyNodes, groupNode, sourceNode } from './panel-watch-view.mjs?v=20270101c1';

export * from './panel-watch-form.mjs?v=20270101c1';
export { searchCards, guidePrices };

// Why the lowest offer and the trend can be far apart, as far as the daily guide lets us say.
export function trendNote(low, trend) {
  if (!low || !trend || Math.abs(low - trend) / trend < 0.3) return '';
  const percent = Math.round(Math.abs(low - trend) / trend * 100);
  return low < trend
    ? `The cheapest copy is ${percent}% below the usual price. It may be in a worse condition or another language than you want.`
    : `The cheapest copy is ${percent}% above the usual price. The usual price comes from past sales and can be out of date for a version that rarely sells.`;
}

// How far a price is from yours.
export function priceGap(price, targetCents, end = ' your price') {
  const cents = Math.round(price * 100) - targetCents;
  return cents ? `${panelMoney(Math.abs(cents) / 100)} ${cents < 0 ? 'below' : 'above'}${end}` : 'at your price';
}
const upper = text => text.replace(/^at/, 'At');

// The product list, with new cards and sets, only comes with a download on a press.
const NEW_CARDS_AFTER_MS = 14 * 86400000;
const shortDay = day => new Date(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

// One line about the price history, from the status in price-history.mjs. short: where "Price history" already stands.
export function priceHistoryLine({ state, share, firstDay, lastDay, missing, problem, daily }, names) {
  const gap = !missing.length ? '' : missing.length === 1 ? ` ${shortDay(missing[0])} is missing.` : ` ${shortDay(missing[0])} to ${shortDay(missing.at(-1))} are missing.`;
  const problems = {
    version: 'KAIKATA needs an update to read newer prices.', storage: 'Chrome could not save the price history.'
  };
  if (state === 'loading') return { text: `Loading price history, ${Math.round(share * 100)}%`, short: `Loading, ${Math.round(share * 100)}%`, icon: 'loader', tone: '', action: '', daily };
  if (state === 'empty') return { text: 'No price history yet', short: 'Not loaded yet', icon: 'clock', tone: '', action: names ? 'Load' : '', daily };
  if (state === 'failed') return { text: (problems[problem] || (lastDay ? 'Newer prices could not be loaded.' : 'The price history could not be loaded.')) + gap, icon: 'clock', tone: 'warn', action: 'Try again', daily };
  return gap ? { text: `Price history up to ${shortDay(lastDay)}.${gap}`, short: `Up to ${shortDay(lastDay)}.${gap}`, icon: 'clock', tone: 'warn', action: 'Try again', daily }
    : { text: `Price history from ${shortDay(firstDay)} to ${shortDay(lastDay)}`, short: `From ${shortDay(firstDay)} to ${shortDay(lastDay)}`, icon: 'check', tone: 'good', action: '', daily };
}

export function watchlistModel({ guide = null, entries = [], alerts = null, loading = false, error = '', deleting = '', formOpen = false, editing = '', history = null, readings = [], records = null, home = DEFAULT_HOME, run = null, reading = null, now = Date.now() } = {}) {
  const info = describePriceGuide(guide, now);
  const order = { hit: 0, dear: 1, watching: 2, paused: 3 };
  const hits = [];
  // Prices from an older day are still shown, but they are no price hit any more.
  const old = now - createdAtMs(guide?.priceGuideCreatedAt) >= GUIDE_MAX_AGE_MS;
  const watches = entries.map(entry => {
    const { low, trend, productId } = guidePrices(guide, entry.printing, entry.finish === 'foil');
    const target = entry.targetCents / 100, any = !entry.printing.productId, delivered = entry.targetBasis === 'delivered';
    // What the card's own pages showed stands above the guide, which knows neither country nor condition.
    const { raw, hit, check } = checkedHit(entry, { guide, alerts, readings, records, home, now });
    if (raw) hits.push({ entry, check: check && { ...check, verdict: check.verdict === 'dear' && hit ? 'open' : check.verdict } });
    const newer = hit?.seen && check?.verdict === 'dear'; // an offer that was read after the check
    const costs = check && !newer ? costsModel(entry, check, home) : null;
    const price = costs?.shown ?? (hit ? hit.unitCents / 100 : low);
    const state = entry.paused ? 'paused' : hit ? 'hit' : raw ? 'dear' : 'watching';
    const latest = hit?.seen && (alerts?.history || []).filter(item => item.ruleId === entry.id && item.kind === 'offer').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || b.observedAt - a.observedAt)[0];
    const own = !delivered && price !== null, gap = end => (own ? priceGap(price, entry.targetCents, end) : '');
    // With shipping known, both numbers stand there: how far from your price, and what the parcel costs.
    const status = state === 'paused' ? 'Paused'
      : costs?.status ?? (costs?.shipping && own ? `${upper(gap(''))}, ${costs.shipping} shipping` : delivered && !hit ? 'Compared when KAIKATA reads a seller'
        : hit?.seen ? `Seen at a seller, ${gap()}` : gap() && old && !hit ? `Was ${gap()}` : upper(gap()));
    const printed = setName(lookupFor(guide)?.productFor(productId)?.idExpansion);
    const set = !any && (printed || entry.printing.expansion);
    const left = entry.printing.excluded?.length || 0;
    const limit = delivered ? `${panelMoney(target)} for ${entry.quantity} with shipping` : panelMoney(target);
    const { condition } = entry.filters, languages = acceptedLanguages(entry.filters).join(' or ') || 'any language';
    const accepted = [condition && condition !== 'PO' ? conditionText(condition) : 'any condition', languages];
    // What a copy like this one costs, whatever the price list says. The check of a price hit shows more: then not twice.
    const copies = records && !costs ? copyModel(entry, languageOffer(entry, { readings, records, now }), run?.active ? { active: true } : reading,
      { what: 'copy you accept', reading: 'Reading the offers', intro: `Reads one page of offers on Cardmarket: ${accepted.join(', ')}.`, limitCents: delivered ? 0 : entry.targetCents }) : null;
    return {
      id: entry.id, name: entry.cardName, state, productId, set: printed || entry.printing.expansion || '',
      condition: entry.filters.condition || '',
      sub: [...accepted,
        any ? (left ? `any printing but ${left}` : 'any printing') : set || 'one printing', entry.finish === 'foil' ? 'foil' : 'not foil'].join(', '),
      low: panelMoney(low), trend: panelMoney(trend), apart: trendNote(low, trend), shown: panelMoney(price), seen: Boolean(hit?.seen),
      tone: hit ? 'good' : '',
      status, costs, copies,
      limit: `your price ${limit}`,
      bar: delivered || price === null ? null : Math.min(100, Math.round(price / target * MARK_AT)),
      hit: latest ? alertText(latest) : '', any, left, deleting: deleting === entry.id,
      url: productPageAddress({ productId, languages: acceptedLanguages(entry.filters), condition: entry.filters.condition, foil: entry.finish === 'foil' }),
      cheapestIn: any && productId ? printed || 'a set not named here' : '',
      chart: watchChart(guide, entry, history)
    };
  }).sort((a, b) => order[a.state] - order[b.state] || b.seen - a.seen);
  const inState = state => watches.filter(watch => watch.state === state), good = inState('hit'), checked = good.filter(watch => watch.costs?.shipping).length;
  const groups = [
    { id: 'hit', title: checked === good.length ? `${count(good.length, 'card')} ${good.length === 1 ? 'is' : 'are'} at your price` : `${count(good.length, 'card')} reached your price`, sub: !checked ? 'without shipping' : checked === good.length ? 'checked with shipping' : `${checked} checked with shipping`, watches: good },
    { id: 'dear', title: 'Too dear with shipping', sub: '', watches: inState('dear') }, { id: 'watching', title: 'Waiting for a better price', sub: '', watches: inState('watching') }, { id: 'paused', title: 'Paused', sub: 'not checked', watches: inState('paused') }
  ].filter(group => group.watches.length);
  const pending = hits.filter(({ entry }) => nextPage(entry, { readings, records, home, guide, now }));
  return {
    box: records ? checkBoxModel({ hits, pending, home, run }) : null, hits, pending,
    guide: {
      loaded: info.loaded, stale: info.stale, loading, names: hasCardNames(guide),
      text: loading ? 'Loading the prices' : info.loaded ? `Prices are from ${dataAge(createdAtMs(guide.priceGuideCreatedAt), now)}` : 'No prices yet',
      age: info.loaded ? dataAge(createdAtMs(guide.priceGuideCreatedAt), now) : '',
      namesFrom: hasCardNames(guide) ? `from ${shortDay(createdAtMs(guide.productListCreatedAt))}` : '', newNames: now - createdAtMs(guide?.productListCreatedAt) > NEW_CARDS_AFTER_MS
    },
    error, watches, groups, formOpen,
    title: !formOpen ? 'Watchlist' : editing ? 'Change this watch' : 'Watch a card',
    primary: formOpen ? { label: editing ? 'Save changes' : 'Watch this card', action: 'save' } : { label: 'Watch a card', action: 'open' }
  };
}

export function initPanelWatchlist({ host, view, toast, pictures, captures = () => null, refresh = async () => {}, prices = null, openPrices = () => false, onHistory = () => {}, records = () => null, ...running }) {
  const store = createWatchlistStore({ storage: host.storage });
  const data = { guide: null, entries: [], alerts: null, loading: false, error: '', deleting: '', formOpen: false, editing: '', history: null, readings: [], home: DEFAULT_HOME };
  const shown = () => watchlistModel({ ...data, records: records(), run: check.run(), reading: offers.run() });
  const check = createWatchCheck({ host, records, refresh, redraw: () => draw(), read: () => ({ ...shown(), home: data.home, guide: data.guide }), ...running });
  const offers = createOfferCheck({ host, redraw: () => draw(), done: refresh }); // one card's page, for its row
  let done = null, historyKey = '', given = null; // the card a page or screen filled in
  let form = { ...WATCH_FORM_DEFAULTS };

  const formBox = el('div', 'w-formbox'), hitBox = el('div', 'w-list'), listBox = el('div', 'w-list'), checkBox = el('div', 'w-check'), errorBox = el('div', 'w-errors'), sourceBox = el('div');
  const shocks = initShockEmails({ storage: host.storage, toast, captures });
  const title = el('h2', 'step-title', 'Watchlist');
  title.dataset.screen = '';
  const back = button('btn btn-outline', '', () => act('close'));
  back.append(icon('left'), 'Back');
  const primary = button('btn btn-primary btn-block', '', () => act(watchlistModel(data).primary.action));
  primary.id = 'panelWatchPrimary';
  const foot = el('section', 'x-box w-foot', shocks.root, sourceBox);
  const listScreen = el('div', 'w-screen', hitBox, checkBox, listBox, foot), note = el('p', 'p-note');
  note.id = 'panelWatchNote'; primary.setAttribute('aria-describedby', note.id);
  const root = el('section', 'p-watch', title, errorBox, listScreen, formBox, el('footer', 'panel-actions', back, primary, note));
  root.id = 'panelWatchlist';
  root.setAttribute('aria-label', 'Watchlist');
  view.append(root);

  async function act(action, id) {
    if (action === 'read-copies') {
      const entry = data.entries.find(item => item.id === id);
      if (!check.run()?.active) await offers.check((...known) => nextPage(entry, { guide: data.guide }, ...known), 'Offers read');
      return;
    }
    if (action === 'stop-copies') { await offers.cancel(); return; }
    if (check.handles(action)) { await check.act(action, id); return; }
    const asked = data.deleting;
    data.error = '';
    try {
      if (action === 'load-guide') {
        if (data.loading) return;
        data.loading = true; draw(); announce('Loading the prices');
        const result = await downloadPriceGuide({ guides: createGuideStore({ storage: host.storage }) });
        data.loading = false;
        if (result.ok) { data.guide = result.cache; toast('Card names and prices are loaded'); } else data.error = result.error;
      } else if (action === 'load-history') { prices.update({ force: true }); return; }
      else if (action === 'open') { given = null; form = { ...WATCH_FORM_DEFAULTS }; data.formOpen = true; data.editing = ''; buildForm(); }
      else if (action === 'edit') {
        const entry = data.entries.find(item => item.id === id);
        given = null; form = formFromWatch(entry, data.guide); data.formOpen = true; data.editing = id; data.deleting = ''; buildForm(entry);
      }
      else if (action === 'close') closeForm();
      else if (action === 'save') { formBox.querySelector('form').requestSubmit(); return; }
      else if (action === 'prices') { if (!openPrices(data.entries.find(item => item.id === id))) data.error = 'No daily prices for this card.'; }
      else if (action === 'ask-delete') data.deleting = id;
      else if (action === 'toggle') await store.setPaused(id, !data.entries.find(entry => entry.id === id).paused);
      else if (action === 'delete') { await store.remove(id); data.deleting = ''; if (data.editing === id) closeForm(); toast('This card is not watched any more'); }
      if (action === 'toggle' || action === 'delete') await refresh();
    } catch (error) { data.error = error.message || 'Could not update the watchlist.'; }
    draw();
    // The question and its answers take each other's place.
    if (action === 'ask-delete') focusKey(id ? `keep-${id}` : `delete-${asked}`);
  }

  const focusKey = key => [...hitBox.querySelectorAll('button'), ...listBox.querySelectorAll('button')].find(node => node.dataset.key === key)?.focus({ preventScroll: true });

  function closeForm() {
    const wasOpen = data.formOpen;
    data.formOpen = false; data.editing = ''; opened = null; formBox.replaceChildren();
    if (wasOpen) { draw(); primary.focus(); }
    // The form was opened from another screen: go back there.
    const back = done;
    done = null;
    back?.();
  }

  let opened = null; // the open form (panel-watch-form.mjs)
  function buildForm(entry = null) {
    const taken = 'You already watch this card with this printing and foil choice.';
    opened = createWatchForm({
      form, entry, given, captures, read: () => data, loadGuide: () => act('load-guide'), changed: drawFooter,
      submit: async values => {
        if (entry) {
          try { await store.update(entry.id, watchEdits(entry, values)); }
          catch (error) { throw error.field === 'printing' ? new Error(taken) : error; }
        } else if (!(await store.add(watchFromForm(values))).added) throw new Error(taken);
        toast(entry ? 'Changes saved' : `KAIKATA watches ${values.name} for you`);
        await act('close');
        await refresh();
      }
    });
    formBox.replaceChildren(opened.node);
    draw();
    opened.focus();
  }
  // The button of the form waits for a card and a price, and says which is missing.
  function drawFooter() {
    const state = data.formOpen ? formState(form, data.alerts) : { disabled: false, note: data.entries.length ? '' : 'You only need a card and a price.' };
    primary.disabled = state.disabled;
    note.textContent = state.note; note.hidden = !state.note;
  }

  function draw() {
    const model = shown();
    title.textContent = model.title;
    listScreen.hidden = model.formOpen;
    formBox.hidden = !model.formOpen;
    back.hidden = !model.formOpen;
    // A failed load of newer prices is a problem of this screen; a day that is missing at the source only stands at the prices.
    const history = prices && priceHistoryLine(prices.status(), model.guide.names), failed = !model.formOpen && prices?.status().state === 'failed' && model.guide.loaded && model.guide.age !== 'today' && model.watches.length > 0;
    const needs = [model.error && { key: 'watch-error', title: 'That did not work', text: model.error },
      failed && { key: 'watch-prices', title: 'Today’s prices could not be loaded', text: `You see the prices from ${model.guide.age}. A card may have reached your price since then. ${history.text}`, actions: [{ action: 'load-history', label: 'Try again' }] },
      ...(model.formOpen ? [] : model.box?.needs || [])].filter(Boolean);
    errorBox.hidden = !needs.length;
    mountView(errorBox, needs, list => [needBox(list, action => act(action))]);
    checkBox.hidden = !model.box;
    mountView(checkBox, model.box, one => checkBoxNodes(one, act));
    const width = view.clientWidth - 56, isHit = group => group.id === 'hit';
    mountView(hitBox, model.groups.filter(isHit), groups => groups.map(group => groupNode(group, act, width)));
    mountView(listBox, { groups: model.groups.filter(group => !isHit(group)), empty: !model.watches.length }, ({ groups, empty }) => (empty ? emptyNodes() : groups.map(group => groupNode(group, act, width))));
    foot.hidden = !model.watches.length && model.guide.names;
    shocks.root.hidden = !model.watches.length;
    mountView(sourceBox, { guide: model.guide, history }, one => [sourceNode(one, act, () => act('load-history'))]);
    shocks.draw(data);
    primary.replaceChildren(...(model.formOpen ? [] : [icon('plus')]), model.primary.label);
    drawFooter();
    if (data.formOpen) opened?.refresh();
  }
  // The stored history of the watched cards, for the line in an opened row.
  async function loadHistory() {
    if (!prices || !hasCardNames(data.guide)) return;
    const lookup = lookupFor(data.guide);
    const ids = [...new Set(data.entries.flatMap(({ printing }) =>
      printingIds(data.guide, printing.metacardId || lookup.productFor(printing.productId)?.idMetacard, printing.productId || 'any')))];
    const key = JSON.stringify([ids, prices.status().lastDay, prices.status().jumps, data.guide.priceGuideCreatedAt]);
    if (key === historyKey) return;
    historyKey = key;
    const history = await prices.historyFor(ids);
    if (key === historyKey) { data.history = history; draw(); onHistory(); }
  }
  prices?.onChange(() => { draw(); loadHistory(); });
  draw();
  return {
    redraw: draw,
    // How many watched cards made a sudden move lately, as their rows and the Price Guide show it.
    jumped: () => new Set(watchlistModel(data).watches.filter(watch => watch.chart?.jumped).map(watch => watch.name)).size,
    // The watch form filled in for a card seen elsewhere ({ id } edits that watch). onDone: saved or left.
    openForm(prefill, onDone) {
      done = onDone;
      data.deleting = '';
      if (prefill.id) { act('edit', prefill.id); return; }
      const { metacardId, name, productId, finish, price, language = WATCH_FORM_DEFAULTS.language, expansion, source } = prefill;
      given = prefill;
      form = { ...WATCH_FORM_DEFAULTS, query: name, metacardId, name, printing: productId ? 'one' : 'any', productId, finish, price, language,
        ...(expansion ? { expansion } : {}), ...(source ? { source } : {}) };
      data.formOpen = true; data.editing = '';
      buildForm();
    },
    // Home or the Price Guide is opened while a form from another screen is up: it is dropped.
    dropForm() { if (done) { done = null; closeForm(); } },
    // Called with fresh storage data; an open form keeps what the user typed.
    update({ guide = null, entries, alerts = null, readings, home, error = '' }) {
      Object.assign(data, { guide, alerts, ...(entries ? { entries } : {}), ...(readings ? { readings } : {}), ...(home ? { home } : {}), ...(error ? { error } : {}) });
      draw();
      loadHistory();
    }
  };
}
