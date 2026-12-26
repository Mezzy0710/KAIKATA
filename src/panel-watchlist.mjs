// Watchlist view of the side panel. Rules, storage, price hits and the download are the existing
// watchlist, alert and price-guide modules; this file only shows them.
import { createWatchlistStore } from './watchlist.mjs';
import { alertText } from './watchlist-alerts.mjs';
import { hasCardNames } from './price-guide.mjs';
import { createGuideStore } from './guide-store.mjs';
import { describePriceGuide, downloadPriceGuide } from './price-guide-loader.mjs';
import { createdAtMs } from './price-files.mjs';
import { GUIDE_MAX_AGE_MS } from './price-hit.mjs';
import { checkedHit, DEFAULT_HOME, nextPage } from './watch-check.mjs?v=20261227c1';
import { checkBoxModel, checkBoxNodes, costNodes, costsModel, createWatchCheck } from './panel-watch-check.mjs?v=20261227c1';
import { dataAge } from './panel-home.mjs?v=20261227c1';
import { alertBox, button, disclosure, el, icon, mountView, pageLink, panelMoney, select, conditionText } from './panel-view.mjs?v=20261227c1';
import { announce, announceTyped } from './panel-a11y.mjs';
import { initShockEmails } from './panel-shock-emails.mjs';
import { conditionPill } from './panel-icons.mjs?v=20261227c1';
import { productPageAddress } from './seller-page-address.mjs?v=20261227c1';
import { editionName, isPlayableVersion } from './edition-names.mjs';
import { cameraButton } from './panel-card-picture.mjs?v=20261227c1';
import { lookupFor, searchCards, guidePrices, printingIds, watchChart } from './panel-price-model.mjs?v=20261227c1';
import { chartNode } from './panel-price-view.mjs?v=20261227c1';

// The codes of the cart's condition labels first, then what they mean as a lowest condition.
const CONDITIONS = ['M', 'NM', 'EX', 'GD', 'LP', 'PL'].map(code => [code, `${code === 'M' ? 'MT' : code} · ${conditionText(code)}`]).concat([['PO', 'PO · Poor or better']]);
// Where your price stands on a row's bar, in percent: above it there is room for a dearer card.
const MARK_AT = 66;
const LANGUAGES = ['English', 'French', 'German', 'Spanish', 'Italian', 'Simplified Chinese', 'Japanese', 'Portuguese', 'Russian', 'Korean', 'Traditional Chinese'];
export const WATCH_FORM_DEFAULTS = Object.freeze({
  query: '', metacardId: '', name: '', printing: 'any', productId: '', condition: 'EX', language: 'English', finish: 'nonfoil', price: ''
});

export { searchCards, guidePrices };

export function parseCents(value) {
  const clean = String(value || '').trim().replace(/\s|€/g, '');
  if (!/^\d+(?:[,.]\d{1,2})?$/.test(clean)) return null;
  const cents = Math.round(Number(clean.replace(',', '.')) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

// "Watch with KAIKATA" on a product page names one printing (productId), on a wants list a printing,
// a card (metacardId) or, for "Any expansion", only one of its printings (lookupProductId).
export function watchPrefill(intent) {
  const { productId = '', metacardId = '', expansion = '' } = intent?.printing || {};
  const lookupProductId = String(intent?.lookupProductId || '');
  if (!intent?.cardName || !(productId || metacardId || lookupProductId)) return null;
  return {
    metacardId: String(metacardId), name: String(intent.cardName), productId: String(productId), lookupProductId, expansion,
    finish: intent.finish === 'foil' ? 'foil' : 'nonfoil', price: '', source: intent.source === 'wants' ? 'wants' : 'product'
  };
}

// The card of a printing, once the daily prices know it. An id is never guessed.
export function cardFor(guide, { metacardId = '', productId = '', lookupProductId = '' }) {
  const card = metacardId || lookupFor(guide)?.productFor(productId || lookupProductId)?.idMetacard;
  return card ? String(card) : '';
}

// The product list has set numbers but no set names. A set newer than the bundled list can still
// be named by a page the user already read.
const setName = (idExpansion, seen = '') => editionName(idExpansion) || seen;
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
    const set = setName(product.idExpansion, setNames.get(product.idExpansion));
    return { named: Boolean(set), set: Number(product.idExpansion) || 0, option: [String(product.idProduct), `${set || 'Set unknown'} · trend ${panelMoney(trend)}`] };
  }).sort((a, b) => b.named - a.named || b.set - a.set).map(item => item.option);
}

