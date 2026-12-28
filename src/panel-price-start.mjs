// The start of the Price Guide: watched cards, the last cart, a wants list and the sudden moves, each with a small line.
// DOM only; the rows come from guideModel() in panel-price-model.mjs and from panel-price-wants.mjs.
import { alertBox, button, count, el, icon, pageLink, select } from './panel-view.mjs?v=20270101a1';
import { cameraButton } from './panel-card-picture.mjs?v=20270101a1';
import { jumpLines, move, plainSection, section } from './panel-price-view.mjs?v=20270101b1';
import { LIST_END } from './panel-price-wants.mjs?v=20270101a1';

const SVG = 'http://www.w3.org/2000/svg';
const WIDTH = 64, HEIGHT = 26, EDGE = 2;

// values: one price per day, null = none. Empty when there are too few for a line.
export function sparkPoints(values) {
  const seen = values.filter(Number.isFinite);
  if (seen.length < 2) return '';
  const low = Math.min(...seen), span = Math.max(...seen) - low;
  const x = index => EDGE + index / (values.length - 1) * (WIDTH - 2 * EDGE);
  const y = value => (span ? HEIGHT - EDGE - (value - low) / span * (HEIGHT - 2 * EDGE) : HEIGHT / 2);
  return values.flatMap((value, index) => (Number.isFinite(value) ? [`${x(index).toFixed(1)},${y(value).toFixed(1)}`] : [])).join(' ');
}

function spark(values) {
  const drawing = document.createElementNS(SVG, 'svg'), line = document.createElementNS(SVG, 'polyline'), points = sparkPoints(values);
  for (const [name, value] of Object.entries({ class: 'pg-spark', width: WIDTH, height: HEIGHT, viewBox: `0 0 ${WIDTH} ${HEIGHT}`, 'aria-hidden': 'true' })) drawing.setAttribute(name, String(value));
  line.setAttribute('points', points);
  if (points) drawing.append(line);
  return drawing;
}

function changeNode(one) {
  return one.change && move(one.change, 'pg-by');
}

function row(one, open) {
  const press = button('pg-li', '', () => open(one), one.key ? `want-${one.key}` : `card-${one.metacardId}`);
  const place = el('small', one.jumped ? 'pg-alert' : '', one.jumped && icon('alert'), one.jumped || one.place);
  press.append(el('span', 'pg-card', el('span', 'pg-nm', one.name), ' ', place), spark(one.line),
    el('span', 'pg-end', el('b', '', one.price), ' ', changeNode(one)));
  return press;
}

// A sudden move opens in place: the reason with its article and figures, then the way to the card. The camera is
// beside the summary, not in it: one press target each. unfolded: the cards that are open, kept while the list is rebuilt.
function moveRow(one, open, unfolded) {
  const summary = el('summary', 'pg-li', el('span', 'pg-nm', one.name), spark(one.line), el('b', 'pg-now', one.price), icon('down'),
    el('small', '', one.place), changeNode(one));
  const all = button('btn btn-outline', 'Show price details', () => open(one), `move-card-${one.metacardId}`);
  all.setAttribute('aria-label', `Show price details of ${one.name}`);
  const node = el('details', '', summary, el('div', 'pg-told', ...jumpLines(one, true), all));
  summary.dataset.key = `move-${one.metacardId}`;
  node.dataset.key = `move-more-${one.metacardId}`;
  node.open = unfolded.has(one.metacardId);
  node.addEventListener('toggle', () => { if (node.open) unfolded.add(one.metacardId); else unfolded.delete(one.metacardId); });
  return el('div', 'pg-move', cameraButton({ productId: one.productId, name: one.name, key: `move-${one.metacardId}` }), node);
}

const more = (text, open, onClick, key) => {
  const node = button('pg-pr pg-more', text, onClick, key);
  node.setAttribute('aria-expanded', String(open));
  return node;
};
const said = (...content) => el('div', 'pg-body', ...content);
const hint = text => el('p', 'pg-small', text);

