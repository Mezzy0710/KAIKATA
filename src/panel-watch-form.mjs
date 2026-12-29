// The watch form: which card, which printing, which copies, and the price. What is stored comes from the pure
// functions on top; the rules of a watch themselves are in watchlist.mjs.
import { hasCardNames } from './price-guide.mjs';
import { acceptedLanguages, languageFilter } from './watchlist.mjs';
import { alertBox, button, el, icon, panelMoney, select } from './panel-view.mjs?v=20270101a1';
import { announce, announceTyped } from './panel-a11y.mjs';
import { sign } from './panel-box.mjs?v=20270101a1';
import { editionName, isPlayableVersion } from './edition-names.mjs';
import { cameraButton } from './panel-card-picture.mjs?v=20270101e1';
import { lookupFor, searchCards, guidePrices } from './panel-price-model.mjs?v=20270101f1';

// The codes of the cart's condition labels first, then what they mean as a lowest condition.
const CONDITIONS = [['M', 'MT, Mint'], ...['NM', 'EX', 'GD', 'LP', 'PL'].map(code => [code, `${code} or better`]), ['PO', 'Any condition']];
const LANGUAGES = ['English', 'French', 'German', 'Spanish', 'Italian', 'Simplified Chinese', 'Japanese', 'Portuguese', 'Russian', 'Korean', 'Traditional Chinese'];
// The form holds the languages as one text, '' for any: several are joined, "English,German".
const spokenIn = text => (text ? text.split(',') : []);
const languageName = text => spokenIn(text).join(' or ') || 'Any language';
const LANGUAGE_CHOICES = ['', 'English,German', ...LANGUAGES];
export const WATCH_FORM_DEFAULTS = Object.freeze({
  query: '', metacardId: '', name: '', printing: 'any', productId: '', condition: 'EX', language: 'English', finish: 'nonfoil', price: ''
});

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
export const setName = (idExpansion, seen = '') => editionName(idExpansion) || seen;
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
    return { named: Boolean(set), set: Number(product.idExpansion) || 0, option: [String(product.idProduct), `${set || 'Set unknown'} · usually ${panelMoney(trend)}`] };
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
    filters: { condition: form.condition, ...languageFilter(spokenIn(form.language)) }, source: form.source || 'product'
  };
}

// The form for a saved watch. The card itself stays; everything the form shows can change.
export function formFromWatch(entry, guide = null) {
  const { productId = '', metacardId } = entry.printing;
  const card = metacardId || (productId && lookupFor(guide)?.productFor(productId)?.idMetacard);
  return {
    query: entry.cardName, metacardId: card ? String(card) : '', name: entry.cardName, printing: productId ? 'one' : 'any', productId,
    ...(entry.printing.excluded ? { excluded: entry.printing.excluded } : {}),
    condition: entry.filters.condition || '', language: acceptedLanguages(entry.filters).join(','), finish: entry.finish, price: (entry.targetCents / 100).toFixed(2)
  };
}

// What to store for an edited watch. Settings this form does not show (copies, delivered total,
// seller country and rating, paused) stay as they were.
export function watchEdits(entry, form) {
  const targetCents = parseCents(form.price);
  if (!targetCents) throw new Error('Enter a price above €0, for example 28.00.');
  if (form.printing === 'one' ? !form.productId : !form.metacardId) throw new Error('Choose a printing.');
  const { condition, language, languages, ...others } = entry.filters;
  return {
    printing: form.printing === 'any' ? anyPrinting(form.metacardId, entry.cardName, form.excluded)
      : form.productId === entry.printing.productId ? entry.printing : { productId: form.productId },
    finish: form.finish, targetCents,
    filters: { ...others, ...(form.condition ? { condition: form.condition } : {}), ...languageFilter(spokenIn(form.language)) }
  };
}

// Today's prices of what the form watches: the lowest offer and the usual price, null without a card.
export function formPrices(guide, form) {
  if (!(form.printing === 'one' ? form.productId : form.metacardId)) return null;
  return guidePrices(guide, form.printing === 'one' ? { productId: form.productId } : anyPrinting(form.metacardId, form.name, form.excluded), form.finish === 'foil');
}

// The line under the price. delivered: the copies of a watch on a total with shipping (those come from an older version).
export function formHint(prices, price, delivered = 0) {
  const cents = parseCents(price);
  if (!cents) return delivered ? `Type the most you would pay for ${delivered} copies with shipping.` : 'Type the most you would pay for the card, without shipping.';
  if (delivered || !prices?.low) return '';
  const low = Math.round(prices.low * 100);
  if (cents >= low) return `That is already possible: the cheapest copy costs ${panelMoney(prices.low)}. It may be in a condition or language you don’t accept.`;
  return `${Math.max(1, Math.round((low - cents) / low * 100))}% below the cheapest copy now. KAIKATA tells you when it gets there.`;
}

// Whether the form can be saved, and what is still missing.
export function formState(form, alerts = null) {
  const card = form.metacardId || (form.printing === 'one' && form.productId);
  return !card ? { disabled: true, note: 'First choose a card' } : !parseCents(form.price) ? { disabled: true, note: 'Then type your price' }
    : { disabled: false, note: alerts?.enabled ? 'It shows up here and as a Chrome notification.' : 'It shows up here, and by email if you set that up.' };
}

