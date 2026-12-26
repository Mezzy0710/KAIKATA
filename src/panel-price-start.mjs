// The start of the Price Guide: watched cards, the last cart and the sudden moves, each with a small line.
// DOM only; the rows come from guideModel() in panel-price-model.mjs.
import { button, el, icon } from './panel-view.mjs?v=20261227c1';
import { move, section } from './panel-price-view.mjs?v=20261227c1';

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

function row(one, open, key) {
  const press = button('pg-li', '', () => open(one), `${key}-${one.metacardId}`);
  const place = el('small', one.jumped ? 'pg-up' : '', one.jumped && icon('alert'), one.jumped || one.place);
  const amount = one.change.replace(/^[+−]/, '');
  const change = { text: amount, tone: one.tone, said: one.tone ? `${amount} ${one.tone === 'up' ? 'dearer' : 'cheaper'}` : 'no change' };
  press.append(el('span', 'pg-card', el('span', 'pg-nm', one.name), ' ', place), spark(one.line),
    el('span', 'pg-end', el('b', '', one.price), ' ', one.change && move(change, 'pg-by')));
  return press;
}

/** open(row): a card was pressed. */
export function buildGuideStart(model, open) {
  const list = (key, tone, glyph, title, rows, ...more) => rows.length && section(key, tone, glyph, title, ...rows.map(one => row(one, open, key === 'moves' ? 'move' : 'card')), ...more);
  if (model.searching) {
    return [list('results', 'slate', 'search', `${model.results.length} ${model.results.length === 1 ? 'card' : 'cards'}`, model.results) || el('p', 'p-hint p-pad', 'No card with this name.')];
  }
  const { watched, cart, moves } = model;
  return [list('watched', 'blue', 'eye', 'Your watched cards', watched), list('cart', 'teal', 'cart', 'In your last cart', cart),
    [...watched, ...cart].some(one => one.line.length) && el('p', 'pg-note', 'The small lines and the amounts under the prices show 30 days.'),
    !watched.length && !cart.length && el('p', 'p-hint p-pad', 'Search for a card to see its price.'),
    list('moves', 'violet', 'chart', 'Sudden moves in the last 2 weeks', moves, el('p', 'pg-small pg-foot', 'The amount is the sudden move. A reason only fits in time, that is no proof. Without one, about 1 in 4 such moves was probably coincidence.'))];
}
