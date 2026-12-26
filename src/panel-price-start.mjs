// The start of the Price Guide: watched cards, the last cart and the sudden moves, each with a small line.
// DOM only; the rows come from guideModel() in panel-price-model.mjs.
import { button, el, icon } from './panel-view.mjs?v=20261228a1';
import { cameraButton } from './panel-card-picture.mjs?v=20261228a1';
import { jumpLines, move, section } from './panel-price-view.mjs?v=20261228a1';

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
  const amount = one.change.replace(/^[+−]/, '');
  const change = { text: amount, tone: one.tone, said: one.tone ? `${amount} ${one.tone === 'up' ? 'dearer' : 'cheaper'}` : 'no change' };
  return one.change && move(change, 'pg-by');
}

function row(one, open) {
  const press = button('pg-li', '', () => open(one), `card-${one.metacardId}`);
  const place = el('small', one.jumped ? 'pg-up' : '', one.jumped && icon('alert'), one.jumped || one.place);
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

/** open(row): a card was pressed. unfolded: Set of the sudden moves that are open. */
export function buildGuideStart(model, open, unfolded = new Set()) {
  const list = (key, tone, glyph, title, rows, ...more) => rows.length && section(key, tone, glyph, title, ...rows.map(one => (key === 'moves' ? moveRow(one, open, unfolded) : row(one, open))), ...more);
  if (model.searching) {
    return [list('results', 'slate', 'search', `${model.results.length} ${model.results.length === 1 ? 'card' : 'cards'}`, model.results) || el('p', 'p-hint p-pad', 'No card with this name.')];
  }
  const { watched, cart, moves } = model;
  return [list('watched', 'blue', 'eye', 'Your watched cards', watched), list('cart', 'teal', 'cart', 'In your last cart', cart),
    [...watched, ...cart].some(one => one.line.length) && el('p', 'pg-note', 'The small lines and the amounts under the prices show 30 days.'),
    !watched.length && !cart.length && el('p', 'p-hint p-pad', 'Search for a card to see its price.'),
    list('moves', 'violet', 'chart', 'Sudden moves in the last 2 weeks', moves, el('p', 'pg-small pg-foot', 'The amount is the sudden move. A reason only fits in time, that is no proof. Without one, about 1 in 4 such moves was probably coincidence.'))];
}