// "Any printing": a checkbox per printing. An unticked one never counts. Rebuilt only when the list itself
// changes, so a press keeps its place while prices are redrawn.
function printingChoice(form, changed) {
  const words = el('b'), cheapest = el('span', 'x-small'), list = el('div', 'w-prints');
  const node = el('details', 'w-printings', el('summary', 'x-line', sign('layers', 'slate'), el('span', 'x-words', words, cheapest), el('span', 'more', icon('down'))),
    el('p', 'x-small', 'Untick the printings you do not want. Printings released later count too.'), list);
  let shown = '', boxes = [], first = true;
  const sync = () => {
    const out = form().excluded || [];
    let count = 0;
    for (const box of boxes) { box.checked = !out.includes(box.value); if (box.checked) count++; }
    words.textContent = count === boxes.length ? `All ${count} printings count` : `${count} of ${boxes.length} printings count`;
  };
  return {
    node,
    update(printings, name, now = '') {
      cheapest.textContent = now ? `The cheapest is ${now}` : '';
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
            el('label', 'p-check', box, el('span', 'p-min', el('span', 'p-block', set), el('span', 'x-small', trend))));
        }));
      }
      sync();
    }
  };
}

// Two or three answers side by side, one of them chosen.
function choiceButtons(key, options, value, label, onChange) {
  const node = el('div', 'x-seg', ...options.map(([id, text]) => {
    const one = button('', text, () => { mark(id); onChange(id); }, `${key}-${id}`);
    one.dataset.value = id;
    return one;
  }));
  function mark(chosen) { for (const one of node.children) one.setAttribute('aria-pressed', String(one.dataset.value === chosen)); }
  node.id = key;
  node.setAttribute('role', 'group'); node.setAttribute('aria-label', label);
  mark(value);
  return { node, mark, disable: (id, on) => { [...node.children].find(one => one.dataset.value === id).disabled = on; } };
}

