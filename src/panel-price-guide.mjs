// The Price Guide of the side panel: its start (search, watched cards, last cart), the price of one
// card, and its settings. The numbers come from panel-price-model.mjs, what Scryfall knows from card-facts.mjs.
import { createWatchlistStore } from './watchlist.mjs';
import { hasCardNames } from './price-guide.mjs';
import { createGuideStore } from './guide-store.mjs';
import { downloadPriceGuide } from './price-guide-loader.mjs';
import { alertBox, button, el, fold, icon, mountView } from './panel-view.mjs?v=20270101a1';
import { announce, announceTyped, focusHeading } from './panel-a11y.mjs';
import { pictureAddress } from './panel-card-picture.mjs?v=20270101e1';
import { guideCards, guideDay, guideModel, lookupFor, movedCards, printingIds, priceViewModel, hasFoil } from './panel-price-model.mjs?v=20270101f1';
import { priceFacts } from './panel-price-facts.mjs?v=20270101f1';
import { createCardFacts, hasCardFacts } from './card-facts.mjs';
import { createGroupRanks } from './group-ranks.mjs';
import { playable } from './price-hit.mjs';
import { buildPriceView } from './panel-price-view.mjs?v=20270101f1';
import { germanModel } from './panel-german-offer.mjs?v=20270101c1';
import { germanOffer, germanTarget } from './german-offer.mjs?v=20270101c1';
import { createOfferCheck } from './panel-offer-check.mjs?v=20270101c1';
import { targetFor } from './watch-check.mjs?v=20270101c1';
import { languageOffer } from './language-offer.mjs?v=20270101c1';
import { GUIDE_LANGUAGES, languageModel } from './panel-language-offer.mjs?v=20270101c1';
import { swapModel } from './panel-price-swap.mjs?v=20270101e1';
import { restoreGuideView } from './panel-price-memory.mjs?v=20270101a1';
import { createWantsMoves } from './panel-price-wants.mjs?v=20270101f1';
import { buildGuideStart } from './panel-price-start.mjs?v=20270101f1';
import { priceHistoryLine, watchlistModel } from './panel-watchlist.mjs?v=20270101f1';

/**
 * openWatch(prefill, done): shows the watch form filled in; done() comes back here.
 * leave(): the price view was opened elsewhere, give that screen back.
 * openCard's `beside` puts nodes of that screen above the prices: { model(), nodes(model, watch), next() }; model() may be null,
 * and its `next` names the card the footer leads to.
 * shippingRecords(): the shipping table, for what a copy costs delivered.
 * captures(), wantsAddress(): the wants lists KAIKATA read, and where they are (panel-price-wants.mjs).
 */
