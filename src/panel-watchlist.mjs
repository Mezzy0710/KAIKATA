// Watchlist view of the side panel. Rules, storage, price hits and the download are the existing
// watchlist, alert and price-guide modules; this file only shows them.
import { createWatchlistStore } from './watchlist.mjs';
import { alertText } from './watchlist-alerts.mjs';
import { parseCents } from './watchlist-ui.mjs?v=20261224g';
import { createPriceGuideLookup } from './price-guide.mjs';
import { createRawStorageAdapter, describePriceGuide, downloadPriceGuide } from './price-guide-loader.mjs';
import { dataAge, hitRuleIds } from './panel-home.mjs?v=20261224g';
import { alertBox, badge, button, disclosure, el, mountView, panelMoney, select, conditionText } from './panel-view.mjs?v=20261224g';
import { initShockEmails } from './panel-shock-emails.mjs';

const CONDITIONS = [['M', 'Mint'], ['NM', 'Near Mint'], ['EX', 'Excellent'], ['GD', 'Good'], ['LP', 'Light Played'], ['PL', 'Played'], ['PO', 'Poor']];
const LANGUAGES = ['English', 'French', 'German', 'Spanish', 'Italian', 'Simplified Chinese', 'Japanese', 'Portuguese', 'Russian', 'Korean', 'Traditional Chinese'];
const MAX_RESULTS = 8;

export const WATCH_FORM_DEFAULTS = Object.freeze({
  query: '', metacardId: '', name: '', printing: 'any', productId: '', condition: 'EX', language: 'English', finish: 'nonfoil', price: ''
});

const lookups = new WeakMap(), nameLists = new WeakMap();
function lookupFor(guide) {
  if (!guide) return null;
  if (!lookups.has(guide)) lookups.set(guide, createPriceGuideLookup(guide));
  return lookups.get(guide);
}
export const hasCardNames = guide => Boolean(guide?.names && Object.keys(guide.names).length);

export function searchCards(guide, query) {
  const wanted = String(query || '').trim().toLowerCase();
  if (wanted.length < 2 || !hasCardNames(guide)) return [];
  if (!nameLists.has(guide)) nameLists.set(guide, Object.entries(guide.names).map(([metacardId, name]) => ({ metacardId, name, lower: name.toLowerCase() })));
  const rank = card => card.lower === wanted ? 0 : card.lower.startsWith(wanted) ? 1 : 2;
  return nameLists.get(guide).filter(card => card.lower.includes(wanted))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .slice(0, MAX_RESULTS).map(({ metacardId, name }) => ({ metacardId, name }));
}

// Lowest and trend price in euros from the daily guide: one printing, or the lowest over all.
export function guidePrices(guide, { productId, metacardId } = {}, foil = false) {
  const lookup = lookupFor(guide);
  const ids = productId ? [productId] : metacardId && lookup ? lookup.printingsOf(metacardId).map(product => product.idProduct) : [];
  const lowest = read => {
    const values = lookup ? ids.map(idProduct => lookup[read]({ idProduct, foil })).filter(value => value !== null) : [];
    return values.length ? Math.min(...values) : null;
  };
  return { low: lowest('lowFor'), trend: lowest('trendFor') };
}

// The product list has set numbers but no set names. Pages the user already read name some sets.
export function printingOptions(guide, metacardId, foil = false, captures = null) {
  const lookup = lookupFor(guide);
  if (!lookup || !metacardId) return [];
  const setNames = new Map();
  const seen = [...(captures?.lists || []).flatMap(list => list.capture?.data.wants || []),
    ...(captures?.wizard?.data.sellers || []).flatMap(seller => seller.articles || [])];
  for (const item of seen) {
    const set = lookup.productFor(item.idProduct)?.idExpansion;
    if (item.expansion && set != null) setNames.set(set, item.expansion);
  }
  return lookup.printingsOf(metacardId).map(product => {
    const { trend } = guidePrices(guide, { productId: product.idProduct }, foil);
    const set = setNames.get(product.idExpansion);
    return { named: Boolean(set), set: Number(product.idExpansion) || 0, option: [String(product.idProduct), `${set || `Set no. ${product.idExpansion ?? '?'}`} · trend ${panelMoney(trend)}`] };
  }).sort((a, b) => b.named - a.named || b.set - a.set).map(item => item.option);
}

