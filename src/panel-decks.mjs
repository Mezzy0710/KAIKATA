// "My decks": which screen is open, what a press does, and the saved decks. Rules and words: deck-model.mjs, DOM: panel-deck-view.mjs.
// A card opens in the Price Guide with the question "What do you want to do?" on top (besideCard); Back returns to the deck.
import { hasCardNames } from './price-guide.mjs';
import { createGuideStore } from './guide-store.mjs';
import { downloadPriceGuide } from './price-guide-loader.mjs';
import { cardFinder, readDeckList } from './deck-list.mjs';
import { DECKS_KEY, addCard, buyOriginal, choiceModel, choose, deckModel, decksStatus, listModel, markBought, newDeck, nextCard, readModel, repasted, restoreDecks, setOwn, shoppingModel, smallCards, stayWith, toBuy, toTest } from './deck-model.mjs';
import { buildDeck, buildList, buildShopping, choiceNodes, needPrices, noteNodes } from './panel-deck-view.mjs';
import { alertBox, button, el, icon, mountView } from './panel-view.mjs?v=20270101a1';
import { announce, announceTyped, focusHeading } from './panel-a11y.mjs';

const NO_CARD = 'No card with this name. Pick one from the list while you type.';

/**
 * openCard(card, back, beside): the price view of a card. openWatch(prefill, back): the watch form.
 * show(): brings this view to the front. changed(): the line on Home may be different now.
 */