// What "Any printing" can stand for, one choice each: [product ID, set name, version and trend price].
export function countablePrintings(guide, metacardId, foil = false, captures = null) {
  const lookup = lookupFor(guide);
  if (!lookup || !metacardId) return [];
  const labels = new Map(printingOptions(guide, metacardId, foil, captures));
  const rows = lookup.printingsOf(metacardId).filter(isPlayableVersion);
  const set = row => labels.get(String(row.idProduct)).split(' · ')[0];
  const versions = new Map();
  for (const row of [...rows].sort((a, b) => a.idProduct - b.idProduct)) versions.set(set(row), [...(versions.get(set(row)) || []), row.idProduct]);
  return [...labels].filter(([id]) => rows.some(row => String(row.idProduct) === id)).map(([id, label]) => {
    const [name, trend] = label.split(' · '), same = versions.get(name);
    return [id, same.length > 1 ? `${name}, print ${same.indexOf(Number(id)) + 1}` : name, trend];
  });
}

const anyPrinting = (metacardId, name, excluded) => ({ metacardId, name, ...(excluded?.length ? { excluded } : {}) });

export function watchFromForm(form) {
  // One printing from a page button is complete without its card.
  if (!form.metacardId && !(form.printing === 'one' && form.productId)) throw new Error('Choose a card from the search results.');
  if (form.printing === 'one' && !form.productId) throw new Error('Choose a printing.');
  const targetCents = parseCents(form.price);
  if (!targetCents) throw new Error('Enter a price above €0, for example 28.00.');
  return {
    cardName: form.name,
    printing: form.printing === 'one' ? { productId: form.productId, ...(form.expansion ? { expansion: form.expansion } : {}) }
      : anyPrinting(form.metacardId, form.name, form.excluded),
    finish: form.finish, quantity: 1, targetCents, targetBasis: 'unit',
    filters: { condition: form.condition, ...(form.language ? { language: form.language } : {}) }, source: form.source || 'product'
  };
}

// The form for a saved watch. The card itself stays; everything the form shows can change.
export function formFromWatch(entry, guide = null) {
  const { productId = '', metacardId } = entry.printing;
  const card = metacardId || (productId && lookupFor(guide)?.productFor(productId)?.idMetacard);
  return {
    query: entry.cardName, metacardId: card ? String(card) : '', name: entry.cardName, printing: productId ? 'one' : 'any', productId,
    ...(entry.printing.excluded ? { excluded: entry.printing.excluded } : {}),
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
    printing: form.printing === 'any' ? anyPrinting(form.metacardId, entry.cardName, form.excluded)
      : form.productId === entry.printing.productId ? entry.printing : { productId: form.productId },
    finish: form.finish, targetCents,
    filters: { ...others, ...(form.condition ? { condition: form.condition } : {}), ...(form.language ? { language: form.language } : {}) }
  };
}

export function formHint(guide, form, alerts) {
  const prices = form.metacardId && (form.printing === 'any' || form.productId)
    ? guidePrices(guide, form.printing === 'one' ? { productId: form.productId } : anyPrinting(form.metacardId, form.name, form.excluded), form.finish === 'foil') : null;
  const now = prices ? `Trend now ${panelMoney(prices.trend)} · lowest ${panelMoney(prices.low)}${form.printing !== 'any' ? '' : form.excluded?.length ? ' (cheapest ticked printing)' : ' (cheapest printing)'}. ` : '';
  return `${now}Price hits show here${alerts?.enabled ? ' and as a Chrome notification.' : '. Chrome notifications are off.'}`;
}