export function watchFromForm(form) {
  if (!form.metacardId) throw new Error('Choose a card from the search results.');
  if (form.printing === 'one' && !form.productId) throw new Error('Choose a printing.');
  const targetCents = parseCents(form.price);
  if (!targetCents) throw new Error('Enter a price above €0, for example 28.00.');
  return {
    cardName: form.name,
    printing: form.printing === 'one' ? { productId: form.productId } : { metacardId: form.metacardId, name: form.name },
    finish: form.finish, quantity: 1, targetCents, targetBasis: 'unit',
    filters: { condition: form.condition, ...(form.language ? { language: form.language } : {}) }, source: 'product'
  };
}

// The form for a saved watch. The card itself stays; everything the form shows can change.
export function formFromWatch(entry, guide = null) {
  const { productId = '', metacardId } = entry.printing;
  const card = metacardId || (productId && lookupFor(guide)?.productFor(productId)?.idMetacard);
  return {
    query: entry.cardName, metacardId: card ? String(card) : '', name: entry.cardName, printing: productId ? 'one' : 'any', productId,
    condition: entry.filters.condition || '', language: entry.filters.language || '', finish: entry.finish, price: (entry.targetCents / 100).toFixed(2)
  };
}

// What to store for an edited watch. Settings this form does not show (copies, delivered total,
// seller country and rating, paused) stay as they were.
export function watchEdits(entry, form) {
  const targetCents = parseCents(form.price);
  if (!targetCents) throw new Error('Enter a price above €0, for example 28.00.');
  if (form.printing === 'one' ? !form.productId : !form.metacardId) throw new Error('Choose a printing.');
  const { condition, language, ...others } = entry.filters;
  return {
    printing: form.printing === 'any' ? { metacardId: form.metacardId, name: entry.cardName }
      : form.productId === entry.printing.productId ? entry.printing : { productId: form.productId },
    finish: form.finish, targetCents,
    filters: { ...others, ...(form.condition ? { condition: form.condition } : {}), ...(form.language ? { language: form.language } : {}) }
  };
}

export function formHint(guide, form, alerts) {
  const prices = form.metacardId && (form.printing === 'any' || form.productId)
    ? guidePrices(guide, form.printing === 'one' ? { productId: form.productId } : { metacardId: form.metacardId }, form.finish === 'foil') : null;
  const now = prices ? `Trend now ${panelMoney(prices.trend)} · lowest ${panelMoney(prices.low)}. ` : '';
  if (form.printing === 'any') return `${now}Prices show here. Price hits need one printing for now.`;
  return `${now}Price hits show here${alerts?.enabled ? ' and as a Chrome notification.' : '. Chrome notifications are off.'}`;
}

export function watchlistModel({ guide = null, entries = [], alerts = null, loading = false, error = '', deleting = '', formOpen = false, editing = '', now = Date.now() } = {}) {
  const info = describePriceGuide(guide, now);
  const hits = hitRuleIds(entries, alerts, now);
  const order = { hit: 0, watching: 1, paused: 2 };
  const watches = entries.map(entry => {
    const { low, trend } = guidePrices(guide, entry.printing, entry.finish === 'foil');
    const state = entry.paused ? 'paused' : hits.has(entry.id) ? 'hit' : 'watching';
    const latest = state === 'hit' && (alerts?.history || []).filter(item => item.ruleId === entry.id).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || b.observedAt - a.observedAt)[0];
    const target = entry.targetCents / 100, any = !entry.printing.productId;
    return {
      id: entry.id, name: entry.cardName, state,
      sub: [entry.targetBasis === 'delivered' ? `Below ${panelMoney(target)} delivered for ${entry.quantity}` : `Below ${panelMoney(target)}`,
        conditionText(entry.filters.condition), entry.filters.language || 'Any language',
        any ? 'Any printing' : entry.printing.expansion || 'One printing', entry.finish === 'foil' && 'Foil'].filter(Boolean).join(' · '),
      low: panelMoney(low), trend: panelMoney(trend), reached: low !== null && entry.targetBasis === 'unit' && Math.round(low * 100) <= entry.targetCents,
      hit: latest ? alertText(latest) : '', any, deleting: deleting === entry.id
    };
  }).sort((a, b) => order[a.state] - order[b.state]);
  return {
    guide: {
      loaded: info.loaded, stale: info.stale, loading, names: hasCardNames(guide),
      text: info.loaded ? `Cardmarket price guide · loaded ${dataAge(guide.savedAt, now)}` : 'Cardmarket price guide · not loaded'
    },
    error, watches, formOpen,
    primary: formOpen ? { label: editing ? 'Save changes' : 'Save watch', action: 'save' } : { label: '+ New watch', action: 'open' }
  };
}

