// "My decks": DOM only, the words and figures come from deck-model.mjs. act(action, detail) is every press.
// Every card has a camera beside its name, never inside another button.
import { alertBox, button, el, heading3, icon, keyNumber, pageLink } from './panel-view.mjs?v=20270101a1';
import { plainSection } from './panel-price-view.mjs?v=20270101f1';
import { cameraButton } from './panel-card-picture.mjs?v=20270101e1';

const small = (...text) => el('span', 'x-small', ...text);
const camera = (one, key) => one && cameraButton({ ...one, key });
const note = ({ tone = '', glyph, strong = '', text = '' }) => el('p', `d-note ${tone}`.trim(), icon(glyph), el('span', '', strong && el('b', '', strong), strong && text && ' ', text));
export const noteNodes = lines => lines.map(note);

// ── all decks ─────────────────────────────────────────────────────────────────────────────
export const buildList = (decks, act) => [
  el('p', 'd-lead', decks.length ? 'See what a deck still costs, try cheap cards before you buy expensive ones, and copy the rest to Cardmarket.'
    : 'Paste a deck list. KAIKATA shows what it costs, dearest cards first, names cheaper cards to try, and copies the rest to Cardmarket.'),
  ...decks.map(deck => {
    const node = button('d-deck', '', () => act('open', deck.id), `deck-${deck.id}`);
    node.append(el('span', '', el('b', '', deck.name), small(deck.text)), el('b', '', deck.total), icon('right'));
    return node;
  })
];

// ── one deck ──────────────────────────────────────────────────────────────────────────────
function rowNode(row, act) {
  const own = el('input'), go = button('d-go', '', () => act('card', row.id), `card-${row.id}`);
  own.type = 'checkbox'; own.checked = row.own; own.dataset.key = `own-${row.id}`;
  own.setAttribute('aria-label', `I own ${row.name}`);
  own.addEventListener('change', () => act('own', { id: row.id, own: own.checked }));
  go.append(el('span', 'd-name', row.qty > 1 && `${row.qty} × `, row.name), el('span', 'd-price', el('b', '', row.price), row.before && el('s', '', el('span', 'sr-only', 'instead of '), row.before)), icon('right'));
  return el('div', `d-row${row.own ? ' off' : ''}`, el('label', 'd-own', own), camera(row.picture, `own-${row.id}`), go,
    row.text && el('div', `d-sub ${row.tone}${row.camera || row.glyph ? '' : ' plain'}`.trim(), row.camera ? camera(row.camera, `try-${row.id}`) : row.glyph && icon(row.glyph), el('span', '', row.text)));
}

const cardAt = (label, name, price, cam, key) => el('div', 'd-side', small(label), el('b', '', name), el('div', 'd-with', camera(cam, key), small(price)));
function testNode(test, act) {
  const press = (action, label, key) => button('btn btn-sm btn-outline', label, () => act(action, test.id), `${key}-${test.id}`);
  const node = el('section', 'd-test', el('div', 'd-duo', cardAt('Now', test.now.name, test.now.price, test.now.camera, `now-${test.id}`), icon('right'), cardAt('Original', test.name, test.price, test.camera, `original-${test.id}`)),
    ...(test.asks ? [el('p', '', 'How did it play?'), el('div', 'd-acts', press('original', 'Buy the original', 'original'), press('stay', test.stay, 'stay'), press('watch', 'Watch its price', 'watch'))]
      : [el('p', 'x-small', 'On your shopping list. Once you have bought it, decide here whether the original is worth it.')]));
  node.setAttribute('aria-label', `${test.now.name} instead of ${test.name}`);
  return node;
}

/** field(key, text, label): the text field for a card name, which outlives a redraw. */
function unknownBox(lines, act, field) {
  if (!lines.length) return null;
  const one = lines.length === 1, node = el('section', 'x-box x-need d-need', el('p', 'd-note warn', icon('alert'), el('b', '', `${lines.length} ${one ? 'line' : 'lines'} not understood`)),
    ...lines.map((line, index) => el('div', 'd-fix', field(`fix-${line.text}`, line.text, `Card name for “${line.text}”`), button('btn btn-outline', 'Fix', () => act('fix', index), `fix-${index}`))),
    button('link-btn', one ? 'Leave it out' : 'Leave them all out', () => act('leave-out'), 'leave-out'));
  node.setAttribute('aria-label', 'Lines not understood');
  return node;
}