// Why the lowest offer and the trend can be far apart, as far as the daily guide lets us say.
export function trendNote(low, trend) {
  if (!low || !trend || Math.abs(low - trend) / trend < 0.3) return '';
  const percent = Math.round(Math.abs(low - trend) / trend * 100);
  return low < trend
    ? `The lowest offer is ${percent}% under the trend price. It may be in a worse condition or another language than you want.`
    : `The lowest offer is ${percent}% over the trend price. The trend comes from past sales and can be out of date for a version that rarely sells.`;
}

// How far a price is from yours, in euros and percent.
export function priceGap(price, targetCents) {
  const cents = Math.round(price * 100) - targetCents;
  if (!cents) return 'at your price';
  const percent = Math.round(Math.abs(cents) / targetCents * 100);
  return `${panelMoney(Math.abs(cents) / 100)} (${percent || '<1'}%) ${cents < 0 ? 'below' : 'above'}`;
}

// The product list, with new cards and sets, only comes with a download on a press.
const NEW_CARDS_AFTER_MS = 14 * 86400000;
const shortDay = day => new Date(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

// One line about the price history, from the status in price-history.mjs.
export function priceHistoryLine({ state, share, firstDay, lastDay, missing, problem, daily }, names) {
  const gap = !missing.length ? '' : missing.length === 1 ? ` ${shortDay(missing[0])} is missing.` : ` ${shortDay(missing[0])} to ${shortDay(missing.at(-1))} are missing.`;
  const problems = {
    version: 'KAIKATA needs an update to read newer prices.', storage: 'Chrome could not save the price history.'
  };
  if (state === 'loading') return { text: `Loading price history · ${Math.round(share * 100)}%`, icon: 'loader', tone: '', action: '', daily };
  if (state === 'empty') return { text: 'No price history yet', icon: 'clock', tone: '', action: names ? 'Load' : '', daily };
  if (state === 'failed') return { text: (problems[problem] || (lastDay ? 'Newer prices could not be loaded.' : 'The price history could not be loaded.')) + gap, icon: 'clock', tone: 'warn', action: 'Try again', daily };
  return gap ? { text: `Price history up to ${shortDay(lastDay)}.${gap}`, icon: 'clock', tone: 'warn', action: 'Try again', daily }
    : { text: `Price history from ${shortDay(firstDay)} to ${shortDay(lastDay)}`, icon: 'check', tone: 'good', action: '', daily };
}

export function watchlistModel({ guide = null, entries = [], alerts = null, loading = false, error = '', deleting = '', formOpen = false, editing = '', history = null, readings = [], records = null, home = DEFAULT_HOME, run = null, now = Date.now() } = {}) {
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
    const gap = delivered || price === null ? '' : priceGap(price, entry.targetCents);
    const status = state === 'paused' ? ['Paused', gap].filter(Boolean).join(' · ')
      : costs?.status || (hit ? (hit.seen ? `Offer seen: ${gap}` : `${gap.replace(/^at/, 'At')}, any condition`)
        : gap && old ? `Was ${gap}` : gap.replace(/^at/, 'At'));
    const printed = setName(lookupFor(guide)?.productFor(productId)?.idExpansion);
    const set = !any && (printed || entry.printing.expansion);
    const left = entry.printing.excluded?.length || 0;
    const limit = delivered ? `${panelMoney(target)} delivered for ${entry.quantity}` : panelMoney(target);
    return {
      id: entry.id, name: entry.cardName, state, productId, set: printed || entry.printing.expansion || '',
      condition: entry.filters.condition || '',
      sub: [`Below ${limit}`, entry.filters.language || 'Any language',
        any ? (left ? `All printings but ${left}` : 'Any printing') : set || 'One printing', entry.finish === 'foil' && 'Foil'].filter(Boolean).join(' · '),
      low: panelMoney(low), trend: panelMoney(trend), apart: trendNote(low, trend), shown: panelMoney(price), seen: Boolean(hit?.seen),
      tone: hit ? 'good' : '',
      status, costs,
      limit: `your price ${limit}`,
      bar: delivered || price === null ? null : Math.min(100, Math.round(price / target * MARK_AT)),
      hit: latest ? alertText(latest) : '', any, left, deleting: deleting === entry.id,
      url: productPageAddress({ productId, language: entry.filters.language, condition: entry.filters.condition, foil: entry.finish === 'foil' }),
      cheapestIn: any && productId ? printed || 'a set not named here' : '',
      chart: watchChart(guide, entry, history)
    };
  }).sort((a, b) => order[a.state] - order[b.state] || b.seen - a.seen);
  const pending = hits.filter(({ entry }) => nextPage(entry, { readings, records, home, guide, now }));
  return {
    box: records ? checkBoxModel({ hits, pending, home, run }) : null, hits, pending,
    guide: {
      loaded: info.loaded, stale: info.stale, loading, names: hasCardNames(guide),
      text: loading ? 'Loading prices' : info.loaded ? `Prices from ${dataAge(createdAtMs(guide.priceGuideCreatedAt), now)}${now - createdAtMs(guide.productListCreatedAt) > NEW_CARDS_AFTER_MS ? ' · refresh to find new cards' : ''}` : 'No daily prices yet'
    },
    error, watches, formOpen,
    title: !formOpen ? 'Watchlist' : editing ? 'Edit watch' : 'New watch',
    primary: formOpen ? { label: editing ? 'Save changes' : 'Save watch', action: 'save' } : { label: 'New watch', action: 'open' }
  };
}