const STATES = { hit: ['success', 'bell', 'Price hit'], watching: ['muted', 'eye', 'Watching'], paused: ['muted', 'pause', 'Paused'] };

function watchNode(watch, act) {
  const price = (label, value, good) => el('span', '', el('span', 'p-hint', label), el('strong', good ? 'p-good' : '', value));
  const actions = watch.deleting
    ? [el('span', 'p-grow', 'Delete this watch?'), button('btn btn-sm btn-destructive', 'Delete', () => act('delete', watch.id), `confirm-${watch.id}`),
      button('btn btn-sm btn-outline', 'Keep', () => act('ask-delete', ''), `keep-${watch.id}`)]
    : [button('btn btn-sm btn-outline', 'Edit', () => act('edit', watch.id), `edit-${watch.id}`),
      button('btn btn-sm btn-outline', watch.state === 'paused' ? 'Resume' : 'Pause', () => act('toggle', watch.id), `toggle-${watch.id}`),
      button('btn btn-sm btn-ghost', 'Delete', () => act('ask-delete', watch.id), `delete-${watch.id}`)];
  const node = disclosure(`watch-${watch.id}`, watch.state === 'hit',
    [el('span', 'p-min', el('span', 'title p-block', watch.name), el('span', 'p-hint', watch.sub)), badge(...STATES[watch.state])],
    [el('div', 'p-pad p-stack',
      el('div', 'p-grid2', price('Lowest offer', watch.low, watch.reached), price('Trend price', watch.trend)),
      watch.any && el('p', 'p-hint', 'Lowest over all printings in the daily guide, in any condition and language.'),
      watch.hit && alertBox('success', '', watch.hit), el('div', 'p-row', ...actions))]);
  node.dataset.panelWatch = watch.id;
  return node;
}