export function initDecks({ host, view, toast, prices, openCard, openWatch, show, wantsAddress, changed = () => {}, redrawCard = () => {} }) {
  let decks = [], guide = null, ready = false, visible = false, loading = false, error = '';
  let screen = 'list', deckId = '', filter = 'all', sticky = new Set(), small = false, deckScroll = 0;

  const title = el('h2', 'step-title', 'My decks');
  title.dataset.screen = '';
  const body = el('div'), errorBox = el('div', 'p-pad');
  // The form is no drawn view: what is typed stays while prices arrive.
  const nameInput = el('input', 'p-input'), textInput = el('textarea', 'p-input d-paste'), said = el('div', 'd-notes');
  nameInput.id = 'deckName'; nameInput.autocomplete = 'off'; nameInput.placeholder = 'For example Goblins';
  textInput.id = 'deckText'; textInput.spellcheck = false; textInput.placeholder = '1x Sol Ring\n1x Arcane Signet\n4x Mountain';
  const label = (text, input) => { const node = el('label', 'd-label', text); node.htmlFor = input.id; return node; };
  const nameBox = el('div', '', label('Name', nameInput), nameInput), keeps = el('p', 'd-lead', 'Your ticks and choices stay for every card that is still in the list.');
  const form = el('div', 'd-form', keeps, nameBox, el('div', '', label('Deck list', textInput), textInput), said);
  const back = button('btn btn-outline', '', () => goBack()), main = button('btn btn-primary', '', () => press()), hint = el('p', 'p-note p-hint');
  back.append(icon('left'), 'Back');
  const footer = el('footer', 'panel-actions', back, main, hint);
  const root = el('section', 'p-watch pg', title, errorBox, el('div', 'w-screen', body, form), footer);
  root.id = 'panelDecks';
  root.setAttribute('aria-label', 'My decks');
  view.append(root);

  const win = () => view.ownerDocument?.defaultView;
  const deckNow = () => decks.find(deck => deck.id === deckId) ?? null;
  const cardIn = id => deckNow()?.cards.find(card => card.id === id) ?? null;
  const usable = () => ready && hasCardNames(guide);

  // ── saving ──
  let saving = Promise.resolve();
  const written = new Set(); // what this panel saved itself; its own changes come back as an event, maybe after a newer one
  const signature = value => JSON.stringify(restoreDecks(value));
  function save() {
    const value = { schemaVersion: 1, decks: JSON.parse(JSON.stringify(decks)) };
    written.add(signature(value));
    saving = saving.then(() => host.storage.set({ [DECKS_KEY]: value })).catch(() => toast('Your decks could not be saved. Try again.'));
    changed();
    return saving;
  }
  async function load() {
    try {
      const stored = (await host.storage.get(DECKS_KEY))?.[DECKS_KEY];
      if (stored && stored.schemaVersion !== 1) throw new Error('they come from a newer version of KAIKATA');
      decks = restoreDecks(stored); ready = true; error = '';
    } catch (problem) { error = `Your saved decks could not be read: ${problem.message}`; }
    changed(); draw();
  }
  // Another panel changed the decks: they are read again, or the older ones here would replace them.
  globalThis.chrome?.storage?.onChanged?.addListener?.((changes, area) => {
    if (area === 'local' && changes[DECKS_KEY] && !written.delete(signature(changes[DECKS_KEY].newValue))) load();
  });
  /** One press that changes decks. words: what the message says, with Undo; empty for a tick, which is its own undo. */
  function change(words, run) {
    const before = JSON.stringify(decks), at = { screen, deckId, filter };
    run(); save(); redraw();
    if (words) toast(words, () => { decks = JSON.parse(before); ({ screen, deckId, filter } = at); save(); redraw(); });
  }
  const redraw = () => { draw(); redrawCard(); };

  // ── text fields for a card name, each kept while the screen is drawn again ──
  const fields = new Map();
  function field(key, value, words) {
    if (!fields.has(key)) {
      const input = el('input', 'p-input'), names = el('datalist'), id = `deckNames${fields.size}`;
      input.value = value; input.autocomplete = 'off'; input.dataset.key = key; names.id = id;
      input.setAttribute('list', id); input.setAttribute('aria-label', words);
      input.addEventListener('input', () => names.replaceChildren(...cardFinder(guide).startingWith(input.value).map(name => { const option = el('option'); option.value = name; return option; })));
      fields.set(key, { input, node: el('span', 'd-field', input, names) });
    }
    return fields.get(key).node;
  }
  const typed = key => fields.get(key)?.input.value.trim() ?? '';

  // ── presses ──
  function go(next, { id = deckId, scroll = 0 } = {}) {
    screen = next; deckId = id;
    draw(); win()?.scrollTo(0, scroll); focusHeading(title);
  }
  function goBack() {
    if (screen === 'shop' || (screen === 'paste' && deckId)) go('deck', { scroll: deckScroll });
    else { sticky.clear(); fields.clear(); go('list', { id: '' }); }
  }
  function openDeck(id) { filter = 'all'; sticky = new Set(); small = false; go('deck', { id }); }
  function openPaste(id = '') {
    nameInput.value = ''; textInput.value = '';
    go('paste', { id });
  }
  const read = () => readDeckList(textInput.value, cardFinder(guide));

  function usePaste() {
    const found = read(), deck = deckNow();
    if (!found.cards.length) return;
    if (deck) { decks = decks.map(one => (one === deck ? repasted(deck, found) : one)); toast('The deck is up to date'); }
    else {
      const id = globalThis.crypto?.randomUUID?.() ?? `deck-${Date.now()}`;
      decks = [newDeck(nameInput.value.trim() || found.commander[0] || `Deck ${decks.length + 1}`, found, id), ...decks];
      deckId = id;
    }
    fields.clear(); save(); openDeck(deckId);
  }
  function press() {
    if (!usable()) return;
    if (screen === 'list') openPaste();
    else if (screen === 'paste') usePaste();
    else if (screen === 'deck') { deckScroll = win()?.scrollY || 0; go('shop'); }
    else {
      const tests = deckNow().cards.some(card => toTest(card) || (toBuy(card) && card.plan === 'try'));
      change('Ticked as yours', () => { markBought(deckNow()); screen = 'deck'; filter = tests ? 'test' : 'all'; sticky.clear(); });
      win()?.scrollTo(0, 0); focusHeading(title);
    }
  }

  async function copy(part) {
    const list = body.querySelector('textarea');
    try { await navigator.clipboard.writeText(shoppingModel(guide, deckNow()).parts[part]); toast('Copied. Now paste it into a wants list.'); }
    catch { list?.focus(); list?.select?.(); toast('Your browser refused. The list is marked, copy it with the keyboard.'); }
  }
  function fix(index) {
    const deck = deckNow(), line = deck.unknown[index], found = cardFinder(guide).find(typed(`fix-${line.text}`));
    if (!found) { toast(NO_CARD); return; }
    change(`${found.name} added`, () => { deck.unknown.splice(index, 1); addCard(deck, found, line.qty); });
  }
  function watch(card, done) {
    openWatch({ metacardId: card.id, name: card.name, productId: '', finish: 'nonfoil', price: '' }, done);
  }
  async function loadPrices() {
    loading = true; error = ''; draw(); announce('Loading prices');
    const result = await downloadPriceGuide({ guides: createGuideStore({ storage: host.storage }) });
    loading = false;
    if (result.ok) guide = result.cache; else error = result.error;
    redraw();
  }

  function act(action, detail) {
    const deck = deckNow();
    if (action === 'load') loadPrices();
    else if (action === 'open') openDeck(detail);
    else if (action === 'card') openDeckCard(detail);
    else if (action === 'own') { sticky.add(detail.id); change('', () => setOwn(cardIn(detail.id), detail.own)); }
    else if (action === 'own-small') change('Ticked as yours', () => { for (const card of smallCards(guide, deck)) { setOwn(card, true); sticky.add(card.id); } });
    else if (action === 'small') { small = !small; draw(); }
    else if (action === 'filter') { filter = detail; sticky.clear(); draw(); }
    else if (action === 'fix') fix(detail);
    else if (action === 'leave-out') change('Left out', () => { deck.unknown = []; });
    else if (action === 'again') { deckScroll = win()?.scrollY || 0; openPaste(deckId); }
    else if (action === 'delete') { change(`${deck.name} deleted`, () => { decks = decks.filter(one => one !== deck); screen = 'list'; deckId = ''; }); win()?.scrollTo(0, 0); focusHeading(title); }
    else if (action === 'original') change(`${cardIn(detail).name} is on your shopping list`, () => buyOriginal(cardIn(detail)));
    else if (action === 'stay') { const card = cardIn(detail); change(card.alt ? `Staying with ${card.alt.name}` : 'Taken off your list', () => stayWith(card)); }
    else if (action === 'watch') { deckScroll = win()?.scrollY || 0; watch(cardIn(detail), returnHere); }
    else if (action === 'copy') copy(detail);
  }
  function returnHere() {
    visible = true; show(); draw();
    win()?.scrollTo(0, deckScroll);
  }

  // ── a card of the deck in the price view ──
  function openDeckCard(id, first = true) {
    const card = cardIn(id);
    if (first) deckScroll = win()?.scrollY || 0;
    openCard({ metacardId: card.id, name: card.name }, () => {
      returnHere();
      [...body.querySelectorAll('[data-key]')].find(node => node.dataset.key === `card-${id}`)?.focus({ preventScroll: true });
    }, besideCard(id));
  }
  function besideCard(id) {
    let picking = false;
    const key = 'pick-name';
    fields.delete(key);
    const choice = (value, alt) => { sticky.add(id); change('', () => choose(cardIn(id), value, alt)); };
    function use() {
      const found = cardFinder(guide).find(typed(key));
      if (!found || found.id === id) { toast(found ? 'That is the same card.' : NO_CARD); return; }
      picking = false; fields.delete(key);
      choice('try', found);
      announce(`Try ${found.name} first`);
    }
    return {
      // Null once the card or its deck is gone, for example after Undo.
      model: () => (cardIn(id) && usable() ? { ...choiceModel(guide, deckNow(), cardIn(id)), picking, next: nextCard(guide, deckNow(), id)?.name ?? '' } : null),
      nodes: (model, watchCard) => choiceNodes(model, (action, detail) => {
        if (action === 'choose') choice(detail.alt ? 'try' : detail.value, detail.alt ?? null);
        else if (action === 'pick') { picking = true; redrawCard(); fields.get(key)?.input.focus(); }
        else if (action === 'use') use();
        else if (action === 'watch') watchCard();
      }, picking && field(key, '', 'Which card do you want to try?')),
      next: () => openDeckCard(nextCard(guide, deckNow(), id).id, false)
    };
  }

  // ── drawing ──
  function drawForm() {
    const model = readModel(read());
    mountView(said, model, ({ lines }) => (textInput.value.trim() ? noteNodes(lines)
      : noteNodes([{ glyph: 'info', text: 'In Archidekt, export the deck as text and copy it. Sets and categories may stay in the list: KAIKATA only uses the number and the name.' }])));
    main.disabled = !model.ready;
    return model;
  }
  textInput.addEventListener('input', () => { const { lines } = drawForm(); announceTyped(lines.map(one => one.strong || one.text).join('. ')); });

  function draw() {
    if (!visible) return;
    if (screen !== 'list' && !(screen === 'paste' && !deckId) && !deckNow()) { screen = 'list'; deckId = ''; }
    const deck = deckNow(), usual = usable();
    title.textContent = screen === 'list' ? 'My decks' : screen === 'paste' ? (deck ? 'Paste the new version' : 'Add a deck') : screen === 'shop' ? 'Shopping list' : deck.name;
    mountView(errorBox, error, words => [words && alertBox('danger', '', words)]);
    errorBox.hidden = !error;
    form.hidden = !usual || screen !== 'paste'; body.hidden = !form.hidden; footer.hidden = !usual;
    if (!usual) { mountView(body, { ready, loading }, () => (ready ? needPrices(loading, act) : [])); return; }
    back.hidden = screen === 'list'; main.disabled = false; hint.textContent = '';
    main.replaceChildren();
    if (screen === 'list') {
      mountView(body, { list: listModel(guide, decks) }, ({ list }) => buildList(list, act));
      main.append(icon('plus'), 'Add a deck');
    } else if (screen === 'paste') {
      nameBox.hidden = Boolean(deck); keeps.hidden = !deck;
      drawForm();
      main.append(deck ? 'Update the deck' : 'Show my deck');
      hint.textContent = 'Nothing is bought, and the list stays in your browser.';
    } else if (screen === 'deck') {
      const model = deckModel(guide, decks, deck, { filter, sticky, small });
      mountView(body, { deckId, ...model }, () => buildDeck(model, act, field));
      main.append(model.count ? `Shopping list for ${model.count} ${model.count === 1 ? 'card' : 'cards'}` : 'Nothing left to buy');
      main.disabled = !model.count;
    } else {
      const model = shoppingModel(guide, deck);
      mountView(body, { shop: model }, () => buildShopping(model, act, wantsAddress()));
      main.append('I’ve bought them');
      main.disabled = !model.count;
      hint.textContent = 'Ticks these cards as yours. Press it after you have paid.';
    }
  }

  return {
    ready: load(),
    /** From Home: always the list of decks, or the form while there is none. */
    open() {
      visible = true; show(); sticky.clear(); fields.clear();
      nameInput.value = ''; textInput.value = '';
      go(ready && !decks.length ? 'paste' : 'list', { id: '' });
      prices.open({ view: true, guide });
    },
    hide() { visible = false; },
    update(fresh) { guide = fresh; redraw(); },
    status: () => (error ? 'Could not be read' : decksStatus(decks))
  };
}