const STATES = { hit: ['bell', 'Price hit'], dear: ['package', 'Price hit, but not worth it delivered'], watching: ['eye', 'Watching'], paused: ['pause', 'Paused'] };

// Price against your own price. The words under the bar say the same, so the bar is decoration.
function gauge(watch) {
  const bar = el('span', `w-gauge ${watch.tone}`.trim()), fill = el('i'), mark = el('u');
  fill.style.width = `${watch.bar}%`;
  mark.style.left = `${MARK_AT}%`;
  bar.append(fill, mark);
  bar.setAttribute('aria-hidden', 'true');
  return bar;
}

// The name opens the card's offers; the rest of the row opens and closes it.
function cardLink(watch) {
  const link = pageLink('w-link', watch.name, watch.url);
  link.title = 'Open the offers on Cardmarket';
  link.dataset.key = `offers-${watch.id}`;
  return link;
}

function watchNode(watch, act, width) {
  const price = (label, value) => el('span', '', el('span', 'p-hint', label), el('strong', '', value));
  const actions = watch.deleting
    ? [el('span', 'p-grow', 'Delete this watch?'), button('btn btn-sm btn-destructive', 'Delete', () => act('delete', watch.id), `confirm-${watch.id}`),
      button('btn btn-sm btn-outline', 'Keep', () => act('ask-delete', ''), `keep-${watch.id}`)]
    : [pricesButton(watch, act), button('btn btn-sm btn-outline', 'Edit', () => act('edit', watch.id), `edit-${watch.id}`),
      button('btn btn-sm btn-outline', watch.state === 'paused' ? 'Resume' : 'Pause', () => act('toggle', watch.id), `toggle-${watch.id}`),
      button('btn btn-sm btn-ghost', 'Delete', () => act('ask-delete', watch.id), `delete-${watch.id}`)];
  const [glyph, words] = STATES[watch.state];
  const tone = watch.tone ? ` ${watch.tone}` : '';
  const node = disclosure(`watch-${watch.id}`, watch.deleting,
    [cameraButton({ productId: watch.productId, name: watch.name, set: watch.set, key: `watch-${watch.id}` }),
      el('span', `w-glyph${tone}`, icon(glyph), el('span', 'sr-only', words)),
      el('span', 'w-name', watch.url ? cardLink(watch) : watch.name, watch.condition && conditionPill(watch.condition)),
      el('span', `w-low${tone}`, el('span', 'sr-only', watch.seen ? 'Seen offer ' : 'Lowest price '), watch.shown),
      el('span', 'w-under', watch.bar === null ? null : gauge(watch), el('span', 'w-meta', el('span', `w-gap${tone}`, watch.status), el('span', '', watch.limit)))],
    [el('div', 'p-pad p-stack',
      watch.costs && costNodes(watch.costs),
      watch.chart && chartNode(watch.chart, width, `watch-chart-${watch.id}`),
      watch.chart?.lead && el('p', 'p-hint', 'This printing is new in the price history. The line shows the cheapest of the others.'),
      el('p', 'p-hint w-sub', watch.condition ? conditionPill(watch.condition) : null,
        el('span', '', `${watch.condition && watch.condition !== 'M' ? 'or better · ' : ''}${watch.condition ? '' : 'Any condition · '}${watch.sub}`)),
      el('div', 'p-grid2', price('Lowest in price guide', watch.low), price('Trend price', watch.trend)),
      watch.apart && el('p', 'p-hint', watch.apart),
      !watch.seen && el('p', 'p-hint', watch.any
        ? `Both prices are of the cheapest ${watch.left ? 'ticked ' : ''}printing${watch.cheapestIn ? `, ${watch.cheapestIn}` : ''}. They cover any country, condition and language.`
        : 'The daily guide shows the lowest price in any country, condition and language. When you read a seller who has it as you want it, this row says "Offer seen".'),
      watch.hit && alertBox('success', '', watch.hit), el('div', 'p-row', ...actions))]);
  node.className += ' w-row';
  node.dataset.panelWatch = watch.id;
  return node;
}