// form: the values, changed in place. entry: the watch that is edited. given: the card a page or screen filled in.
// read(): { guide, loading }. submit(form): saves it, throws with the reason. changed(): the values changed.
export function createWatchForm({ form, entry = null, given = null, read, captures, loadGuide, submit, changed }) {
  const delivered = entry?.targetBasis === 'delivered' ? entry.quantity : 0;
  const part = (id, label, ...nodes) => {
    const caption = id ? el('label', 'w-q', label) : el('b', 'w-q', label);
    if (id) caption.htmlFor = id;
    return el('div', 'w-part', caption, ...nodes);
  };
  const query = el('input', 'p-input');
  query.type = 'search'; query.id = 'panelWatchCard'; query.autocomplete = 'off'; query.placeholder = 'Type its name, for example Ancient Tomb';
  query.value = form.query;
  const results = el('div', 'list p-results'), load = el('div'), problem = el('div');
  const search = part(query.id, 'Which card?', query, results, load), picked = el('div', 'w-picked');
  const printing = el('div', 'w-one'), say = el('span', 'x-small'), prices = el('div', 'p-grid2'), hint = el('span', 'x-small');
  const kind = choiceButtons('panelWatchKind', [['any', 'Any printing'], ['one', 'One printing']], form.printing, 'Which printing?', value => { form.printing = value; refresh(); });
  const counted = printingChoice(() => form, () => refresh());
  const foil = choiceButtons('panelWatchFoil', [['nonfoil', 'Not foil'], ['foil', 'Foil']], form.finish, 'Foil', value => { form.finish = value; refresh(); });
  const price = el('input', 'p-input');
  price.id = 'panelWatchPrice'; price.inputMode = 'decimal'; price.autocomplete = 'off'; price.value = form.price;
  price.addEventListener('input', () => { form.price = price.value; refreshPrice(); changed(); });

  query.addEventListener('input', () => {
    form.query = query.value;
    refresh();
    const found = results.children.length;
    announceTyped(found ? `${found} ${found === 1 ? 'card' : 'cards'} to choose from` : 'No card with this name');
  });
  const known = () => Boolean(entry || form.metacardId || (given && form.productId));
  function choose(card) {
    given = null; delete form.expansion; delete form.source;
    Object.assign(form, { metacardId: card?.metacardId || '', name: card?.name || '', productId: '', excluded: [] });
    if (card) form.query = query.value = card.name;
    refresh();
    if (card) { announce(`${card.name} chosen`); kind.node.children[form.printing === 'one' ? 1 : 0].focus(); } else query.focus();
  }

  function refreshPrice() { hint.textContent = formHint(formPrices(read().guide, form), form.price, delivered); hint.hidden = !hint.textContent; }
  function refresh() {
    const { guide, loading } = read();
    if (entry && !form.metacardId) form.metacardId = formFromWatch(entry, guide).metacardId;
    if (given && !form.metacardId) form.metacardId = cardFor(guide, given);
    const names = entry ? Boolean(guide) : hasCardNames(guide), found = known() ? [] : searchCards(guide, form.query);
    const none = names && form.query.trim().length > 1 && !known() && !found.length;
    query.disabled = !names;
    query.hidden = !names;
    load.replaceChildren(...(names && !none ? [] : [el('p', 'x-small', none ? 'No card with this name. A brand-new card shows up once the card names are loaded again, about 47 MB.' : entry ? 'Load today’s prices once to choose another printing.' : 'To search for a card, KAIKATA needs Cardmarket’s list of all cards and prices once, about 47 MB.'),
      Object.assign(button('btn btn-sm btn-outline', loading ? 'Loading…' : none ? 'Load the names again' : 'Load the card names', loadGuide), { disabled: loading })]));
    load.className = names && !none ? '' : 'p-stack';
    load.hidden = names && !none;
    results.hidden = !found.length;
    results.replaceChildren(...found.map(card => {
      const node = button('p-result', card.name, () => choose(card));
      node.dataset.metacard = card.metacardId;
      return node;
    }));
    kind.mark(form.printing);
    // Without the daily prices, a watch on one printing does not know the card's other printings.
    kind.disable('any', Boolean(entry || given?.productId) && !form.metacardId);
    const foils = form.finish === 'foil', any = form.printing === 'any', now = formPrices(guide, form);
    const labels = any && form.metacardId ? new Map(countablePrintings(guide, form.metacardId, foils, captures())) : new Map();
    counted.update(any ? countablePrintings(guide, form.metacardId, foils, captures()) : [], entry?.cardName || form.name, now ? labels.get(String(now.productId)) || '' : '');
    say.textContent = any ? (labels.size > 1 ? 'The cheapest one counts.' : '') : 'Only this one counts.';
    say.hidden = !say.textContent;
    if (any) printing.replaceChildren();
    else {
      const options = printingOptions(guide, form.metacardId, foils, captures()), own = entry?.printing.productId || given?.productId;
      if (own && !options.some(([id]) => id === own)) options.unshift([own, entry ? entry.printing.expansion || 'Saved printing' : given.expansion || 'This printing']);
      if (!options.some(([id]) => id === form.productId)) form.productId = options[0]?.[0] || '';
      printing.replaceChildren(...(options.length ? [cameraButton({ productId: form.productId, name: form.name || entry?.cardName || '', key: 'watch-form' }), select(options, form.productId, value => { form.productId = value; refresh(); }, { label: 'Which printing' })]
        : [el('span', 'x-small', 'No printings found in the daily prices.')]));
    }
    const shown = formPrices(guide, form), name = entry?.cardName || form.name;
    picked.replaceChildren(el('b', 'w-q', 'Card'), el('div', 'w-card', cameraButton({ productId: form.productId || shown?.productId, name, key: 'watch-card' }), el('span', 'p-min', name), !entry && button('link-btn', 'Change', () => choose(null), 'watch-change')));
    picked.hidden = !known(); search.hidden = known(); rest.hidden = !known(); priced.hidden = !known();
    const figure = (label, value) => el('span', '', el('span', 'x-small', label), el('strong', '', panelMoney(value)));
    prices.replaceChildren(...(shown ? [figure('Cheapest copy now', shown.low), figure('Usual price', shown.trend)] : []));
    prices.hidden = !shown;
    price.placeholder = `Your price in €${shown?.low ? `, for example ${Math.max(0.02, shown.low * 0.9).toFixed(shown.low < 20 ? 2 : 0)}` : ''}`;
    refreshPrice(); changed();
  }
  const conditions = entry && !entry.filters.condition ? [['', 'Any condition'], ...CONDITIONS] : CONDITIONS, languages = [...new Set([...LANGUAGE_CHOICES, form.language])].map(one => [one, languageName(one)]);
  const rest = el('div', 'w-rest', part('', 'Which printing?', kind.node, say, counted.node, printing),
    part('', 'Which copies do you accept?', el('div', 'p-grid2 w-accept', select(conditions, form.condition, value => { form.condition = value; }, { label: 'Worst condition you accept', key: 'panelWatchCondition' }),
      select(languages, form.language, value => { form.language = value; }, { label: 'Language', key: 'panelWatchLanguage' })), foil.node));
  const priced = part(price.id, delivered ? `Tell me when ${delivered} copies cost this or less with shipping` : 'Tell me when it costs this or less', prices, price, hint);
  const node = el('form', 'x-box w-form', picked, search, rest, priced, problem);
  node.id = 'panelWatchForm'; node.noValidate = true;
  let saving = false;
  node.addEventListener('submit', async event => {
    event.preventDefault();
    if (!known()) { const exact = searchCards(read().guide, form.query).find(card => card.name.toLowerCase() === form.query.trim().toLowerCase()); if (exact) choose(exact); return; }
    if (saving) return;
    saving = true;
    try { await submit(form); }
    catch (error) {
      const words = error.message || 'Could not save this watch.';
      problem.replaceChildren(alertBox('danger', '', words)); announce(words, { urgent: true });
    } finally { saving = false; }
  });
  refresh();
  return { node, refresh, focus: () => (known() ? price : query.disabled ? load.querySelector('button') || query : query).focus() };
}