export function initPanelWatchlist({ host, view, onHome, toast, captures = () => null, refresh = async () => {} }) {
  const store = createWatchlistStore({ storage: host.storage });
  const data = { guide: null, entries: [], alerts: null, loading: false, error: '', deleting: '', formOpen: false, editing: '' };
  let form = { ...WATCH_FORM_DEFAULTS };

  const back = button('back', '⌂ Home · Watchlist', onHome);
  const guideBox = el('div', 'p-stack'), formBox = el('div'), listBox = el('div', 'p-stack');
  const shocks = initShockEmails({ storage: host.storage, toast, captures });
  const primary = button('btn btn-primary btn-block', '', () => act(watchlistModel(data).primary.action));
  primary.id = 'panelWatchPrimary';
  const root = el('section', 'p-watch', el('div', 'p-pad', el('div', 'crumb', back)), el('div', 'p-pad p-stack p-grow', guideBox, formBox, listBox, shocks.root), el('footer', 'panel-actions', primary));
  root.id = 'panelWatchlist';
  root.setAttribute('aria-label', 'Watchlist');
  view.append(root);

  async function act(action, id) {
    data.error = '';
    try {
      if (action === 'load-guide') {
        if (data.loading) return;
        data.loading = true; draw();
        const result = await downloadPriceGuide({ storage: createRawStorageAdapter(host.storage) });
        data.loading = false;
        if (result.ok) { data.guide = result.cache; toast('Daily prices updated'); } else data.error = result.error;
      } else if (action === 'open') { form = { ...WATCH_FORM_DEFAULTS }; data.formOpen = true; data.editing = ''; buildForm(); }
      else if (action === 'edit') {
        const entry = data.entries.find(item => item.id === id);
        form = formFromWatch(entry, data.guide); data.formOpen = true; data.editing = id; data.deleting = ''; buildForm(entry);
      }
      else if (action === 'close') closeForm();
      else if (action === 'save') { formBox.querySelector('form').requestSubmit(); return; }
      else if (action === 'ask-delete') data.deleting = id;
      else if (action === 'toggle') await store.setPaused(id, !data.entries.find(entry => entry.id === id).paused);
      else if (action === 'delete') { await store.remove(id); data.deleting = ''; if (data.editing === id) closeForm(); toast('Watch deleted'); }
      if (action === 'toggle' || action === 'delete') await refresh();
    } catch (error) { data.error = error.message || 'Could not update the watchlist.'; }
    draw();
  }

  function closeForm() { data.formOpen = false; data.editing = ''; formBox.replaceChildren(); }

  let refreshForm = () => {};
  function buildForm(entry = null) {
    const field = (id, label, ...nodes) => {
      const caption = el('label', 'p-label', label);
      caption.htmlFor = id;
      const control = nodes.find(node => node.matches?.('input,select'));
      if (control) control.id = id;
      return el('div', 'p-field', caption, ...nodes);
    };
    const set = (key, after = refreshForm) => value => { form[key] = value; after(); };
    const query = el('input', 'p-input');
    query.type = 'search'; query.autocomplete = 'off'; query.placeholder = 'Search by card name';
    const results = el('div', 'list p-results'), cardHint = el('span', 'p-hint'), load = el('div');
    const seg = el('div', 'p-seg'), printing = el('div', 'p-field'), hint = el('p', 'p-hint'), problem = el('div');
    seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Printing');
    for (const [value, label] of [['any', 'Any printing'], ['one', 'One printing']]) {
      const choice = button('', label, () => { form.printing = value; refreshForm(); });
      choice.dataset.printing = value;
      seg.append(choice);
    }
    const price = el('input', 'p-input');
    price.inputMode = 'decimal'; price.placeholder = '28.00'; price.value = form.price;
    price.addEventListener('input', () => { form.price = price.value; });
    query.addEventListener('input', () => {
      form.query = query.value;
      const exact = searchCards(data.guide, form.query).find(card => card.name.toLowerCase() === form.query.trim().toLowerCase());
      choose(exact, false);
    });
    function choose(card, fill = true) {
      Object.assign(form, { metacardId: card?.metacardId || '', name: card?.name || '', productId: '' });
      if (fill) { form.query = query.value = card.name; query.focus(); }
      refreshForm();
    }
    refreshForm = () => {
      if (entry && !form.metacardId) form.metacardId = formFromWatch(entry, data.guide).metacardId;
      const names = entry ? Boolean(data.guide) : hasCardNames(data.guide), found = entry || form.metacardId ? [] : searchCards(data.guide, form.query);
      query.disabled = !names;
      load.replaceChildren(...(names ? [] : [alertBox('info', '', entry ? 'Load daily prices to choose another printing.' : 'Load daily prices to search cards by name.'),
        Object.assign(button('btn btn-outline', data.loading ? 'Loading…' : 'Load daily prices', () => act('load-guide')), { disabled: data.loading })]));
      load.className = names ? '' : 'p-stack';
      results.hidden = !found.length;
      results.replaceChildren(...found.map(card => {
        const node = button('p-result', card.name, () => choose(card));
        node.dataset.metacard = card.metacardId;
        return node;
      }));
      cardHint.textContent = names && form.query.trim().length > 1 && !form.metacardId && !found.length ? 'No card with this name.' : 'Search by name. No product ID needed.';
      for (const choice of seg.children) {
        choice.setAttribute('aria-pressed', String(choice.dataset.printing === form.printing));
        // Without the daily prices, a watch on one printing does not know the card's other printings.
        choice.disabled = Boolean(entry) && choice.dataset.printing === 'any' && !form.metacardId;
      }
      if (form.printing === 'any') printing.replaceChildren(el('span', 'p-hint', 'Compares all printings with the same condition, language and foil.'));
      else {
        const options = printingOptions(data.guide, form.metacardId, form.finish === 'foil', captures());
        const own = entry?.printing.productId;
        if (own && !options.some(([id]) => id === own)) options.unshift([own, entry.printing.expansion || 'Saved printing']);
        if (!options.some(([id]) => id === form.productId)) form.productId = options[0]?.[0] || '';
        printing.replaceChildren(options.length ? select(options, form.productId, value => { form.productId = value; refreshForm(); }, { label: 'Printing' })
          : el('span', 'p-hint', entry ? 'No printings found in the daily prices.' : 'Choose a card first.'));
      }
      hint.textContent = formHint(data.guide, form, data.alerts);
    };
    const conditions = entry && !entry.filters.condition ? [['', 'Any'], ...CONDITIONS] : CONDITIONS;
    const languages = [['', 'Any'], ...LANGUAGES.map(name => [name, name])];
    if (form.language && !LANGUAGES.includes(form.language)) languages.push([form.language, form.language]);
    const priceLabel = entry?.targetBasis === 'delivered' ? `Delivered total for ${entry.quantity}, below` : 'Price per card, below';
    const node = el('form', 'card p-pad p-stack',
      el('div', 'p-between', el('h3', 'p-title', entry ? `Edit ${entry.cardName}` : 'New watch'), button('link-btn', 'Cancel', () => act('close'))),
      load, !entry && field('panelWatchCard', 'Card', query, results, cardHint),
      el('div', 'p-field', el('span', 'p-label', 'Printing'), seg, printing),
      el('div', 'p-grid2', field('panelWatchCondition', 'Condition, at least', select(conditions, form.condition, set('condition'))),
        field('panelWatchLanguage', 'Language', select(languages, form.language, set('language')))),
      el('div', 'p-grid2', field('panelWatchFoil', 'Foil', select([['nonfoil', 'Non-foil'], ['foil', 'Foil']], form.finish, set('finish', () => refreshForm()))),
        field('panelWatchPrice', priceLabel, price)),
      hint, problem);
    node.id = 'panelWatchForm'; node.noValidate = true;
    let saving = false;
    node.addEventListener('submit', async event => {
      event.preventDefault();
      if (saving) return;
      saving = true;
      try {
        const taken = 'You already watch this card with this printing and foil choice.';
        if (entry) {
          try { await store.update(entry.id, watchEdits(entry, form)); }
          catch (error) { throw error.field === 'printing' ? new Error(taken) : error; }
        } else if (!(await store.add(watchFromForm(form))).added) throw new Error(taken);
        toast(entry ? 'Changes saved' : 'Watch saved');
        await act('close');
        await refresh();
      } catch (error) { problem.replaceChildren(alertBox('danger', '', error.message || 'Could not save this watch.')); }
      finally { saving = false; }
    });
    formBox.replaceChildren(node);
    refreshForm();
    (entry ? price : query.disabled ? primary : query).focus();
  }

  function draw() {
    const model = watchlistModel(data);
    mountView(guideBox, { guide: model.guide, error: model.error }, ({ guide, error }) => {
      const load = button('icon-btn', guide.loading ? '…' : '⟳', () => act('load-guide'), 'load-guide');
      load.id = 'panelGuideLoad'; load.disabled = guide.loading;
      load.setAttribute('aria-label', guide.loaded ? 'Refresh daily prices' : 'Load daily prices');
      load.dataset.tip = "Downloads Cardmarket's public price guide (about 47 MB). Used for trend prices and for the card search.";
      const state = guide.loading ? el('span', 'p-hint', 'Loading')
        : !guide.loaded ? badge('muted', 'clock', 'Not loaded') : guide.stale ? badge('warning', 'clock', 'Old') : badge('success', 'check', 'Current');
      return [error && alertBox('danger', '', error), el('div', 'card p-pad p-between',
        el('span', 'p-min', el('h3', 'p-title', 'Daily prices'), el('span', 'p-hint', guide.text)), el('span', 'p-row', state, load))];
    });
    mountView(listBox, model.watches, watches => [el('p', 'p-label', 'Your watches'),
      ...(watches.length ? watches.map(watch => watchNode(watch, act)) : [el('p', 'p-hint', 'No watches yet. Add a card and the price you want to pay.')]),
      el('p', 'p-hint', 'Tip: the Watch button on a Cardmarket product or wants-list page fills in the card for you, in the KAIKATA tab.')]);
    shocks.draw(data);
    primary.textContent = model.primary.label;
    if (data.formOpen) refreshForm();
  }
  draw();
  return {
    redraw: draw,
    // Called with fresh storage data; an open form keeps what the user typed.
    update({ guide = null, entries, alerts = null, error = '' }) {
      Object.assign(data, { guide, alerts, ...(entries ? { entries } : {}), ...(error ? { error } : {}) });
      draw();
    }
  };
}