function pricesButton(watch, act) {
  const node = button('btn btn-sm btn-outline', '', () => act('prices', watch.id), `prices-${watch.id}`);
  node.append(icon('chart'), 'Prices');
  return node;
}

// "Any printing": a checkbox per printing. An unticked one never counts. Rebuilt only when the list itself
// changes, so a press keeps its place while prices are redrawn.
function printingChoice(form, changed) {
  const summary = el('summary', 'w-count'), list = el('div', 'w-prints');
  const node = el('details', 'w-printings', summary,
    el('p', 'p-hint', 'Untick the printings you do not want. Printings released later count too.'), list);
  let shown = '', boxes = [], first = true;
  const sync = () => {
    const out = form().excluded || [];
    let count = 0;
    for (const box of boxes) { box.checked = !out.includes(box.value); if (box.checked) count++; }
    summary.textContent = count === boxes.length ? `All ${count} printings count` : `${count} of ${boxes.length} printings count`;
  };
  return {
    node,
    update(printings, name) {
      node.hidden = printings.length < 2;
      if (node.hidden) return;
      if (first) { node.open = Boolean(form().excluded?.length); first = false; }
      const signature = JSON.stringify(printings);
      if (signature !== shown) {
        shown = signature;
        boxes = [];
        list.replaceChildren(...printings.map(([id, set, trend]) => {
          const box = el('input');
          box.type = 'checkbox'; box.value = id; box.dataset.key = `counts-${id}`;
          box.addEventListener('change', () => {
            const out = new Set(form().excluded || []);
            if (box.checked) out.delete(id); else out.add(id);
            if (boxes.every(one => out.has(one.value))) { box.checked = true; announce('At least one printing has to count.'); return; }
            form().excluded = [...out];
            sync(); changed();
          });
          boxes.push(box);
          return el('div', 'w-print', cameraButton({ productId: id, name, set, key: `counts-${id}` }),
            el('label', 'p-check', box, el('span', 'p-min', el('span', 'p-block', set), el('span', 'p-hint', trend))));
        }));
      }
      sync();
    }
  };
}