// The cards of one wants list, the biggest rise first. A long list shows both ends; the middle opens on a press.
function wantsSection(model, open, { choose, unfold, opened }) {
  const { state, name, ranked = [], rest = [] } = model;
  const pick = model.options.length > 1 ? select(model.options, model.listId, choose, { key: 'wants-list', label: 'Wants list' }) : name && el('b', '', name);
  const go = label => pageLink('btn btn-sm btn-outline', label, model.href);
  const error = model.error && alertBox('warning', '', model.error);
  const body = () => {
    if (state === 'closed') return [];
    if (state === 'failed') return [said(alertBox('warning', '', 'Your saved wants lists could not be loaded. Close KAIKATA and open it again.'))];
    if (state === 'none') return [said(error, el('p', '', 'Open one of your wants lists on Cardmarket. KAIKATA reads it by itself and shows here how the prices of its cards moved.'), go('My wants lists ↗'))];
    if (state === 'unread') return [said(pick, error, el('p', '', 'KAIKATA has not read this list yet. Open it once on Cardmarket, then its cards appear here by themselves.'), go('Open this list ↗'))];
    const cards = one => (one.metacardId ? row(one, open) : el('div', 'pg-li', el('span', 'pg-card', el('span', 'pg-nm', one.name), ' ', el('small', '', one.place))));
    const compared = state === 'ready', hidden = ranked.length - 2 * LIST_END;
    const list = hidden < 2 ? ranked.map(cards) : [...ranked.slice(0, LIST_END).map(cards),
      more(model.between ? `Hide the ${hidden} cards between` : `Show the ${hidden} cards between`, model.between, () => unfold('between'), 'wants-between'),
      ...(model.between ? ranked.slice(LIST_END, -LIST_END).map(cards) : []), ...ranked.slice(-LIST_END).map(cards)];
    return [said(pick, error,
      hint({ ready: 'Usual prices compared with 30 days ago: the biggest rise in percent first, the biggest drop last.', reading: 'Reading the older prices…' }[state] || 'There are no older prices yet, so these are only today’s prices. The ranking comes with the price history.'),
      model.missing && hint(model.missing)),
    ...list,
    compared && rest.length > 0 && more(`${model.others ? 'Hide' : 'Show'} ${count(rest.length, 'card')} without a comparison`, model.others, () => unfold('rest'), 'wants-rest'),
    ...(!compared || model.others ? rest.map(cards) : []),
    state !== 'reading' && !ranked.length && !rest.length && said(el('p', '', 'This list has no cards.')),
    el('div', 'pg-foot pg-body', hint('Prices are for all conditions and languages. “Cheapest” is the printing with the lowest offer today, where your list takes any.'),
      el('div', 'pg-acts', hint(`${model.age}. Changed it since? Open it once.`), go('Open this list ↗')))];
  };
  const node = section('wants', 'rose', 'list', 'My wants list', ...body());
  // Opened: now its prices are read.
  node.addEventListener('toggle', () => { if (node.open && state === 'closed') opened(); });
  return node;
}

/** open(row): a card was pressed. unfolded: Set of the sudden moves that are open. wants: createWantsMoves(). */
export function buildGuideStart(model, open, unfolded = new Set(), wants = null) {
  const list = (key, tone, glyph, title, rows, ...foot) => rows.length && section(key, tone, glyph, title, ...rows.map(one => (key === 'moves' ? moveRow(one, open, unfolded) : row(one, open))), ...foot);
  if (model.searching) {
    return [model.results.length ? plainSection('slate', 'search', count(model.results.length, 'card'), ...model.results.map(one => row(one, open))) : el('p', 'p-hint p-pad', 'No card with this name.')];
  }
  const { watched, cart, moves } = model;
  return [list('watched', 'blue', 'eye', 'Your watched cards', watched), list('cart', 'teal', 'cart', 'In your last cart', cart),
    [...watched, ...cart].some(one => one.line.length) && el('p', 'pg-note', 'The small lines and the changes under the prices show 30 days.'),
    !watched.length && !cart.length && el('p', 'p-hint p-pad', 'Search for a card to see its price.'),
    model.wants && wantsSection(model.wants, open, wants),
    list('moves', 'violet', 'chart', 'Sudden moves in the last 2 weeks', moves, el('p', 'pg-small pg-foot', 'The change under a price is the sudden move. A reason only fits in time, that is no proof. Without one, about 1 in 4 such moves was probably coincidence.'))];
}