export function initPriceGuide({ host, view, toast, prices, pictures, setNames = () => null, cartNames = () => [], shippingRecords = () => null, captures, wantsAddress, openWatch, leave, show }) {
  const data = { guide: null, entries: [], history: null, error: '', loading: false, query: '' };
  let found = null; // cards of the current search, null without one
  const store = {
    get: async key => (await host.storage.get(key))?.[key] ?? null,
    set: (key, value) => host.storage.set({ [key]: value })
  };
  const cardFacts = createCardFacts({ storage: store }), ranksOf = createGroupRanks({ storage: store });
  const known = { card: null, asking: false, error: '' }; // what Scryfall says about the open card
  let sold = null, peers = { key: '', ranks: undefined }; // how its printings were sold, and the ranks of the cards it is compared with
  const wants = createWantsMoves({ prices, captures, address: wantsAddress, redraw: () => draw() });
  const offers = createOfferCheck({ host, redraw: () => draw() });
  let picture = { productId: '', node: null };
  const unfolded = new Set(); // sudden moves whose details are open
  let left = { history: null, key: '' }; // the start as it was when a card was opened, for Back
  let beside = null; // what the screen that opened the card adds above its prices
  let trail = []; // the cards Back returns to, when a cheaper card was opened from another card
  let screen = 'guide', card = null, shownFinish = 'nonfoil', origin = null, allPrintings = false, whyOpen = false, guideScroll = 0, historyKey = '', token = 0, visible = false;

  const title = el('h2', 'step-title', 'Price Guide');
  title.dataset.screen = '';
  const search = el('input', 'p-input');
  search.type = 'search'; search.autocomplete = 'off'; search.placeholder = 'Search any card'; search.dataset.key = 'guide-search';
  search.setAttribute('aria-label', 'Search any card');
  search.addEventListener('input', () => { data.query = search.value; load(); draw(); announceTyped(found === null ? '' : found ? `${found} ${found === 1 ? 'card' : 'cards'}` : 'No card with this name'); });
  const searchBox = el('div', 'pg-search', icon('search'), search), listBox = el('div'), guideFoot = el('div'), startBox = el('div', '', searchBox, listBox, guideFoot);
  const priceBox = el('div'), errorBox = el('div', 'p-pad');
  const back = button('btn btn-outline', '', () => goBack());
  const watchButton = button('btn btn-primary btn-block', '', () => watch());
  const nextWords = el('span', 'cut'), nextButton = button('btn btn-outline pg-next', '', () => beside.next(), 'next-card');
  nextButton.append(nextWords, icon('right'));
  back.append(icon('left'), 'Back');
  const footer = el('footer', 'panel-actions', back, watchButton, nextButton);
  const root = el('section', 'p-watch pg', title, errorBox, el('div', 'w-screen', startBox, priceBox), footer);
  root.id = 'panelGuide';
  root.setAttribute('aria-label', 'Price Guide');
  view.append(root);

  const win = () => view.ownerDocument?.defaultView;

  // The cards the screen needs a history for.
  function wantedIds() {
    if (!hasCardNames(data.guide)) return [];
    if (screen === 'price') return printingIds(data.guide, card.metacardId, card.opened, card.scope);
    const cards = guideCards(data.guide, { entries: data.entries, cartNames: cartNames(), query: data.query });
    return [...cards.results, ...cards.watched, ...cards.cart, ...(cards.searching ? [] : movedCards(data.guide, data.history))].flatMap(one => printingIds(data.guide, one.metacardId, one.scope));
  }
  // Reads the stored history again when the cards or the stored days changed.
  async function load() {
    const ids = wantedIds(), status = prices.status();
    const key = JSON.stringify([ids, status.lastDay, status.firstDay, status.jumps, status.play, status.sold, guideDay(data.guide)]);
    if (key === historyKey) return;
    historyKey = key;
    const mine = ++token;
    if (screen === 'price') data.history = null;
    const all = screen === 'price' && playable(data.guide, card.metacardId).map(row => row.idProduct);
    const [history, ways] = await Promise.all([prices.historyFor(ids), all ? prices.soldFor(all) : null]);
    if (mine !== token) return;
    data.history = history; sold = ways;
    draw();
    if (screen === 'guide') load(); // the jumps are known now: their cards need a history too
  }

  async function refresh() {
    if (data.loading) return;
    data.loading = true; data.error = ''; draw(); announce('Loading prices');
    const result = await downloadPriceGuide({ guides: createGuideStore({ storage: host.storage }) });
    data.loading = false;
    if (result.ok) { data.guide = result.cache; toast('Daily prices updated'); } else data.error = result.error;
    await load(); draw();
  }

  // Opening a card asks Scryfall about it once a week, unless the user switched that off; then only a press does.
  async function learnCard(pressed = false) {
    const mine = card, { name } = card;
    if (!hasCardFacts(name)) return;
    await pictures.ready;
    const allowed = pressed || pictures.enabled;
    if (mine !== card) return;
    known.asking = allowed; known.error = ''; draw();
    const result = allowed ? await cardFacts.ask(name) : { ok: true, facts: await cardFacts.read(name) };
    if (mine !== card) return;
    known.asking = false;
    if (result.ok) known.card = result.facts; else known.error = result.error;
    if (pressed && result.ok) announce('Scryfall answered');
    draw();
  }

  // The cards that were sold like the open one: how much each is played says what sets this one apart.
  async function learnPeers(ids) {
    const before = peers.ranks, mine = { key: ids.join(), ranks: before };
    if (mine.key === peers.key) return;
    peers = mine;
    const ranks = await ranksOf(Object.fromEntries(ids.map(id => [id, data.guide.names[id]]).filter(([, name]) => name)));
    if (mine !== peers) return;
    peers.ranks = ranks && { ...before, ...Object.fromEntries(ids.map(id => [id, 0])), ...ranks };
    draw();
  }

  // One node per printing, so that a redraw does not ask for the picture again. A press or a rest on it shows it large.
  function pictureOf(productId) {
    if (!pictures.enabled || !pictureAddress(productId)) return null;
    if (picture.productId !== productId) {
      const image = el('img'), node = el('button', 'pg-pic', image, el('span', '', 'Loading picture'));
      image.alt = ''; image.referrerPolicy = 'no-referrer'; image.hidden = true;
      image.addEventListener('load', () => { image.hidden = false; node.children[1].hidden = true; });
      image.addEventListener('error', () => { node.children[1].textContent = 'No picture for this version'; });
      image.src = pictureAddress(productId);
      node.type = 'button';
      Object.assign(node.dataset, { pic: productId, key: 'pic-hero' });
      picture = { productId, node };
    }
    Object.assign(picture.node.dataset, { name: card.name });
    picture.node.setAttribute('aria-label', `Show picture of ${card.name}`);
    return picture.node;
  }

  // From a tile to its section, with the focus.
  function showSection(key) {
    const target = [...priceBox.querySelectorAll('[data-section]')].find(node => node.dataset.section === key);
    if (!target) return;
    const calm = win()?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.open = true;
    target.scrollIntoView?.({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
    target.querySelector('summary')?.focus({ preventScroll: true });
  }

  function act(action, value) {
    if (action === 'facts') { learnCard(true); return; }
    if (action === 'section') { showSection(value); return; }
    if (action === 'swap') { trail.push({ ...card }); showCard({ metacardId: value.metacardId, name: value.name }); return; }
    if (action === 'german') { const entry = asked(); offers.check((...known) => germanTarget(entry, ...known), 'Offers from Germany read'); return; }
    if (action === 'offer-stop') { offers.cancel(); return; }
    if (action === 'language-read') { readLanguage(); return; }
    // The press on a language is the user's press for its page. What was read in the last 24 hours shows without a request.
    if (action === 'language' && value !== card.language) { card.language = value; if (value && !inLanguage(value)) { readLanguage(); return; } }
    if (action === 'history') { prices.update({ force: true }); return; }
    if (action === 'more') allPrintings = !allPrintings;
    if (action === 'why') whyOpen = !whyOpen;
    if (action === 'scope') { card.scope = value; win()?.scrollTo(0, 0); }
    if (action === 'foil') card.finish = value;
    draw();
  }

  function readLanguage() {
    const entry = asked(), { language } = card;
    offers.check((...known) => targetFor(entry, null, ...known), `${language} offers read`);
    draw();
  }

  function watch() {
    const model = priceModelNow();
    const existing = model.watched && data.entries.find(entry => entry.id === model.watched);
    const productId = model.scope === 'any' ? '' : model.scope;
    const row = lookupFor(data.guide).productFor(model.camera.productId);
    const low = card.language ? inLanguage(card.language)?.offer?.price : Number(row?.[model.finish === 'foil' ? 'low-foil' : 'low']);
    openWatch(existing ? { id: existing.id } : { metacardId: model.metacardId, name: model.name, productId, finish: model.finish, price: low >= 1 ? Math.floor(low).toFixed(2) : '', ...(card.language ? { language: card.language } : {}) }, () => {
      show();
      visible = true;
      draw();
      watchButton.focus({ preventScroll: true });
    });
  }

  // The card, printing, finish and language on screen, as a watch without any wish for the condition.
  const asked = (language = card.language) => ({ cardName: data.guide?.names?.[card.metacardId] || card.name, printing: { productId: card.scope === 'any' ? '' : card.scope }, finish: shownFinish, filters: language ? { language } : {} });
  const inLanguage = language => languageOffer(asked(language), { readings: offers.readings(), records: shippingRecords() });

  function priceModelNow() {
    const model = priceViewModel({
      guide: data.guide, metacardId: card.metacardId, name: card.name, scope: card.scope, opened: card.opened, finish: card.finish,
      history: data.history, status: prices.status(), entries: data.entries, setNames: setNames()
    });
    shownFinish = model.finish;
    const lowest = germanOffer(asked(), { readings: offers.readings(), records: shippingRecords() });
    model.german = germanModel(asked(), lowest, offers.run());
    model.language = languageModel({ language: card.language, low: model.low, entryOf: asked, offers: Object.fromEntries(GUIDE_LANGUAGES.map(one => [one, inLanguage(one)])), run: offers.run() });
    model.facts = priceFacts({
      guide: data.guide, model, german: lowest, language: card.language, shippingRecords: shippingRecords(), play: data.history?.play ?? null, sold, ranks: peers.ranks,
      card: known.card, asking: known.asking, error: known.error, allowed: pictures.enabled
    });
    model.beside = (!trail.length && beside?.model()) || null; // names the cheaper cards itself
    model.swap = model.beside ? null : swapModel(data.guide, card, { ranks: peers.ranks, rank: known.card?.rank });
    return model;
  }

  // A card from the lists, the search or a watch; `from` is where Back returns to.
  function openCard(one, from = null, more = null) {
    if (screen === 'guide' && visible) { guideScroll = win()?.scrollY || 0; left = { history: data.history, key: view.ownerDocument?.activeElement?.dataset?.key || '' }; }
    origin = from; beside = more; trail = [];
    showCard(one);
  }
  function showCard({ metacardId, name, scope = 'any', opened = scope, finish = 'nonfoil', language = '' }) {
    const fallback = finish === 'foil' && !hasFoil(data.guide, metacardId, scope) ? 'nonfoil' : finish;
    card = { metacardId: String(metacardId), name, scope, opened, finish: fallback, language };
    screen = 'price'; allPrintings = false; whyOpen = false; data.history = null; historyKey = '';
    visible = true;
    show();
    Object.assign(known, { card: null, asking: false, error: '' });
    sold = null; peers = { key: '', ranks: undefined };
    load(); draw(); learnCard(); offers.load();
    win()?.scrollTo(0, 0);
    focusHeading(title);
    prices.open({ view: true, guide: data.guide });
  }

  function goBack() {
    if (trail.length) { showCard(trail.pop()); return; }
    const keys = card ? [left.key, `card-${card.metacardId}`] : [];
    screen = 'guide'; card = null; historyKey = '';
    if (origin) { const done = origin; origin = null; visible = false; leave(done); return; }
    data.history = left.history; // at once, or the sudden moves are missing for a moment and the place on the page is lost
    load(); draw();
    win()?.scrollTo(0, guideScroll);
    const nodes = [...listBox.querySelectorAll('[data-key]')], pressed = keys.map(key => key && nodes.find(node => node.dataset.key === key)).find(Boolean);
    if (pressed) pressed.focus({ preventScroll: true }); else focusHeading(title);
  }

  function settings(daily) {
    const check = (label, hint, id, checked, onChange) => {
      const input = el('input');
      input.type = 'checkbox'; input.id = id; input.checked = checked; input.dataset.key = id;
      input.addEventListener('change', () => onChange(input.checked));
      return el('label', 'p-check pg-setting', input, el('span', '', el('span', 'p-block', label), el('span', 'p-hint', hint)));
    };
    return fold('guide-settings', { label: 'Pictures and daily prices' }, [
      check('Card pictures and facts', 'From Scryfall: pictures when you point at a camera; picture, Commander rank, printings and announced versions when you open a card here, and the ranks of similar cards. Scryfall then sees which cards, as with any website.', 'panelCardPictures', pictures.enabled,
        value => pictures.setEnabled(value).catch(() => toast('This setting could not be saved'))),
      check('Update prices once a day', 'When you open KAIKATA. It loads the same files for everyone, so nobody learns which cards you look at. About 0.1 MB a day, 7 MB the first time.', 'panelPricesDaily', daily,
        value => prices.setDaily(value).catch(() => toast('Your choice could not be saved. Try again.'))),
      el('p', 'p-hint pg-source', 'Prices come from Cardmarket. The days before 21 December 2026 come from Cardmarket through MTGJSON, and so does which card was in which product.')]);
  }

  function draw() {
    if (!visible) return;
    const status = prices.status();
    const names = hasCardNames(data.guide);
    const line = priceHistoryLine(status, names);
    title.textContent = screen === 'price' ? card.name : 'Price Guide';
    startBox.hidden = screen !== 'guide';
    priceBox.hidden = screen !== 'price';
    footer.hidden = screen !== 'price';
    errorBox.hidden = !data.error;
    mountView(errorBox, data.error, error => [error && alertBox('danger', '', error)]);
    if (screen === 'price') {
      const model = priceModelNow(), wanted = model.facts.why?.ask ?? [];
      // The ranks of the cheaper cards go into the same question, once the card itself was asked about.
      const swaps = known.card && peers.ranks !== null ? (model.swap?.cards ?? []).map(one => one.metacardId).filter(id => peers.ranks?.[id] === undefined) : [];
      const ask = [...new Set([...wanted, ...swaps])];
      if (ask.length) learnPeers(ask);
      const missing = status.lastDay && line.tone === 'warn' ? line : null;
      const width = view.clientWidth - 32;
      const shown = pictureOf(model.camera.productId);
      mountView(priceBox, { model, allPrintings, whyOpen, missing, width, picture: Boolean(shown) }, () => buildPriceView(model, { act, german: model.german, language: model.language, width, allPrintings, whyOpen, missing, picture: shown, beside: model.beside && beside.nodes(model.beside, watch) }));
      nextButton.hidden = !model.beside?.next; watchButton.hidden = !nextButton.hidden;
      nextWords.textContent = `Next: ${model.beside?.next}`;
      watchButton.replaceChildren(icon(model.watched ? 'bell' : 'plus'), model.watched ? 'Change my price' : 'Watch this card');
      return;
    }
    searchBox.hidden = !names;
    const model = guideModel({ guide: data.guide, entries: data.entries, cartNames: cartNames(), query: data.query, history: data.history });
    model.wants = model.names && !model.searching ? wants.model(data.guide, setNames) : null;
    const load = () => Object.assign(button('btn btn-outline', data.loading ? 'Loading…' : 'Load daily prices', refresh, 'guide-load'), { disabled: data.loading });
    found = model.searching ? model.results.length : null;
    mountView(listBox, { model, loading: data.loading }, () => {
      if (!model.names) return [el('div', 'p-pad p-stack', alertBox('info', '', 'Load daily prices to search cards by name.'), load())];
      return buildGuideStart(model, openCard, unfolded, wants);
    });
    const age = watchlistModel({ guide: data.guide, loading: data.loading }).guide;
    mountView(guideFoot, { age, line, daily: status.daily, pictures: pictures.enabled, names }, () => {
      const action = names && button('link-btn w-refresh', '', refresh, 'guide-refresh');
      if (action) {
        action.append(icon('refresh'), age.loaded ? 'Refresh' : 'Load');
        action.disabled = age.loading;
        action.setAttribute('aria-label', 'Refresh daily prices');
        action.dataset.tip = "Downloads Cardmarket's public price guide (about 47 MB). Used for today's prices and for the card search.";
      }
      const history = button('link-btn w-refresh', '', () => prices.update({ force: true }), 'guide-history');
      if (line.action) history.append(icon('refresh'), line.action);
      const [glyph, tone] = age.loading ? ['loader', ''] : !age.loaded ? ['clock', ''] : age.stale ? ['clock', 'warn'] : ['check', 'good'];
      return [el('div', 'w-guide', el('span', `w-glyph ${tone}`.trim(), icon(glyph)), el('span', '', age.text), action),
        (line.tone === 'warn' || status.state === 'loading') && el('div', 'w-guide', el('span', `w-glyph ${line.tone}`.trim(), icon(line.icon)), el('span', '', line.text), line.action && history),
        settings(status.daily)];
    });
  }

  prices.onChange(() => { if (visible) { load(); draw(); } });
  pictures.ready.then(() => draw());
  restoreGuideView(store, () => toast('Your choice could not be saved. Try again.')).then(() => draw());

  return {
    openCard,
    async openStart() {
      screen = 'guide'; card = null; origin = null; beside = null; historyKey = ''; visible = true;
      show();
      // The stored watches may have changed on another screen.
      try { data.entries = await createWatchlistStore({ storage: host.storage }).load(); } catch { /* keeps what it had */ }
      load(); draw();
      win()?.scrollTo(0, 0);
      prices.open({ view: true, guide: data.guide });
    },
    hide() { visible = false; },
    // Fresh storage data.
    update({ guide = null, entries, error = '' }) {
      data.guide = guide;
      if (entries) data.entries = entries;
      if (error) data.error = error;
      if (visible) { load(); draw(); }
    },
    redraw: draw,
    openScope: (entry, from) => {
      const productId = entry.printing.productId || '';
      const metacardId = entry.printing.metacardId || lookupFor(data.guide)?.productFor(productId)?.idMetacard;
      if (!metacardId) return false;
      openCard({ metacardId, name: entry.cardName, scope: productId ? String(productId) : 'any', finish: entry.finish }, from);
      return true;
    }
  };
}