export function initPanelWatchlist({ host, view, toast, pictures, captures = () => null, refresh = async () => {}, prices = null, openPrices = () => false, onHistory = () => {}, records = () => null, ...running }) {
  const store = createWatchlistStore({ storage: host.storage });
  const data = { guide: null, entries: [], alerts: null, loading: false, error: '', deleting: '', formOpen: false, editing: '', history: null, readings: [], home: DEFAULT_HOME };
  const shown = () => watchlistModel({ ...data, records: records(), run: check.run() });
  const check = createWatchCheck({ host, records, refresh, redraw: () => draw(), read: () => ({ ...shown(), home: data.home, guide: data.guide }), ...running });
  let done = null, historyKey = '', given = null; // the card a page or screen filled in
  let form = { ...WATCH_FORM_DEFAULTS };

  const guideBox = el('div'), historyBox = el('div'), formBox = el('div'), listBox = el('div', 'w-list'), checkBox = el('div', 'w-check'), errorBox = el('div', 'p-pad');
  const shocks = initShockEmails({ storage: host.storage, toast, captures });
  const title = el('h2', 'step-title', 'Watchlist');
  title.dataset.screen = '';
  const back = button('btn btn-outline', '', () => act('close'));
  back.append(icon('left'), 'Back');
  const primary = button('btn btn-primary btn-block', '', () => act(watchlistModel(data).primary.action));
  primary.id = 'panelWatchPrimary';
  const listScreen = el('div', 'w-screen', checkBox, listBox, guideBox, historyBox, el('div', 'w-shocks', shocks.root));
  const root = el('section', 'p-watch', title, errorBox, listScreen, formBox, el('footer', 'panel-actions', back, primary));
  root.id = 'panelWatchlist';
  root.setAttribute('aria-label', 'Watchlist');
  view.append(root);

  async function act(action, id) {
    if (check.handles(action)) { await check.act(action, id); return; }
    const asked = data.deleting;
    data.error = '';
    try {
      if (action === 'load-guide') {
        if (data.loading) return;
        data.loading = true; draw(); announce('Loading prices');
        const result = await downloadPriceGuide({ guides: createGuideStore({ storage: host.storage }) });
        data.loading = false;
        if (result.ok) { data.guide = result.cache; toast('Daily prices updated'); } else data.error = result.error;
      } else if (action === 'open') { given = null; form = { ...WATCH_FORM_DEFAULTS }; data.formOpen = true; data.editing = ''; buildForm(); }
      else if (action === 'edit') {
        const entry = data.entries.find(item => item.id === id);
        given = null; form = formFromWatch(entry, data.guide); data.formOpen = true; data.editing = id; data.deleting = ''; buildForm(entry);
      }
      else if (action === 'close') closeForm();
      else if (action === 'save') { formBox.querySelector('form').requestSubmit(); return; }
      else if (action === 'prices') { if (!openPrices(data.entries.find(item => item.id === id))) data.error = 'No daily prices for this card.'; }
      else if (action === 'ask-delete') data.deleting = id;
      else if (action === 'toggle') await store.setPaused(id, !data.entries.find(entry => entry.id === id).paused);
      else if (action === 'delete') { await store.remove(id); data.deleting = ''; if (data.editing === id) closeForm(); toast('Watch deleted'); }
      if (action === 'toggle' || action === 'delete') await refresh();
    } catch (error) { data.error = error.message || 'Could not update the watchlist.'; }
    draw();
    // The question and its answers take each other's place.
    if (action === 'ask-delete') focusKey(id ? `keep-${id}` : `delete-${asked}`);
  }

  const focusKey = key => [...listBox.querySelectorAll('button')].find(node => node.dataset.key === key)?.focus({ preventScroll: true });

  function closeForm() {
    const wasOpen = data.formOpen;
    data.formOpen = false; data.editing = ''; formBox.replaceChildren();
    if (wasOpen) { draw(); primary.focus(); }
    // The form was opened from another screen: go back there.
    const back = done;
    done = null;
    back?.();
  }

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
    query.value = form.query;
    const results = el('div', 'list p-results'), cardHint = el('span', 'p-hint'), load = el('div');
    const printing = el('div'), hint = el('p', 'p-hint'), problem = el('div');
    const counted = printingChoice(() => form, () => { hint.textContent = formHint(data.guide, form, data.alerts); });
    const kind = select([['any', 'Any printing'], ['one', 'One printing']], form.printing, set('printing', () => refreshForm()));
    const foil = el('input');
    foil.type = 'checkbox'; foil.checked = form.finish === 'foil';
    foil.addEventListener('change', () => { form.finish = foil.checked ? 'foil' : 'nonfoil'; refreshForm(); });
    const price = el('input', 'p-input');
    price.inputMode = 'decimal'; price.placeholder = '28.00'; price.value = form.price;
    price.addEventListener('input', () => { form.price = price.value; });
    query.addEventListener('input', () => {
      form.query = query.value;
      const exact = searchCards(data.guide, form.query).find(card => card.name.toLowerCase() === form.query.trim().toLowerCase());
      choose(exact, false);
      const found = results.children.length;
      announceTyped(form.metacardId ? `${form.name} chosen` : found ? `${found} ${found === 1 ? 'card' : 'cards'} to choose from` : cardHint.textContent);
    });
    function choose(card, fill = true) {
      given = null; delete form.expansion; delete form.source;
      Object.assign(form, { metacardId: card?.metacardId || '', name: card?.name || '', productId: '', excluded: [] });
      if (fill) { form.query = query.value = card.name; query.focus(); }
      refreshForm();
    }
    refreshForm = () => {
      if (entry && !form.metacardId) form.metacardId = formFromWatch(entry, data.guide).metacardId;
      if (given && !form.metacardId) form.metacardId = cardFor(data.guide, given);
      const names = entry ? Boolean(data.guide) : hasCardNames(data.guide), found = entry || form.metacardId ? [] : searchCards(data.guide, form.query);
      query.disabled = !names;
      load.replaceChildren(...(names ? [] : [alertBox('info', '', entry ? 'Load daily prices to choose another printing.' : 'Load daily prices to search cards by name.'),
        Object.assign(button('btn btn-outline', data.loading ? 'Loading…' : 'Load daily prices', () => act('load-guide')), { disabled: data.loading })]));
      load.className = names ? '' : 'p-stack';
      load.hidden = names;
      results.hidden = !found.length;
      results.replaceChildren(...found.map(card => {
        const node = button('p-result', card.name, () => choose(card));
        node.dataset.metacard = card.metacardId;
        return node;
      }));
      cardHint.textContent = names && form.query.trim().length > 1 && !form.metacardId && !found.length ? 'No card with this name.' : '';
      cardHint.hidden = !cardHint.textContent;
      kind.value = form.printing;
      // Without the daily prices, a watch on one printing does not know the card's other printings.
      kind.children[0].disabled = Boolean(entry || given?.productId) && !form.metacardId;
      counted.update(form.printing === 'any' ? countablePrintings(data.guide, form.metacardId, form.finish === 'foil', captures()) : [], entry?.cardName || form.name);
      if (form.printing === 'any') printing.replaceChildren();
      else {
        const options = printingOptions(data.guide, form.metacardId, form.finish === 'foil', captures());
        const own = entry?.printing.productId || given?.productId;
        if (own && !options.some(([id]) => id === own)) options.unshift([own, entry ? entry.printing.expansion || 'Saved printing' : given.expansion || 'This printing']);
        if (!options.some(([id]) => id === form.productId)) form.productId = options[0]?.[0] || '';
        printing.replaceChildren(options.length ? select(options, form.productId, value => { form.productId = value; refreshForm(); }, { label: 'Which printing' })
          : el('span', 'p-hint', entry ? 'No printings found in the daily prices.' : 'Choose a card first.'));
      }
      hint.textContent = formHint(data.guide, form, data.alerts);
    };
    const conditions = entry && !entry.filters.condition ? [['', 'Any'], ...CONDITIONS] : CONDITIONS;
    const languages = [['', 'Any'], ...LANGUAGES.map(name => [name, name])];
    if (form.language && !LANGUAGES.includes(form.language)) languages.push([form.language, form.language]);
    const priceLabel = entry?.targetBasis === 'delivered' ? `Tell me at or below, delivered for ${entry.quantity}` : 'Tell me at or below';
    const node = el('form', 'w-form',
      load, entry ? el('p', 'w-card', entry.cardName) : field('panelWatchCard', 'Card', query, results, cardHint),
      field('panelWatchKind', 'Printing', kind, printing, counted.node,
        el('label', 'p-check', foil, el('span', '', 'Foil'))),
      el('div', 'p-grid2', field('panelWatchCondition', 'Condition', select(conditions, form.condition, set('condition'))),
        field('panelWatchLanguage', 'Language', select(languages, form.language, set('language')))),
      field('panelWatchPrice', priceLabel, price),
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
      } catch (error) {
        const words = error.message || 'Could not save this watch.';
        problem.replaceChildren(alertBox('danger', '', words)); announce(words, { urgent: true });
      }
      finally { saving = false; }
    });
    formBox.replaceChildren(node);
    draw();
    (entry || (given && (form.metacardId || form.productId)) ? price : query.disabled ? primary : query).focus();
  }

  function draw() {
    const model = shown();
    title.textContent = model.title;
    listScreen.hidden = model.formOpen;
    formBox.hidden = !model.formOpen;
    back.hidden = !model.formOpen;
    errorBox.hidden = !model.error;
    mountView(errorBox, model.error, error => [error && alertBox('danger', '', error)]);
    mountView(guideBox, model.guide, guide => {
      const load = button('link-btn w-refresh', '', () => act('load-guide'), 'load-guide');
      load.append(icon('refresh'), guide.loaded ? 'Refresh' : 'Load');
      load.id = 'panelGuideLoad'; load.disabled = guide.loading;
      load.setAttribute('aria-label', guide.loaded ? 'Refresh daily prices' : 'Load daily prices');
      load.dataset.tip = "Downloads Cardmarket's public price guide (about 47 MB). Used for trend prices and for the card search.";
      const [glyph, tone] = guide.loading ? ['loader', ''] : !guide.loaded ? ['clock', ''] : guide.stale ? ['clock', ' warn'] : ['check', ' good'];
      return [el('div', 'w-guide', el('span', `w-glyph${tone}`, icon(glyph)), el('span', '', guide.text), load)];
    });
    drawHistory();
    checkBox.hidden = !model.box;
    mountView(checkBox, model.box, box => checkBoxNodes(box, act));
    const width = view.clientWidth - 58;
    mountView(listBox, model.watches, watches => (watches.length
      ? [el('h3', 'sr-only', 'Your watches'), ...watches.map(watch => watchNode(watch, act, width))]
      : [el('p', 'p-hint p-pad', 'No watches yet. Add a card and the price you want to pay. The Watch button on a Cardmarket product or wants-list page fills in the card for you.')]));
    shocks.draw(data);
    primary.replaceChildren(...(model.formOpen ? [] : [icon('plus')]), model.primary.label);
    if (data.formOpen) refreshForm();
  }
  // On its own, because it changes often while the history loads.
  function drawHistory() {
    if (prices) mountView(historyBox, priceHistoryLine(prices.status(), hasCardNames(data.guide)), line => {
      const load = line.action && button('link-btn w-refresh', '', () => prices.update({ force: true }), 'load-history');
      if (load) load.append(icon('refresh'), line.action);
      return [el('div', 'w-guide', el('span', `w-glyph ${line.tone}`.trim(), icon(line.icon)), el('span', '', line.text), load)];
    });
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
  prices?.onChange(() => { drawHistory(); loadHistory(); });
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
      const { metacardId, name, productId, finish, price, expansion, source } = prefill;
      given = prefill;
      form = { ...WATCH_FORM_DEFAULTS, query: name, metacardId, name, printing: productId ? 'one' : 'any', productId, finish, price,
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