export function buildDeck(model, act, field) {
  const chips = el('div', 'd-chips', ...model.tabs.map(([key, label, amount]) => {
    const node = button('', '', () => act('filter', key), `filter-${key}`);
    node.append(label, ' ', el('span', '', String(amount)));
    node.setAttribute('aria-pressed', String(key === model.filter));
    return node;
  }));
  chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Which cards to show');
  const { small: low } = model, fold = low && button('d-more', '', () => act('small'), 'small');
  if (fold) { fold.append(el('span', '', low.title, low.text && small(low.text)), icon(low.open ? 'up' : 'down')); fold.setAttribute('aria-expanded', String(low.open)); }
  return [
    el('div', 'd-key', keyNumber({ value: model.total, label: 'still to buy, without shipping', side: model.count, sideLabel: model.count === 1 ? 'card' : 'cards', sideIcon: 'layers' })),
    model.notes.length > 0 && el('div', 'd-notes', ...noteNodes(model.notes)),
    unknownBox(model.unknown, act, field), chips,
    ...(model.filter === 'test' ? model.tests.map(test => testNode(test, act)) : [
      (model.rows.length > 0 || low) && el('div', 'd-head', small('Own it?'), small('Usual price')),
      ...model.rows.map(row => rowNode(row, act)), fold,
      low?.open && low.all && el('div', 'd-pad', button('btn btn-sm btn-outline', 'I own all of these', () => act('own-small'), 'own-small')),
      ...(low?.rows ?? []).map(row => rowNode(row, act))]),
    model.empty && el('p', 'd-lead', model.filter === 'test' ? 'No cards to test. Open an expensive card and choose a cheaper one to try first.' : 'Nothing here.'),
    el('div', 'd-end', button('link-btn', 'Changed the deck? Paste it again', () => act('again'), 'again'), button('link-btn', 'Delete this deck', () => act('delete'), 'delete'))
  ];
}

// ── the shopping list ─────────────────────────────────────────────────────────────────────
export function buildShopping(model, act, address) {
  const list = el('textarea', 'p-input d-list');
  list.readOnly = true; list.value = model.parts.join('\n\n'); list.dataset.key = 'shopping-text';
  list.setAttribute('aria-label', 'Your shopping list');
  const parts = model.parts.length > 1;
  const step = (title, ...content) => el('li', '', el('div', '', heading3('d-step', title), ...content));
  return [
    el('div', 'd-key', keyNumber({ value: model.total, label: 'usual prices, without shipping', side: model.count, sideLabel: model.count === 1 ? 'card' : 'cards', sideIcon: 'layers' })),
    model.swaps.length > 0 && el('section', 'd-swaps', el('p', '', el('b', '', 'To try first')), ...model.swaps.map(one => el('div', 'd-with', camera(one.camera, `swap-${one.id}`), el('span', '', el('b', '', one.name), ` instead of ${one.instead}`)))),
    el('ol', 'd-steps',
      step('Copy your list', el('p', '', `Every line has a number and a name, so any printing counts.${parts ? ' Cardmarket takes 150 lines per list, so this one comes in parts: make one wants list for each.' : ''}`), list,
        el('div', 'd-acts', ...model.parts.map((_, index) => button('btn btn-sm btn-primary', parts ? `Copy part ${index + 1}` : `Copy ${model.count} ${model.count === 1 ? 'card' : 'cards'}`, () => act('copy', index), `copy-${index}`)))),
      step('Paste it into a wants list', el('p', '', 'On Cardmarket, create a wants list, press “Add Deck List”, paste, then press “Add”. Cardmarket names every card it did not find.'), el('div', 'd-acts', pageLink('btn btn-sm btn-outline', 'Open my wants lists ↗', address))),
      step('Set condition and language', el('p', '', 'The copied list says nothing about them, so set them on the wants list.')),
      step('Start the Shopping Wizard', el('p', '', 'Then open the Cart Optimizer here. It reads the result and looks for a cheaper way to buy it.')))
  ];
}

// ── one card, inside the price view ───────────────────────────────────────────────────────
/** pick: the text field for a card the user knows, or null while it is closed. */
export function choiceNodes(model, act, pick) {
  const options = el('div', 'd-options', ...model.options.map(one => {
    const input = el('input'), id = `deck-choice-${one.value}`, label = el('label', '', el('b', '', one.title), one.text && small(one.text));
    input.type = 'radio'; input.name = 'deck-choice'; input.id = id; input.value = one.value; input.checked = one.value === model.picked; input.dataset.key = id;
    input.addEventListener('change', () => act('choose', one));
    label.htmlFor = id;
    return el('div', `d-option${input.checked ? ' on' : ''}`, input, label, camera(one.camera, id), el('b', 'd-price', one.price));
  }));
  options.setAttribute('role', 'radiogroup'); options.setAttribute('aria-label', 'What do you want to do?');
  return [plainSection('slate', 'layers', 'What do you want to do?', options,
    model.say && el('p', 'd-say', model.say),
    el('div', 'd-say', model.tip && el('p', '', model.tip.strong && el('b', '', `${model.tip.strong} `), model.tip.text),
      pick ? el('div', 'd-fix', pick, button('btn btn-outline', 'Use it', () => act('use'), 'pick-use')) : button('link-btn', 'Try another card you know', () => act('pick'), 'pick-open'),
      pageLink('w-link', 'Look for similar cards on EDHREC ↗', model.similar), button('link-btn', 'Watch its price', () => act('watch'), 'pick-watch')))];
}

export const needPrices = (loading, act) => {
  const load = button('btn btn-outline', loading ? 'Loading…' : 'Load daily prices', () => act('load'), 'decks-load');
  load.disabled = loading;
  return [el('div', 'd-pad p-stack', alertBox('info', '', 'KAIKATA needs the daily prices to know the cards of your list. About 47 MB, once.'), load)];
};
