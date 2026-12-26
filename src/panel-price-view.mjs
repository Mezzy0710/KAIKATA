// The price of a card and the small price line: DOM only, the model comes from panel-price-model.mjs.
import { heading3, alertBox, button, el, icon, panelMoney, select } from './panel-view.mjs?v=20261226a1';
import { cameraButton } from './panel-card-picture.mjs?v=20261226a1';
import { shortDay } from './panel-price-model.mjs?v=20261226a1';

const SVG = 'http://www.w3.org/2000/svg';
const HEIGHT = 148, RIGHT = 44, TOP = 12, BOTTOM = 22;
const FIRST_PRINTINGS = 4;

function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
}
const svgText = (text, attributes) => svg('text', attributes, text);

// Where everything goes: scale, ticks and the path. A single missing day is bridged; longer gaps stay gaps.
export function chartGeometry(values, own, width) {
  const seen = values.filter(Number.isFinite);
  let low = Math.min(...seen), high = Math.max(...seen);
  const showOwn = Boolean(own) && own > low * 0.8 && own < high * 1.25;
  if (showOwn) { low = Math.min(low, own); high = Math.max(high, own); }
  const pad = Math.max((high - low) * 0.1, high * 0.02);
  low = Math.max(0, low - pad); high += pad;
  const step = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200].find(size => (high - low) / size <= 3.6) || 500;
  const ticks = [];
  for (let tick = Math.ceil(low / step) * step; tick <= high + 1e-9; tick += step) ticks.push(tick);
  const x = index => index / Math.max(1, values.length - 1) * (width - RIGHT - 6) + 2;
  const y = price => TOP + (high - price) / (high - low || 1) * (HEIGHT - TOP - BOTTOM);
  let path = '', drawing = false;
  values.forEach((value, index) => {
    if (!Number.isFinite(value)) { drawing = drawing && Number.isFinite(values[index + 1]); return; }
    path += `${drawing ? 'L' : 'M'}${x(index).toFixed(1)} ${y(value).toFixed(1)}`;
    drawing = true;
  });
  return { low, high, step, ticks, x, y, path, showOwn };
}

/** The line of the price. Mouse, finger and arrow keys read single days. */
export function chartNode({ days, values, own, jump = null }, width, key = '') {
  const w = Math.max(280, Math.round(width) || 328);
  const g = chartGeometry(values, own, w);
  const last = values.length - 1;
  const known = values.map((value, index) => (Number.isFinite(value) ? index : -1)).filter(index => index >= 0);
  const range = values.filter(Number.isFinite);
  const price = value => (g.step < 1 ? value.toFixed(2) : String(Math.round(value * 10) / 10));
  const cursorLine = svg('line', { y1: TOP, y2: HEIGHT - BOTTOM }), cursorDot = svg('circle', { r: 4 });
  const cursor = svg('g', { class: 'cur', visibility: 'hidden' }, cursorLine, cursorDot);
  const drawing = svg('svg', { width: w, height: HEIGHT, viewBox: `0 0 ${w} ${HEIGHT}`, 'aria-hidden': 'true' },
    ...g.ticks.flatMap(tick => [svg('line', { class: 'gr', x1: 0, x2: w - RIGHT, y1: g.y(tick), y2: g.y(tick) }),
      svgText(`€${price(tick)}`, { class: 'tk', x: w, y: g.y(tick) + 4, 'text-anchor': 'end' })]),
    ...(g.showOwn ? [svg('line', { class: 'lim', x1: 0, x2: w - RIGHT, y1: g.y(own), y2: g.y(own) }),
      svgText('your price', { class: 'lt', x: 0, y: g.y(own) + (g.y(own) > HEIGHT - BOTTOM - 16 || values.slice(0, 26).some(v => Number.isFinite(v) && g.y(v) > g.y(own) && g.y(v) < g.y(own) + 22) ? -5 : 14) })] : []),
    svg('path', { class: 'ln1', d: g.path }),
    ...(jump === null ? [] : [svg('circle', { class: 'jp', cx: g.x(jump), cy: g.y(values[jump]), r: 5 })]),
    svg('circle', { class: 'nw', cx: g.x(known.at(-1)), cy: g.y(values[known.at(-1)]), r: 4 }),
    svgText(shortDay(days[0]), { class: 'tk', x: 0, y: HEIGHT - 4 }),
    svgText(shortDay(days[Math.round(last / 2)]), { class: 'tk', x: (w - RIGHT) / 2, y: HEIGHT - 4, 'text-anchor': 'middle' }),
    svgText(shortDay(days[last]), { class: 'tk', x: w - RIGHT, y: HEIGHT - 4, 'text-anchor': 'end' }),
    cursor);
  const tip = el('div', 'ctip');
  tip.hidden = true;
  const spoken = el('span', 'sr-only');
  spoken.setAttribute('role', 'status');
  const node = el('div', 'chart', drawing, tip, spoken);
  node.tabIndex = 0;
  if (key) node.dataset.key = key;
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', `Price from ${shortDay(days[known[0]])} to ${shortDay(days[known.at(-1)])}: lowest ${panelMoney(Math.min(...range))}, highest ${panelMoney(Math.max(...range))}, today ${panelMoney(values[known.at(-1)])}.${jump === null ? '' : ` Sudden move around ${shortDay(days[jump])}.`} Arrow keys read single days.`);
  let at = null;
  const read = index => {
    at = index;
    const value = values[index];
    cursor.setAttribute('visibility', 'visible');
    for (const name of ['x1', 'x2']) cursorLine.setAttribute(name, String(g.x(index)));
    cursorDot.setAttribute('cx', String(g.x(index)));
    cursorDot.setAttribute('cy', String(g.y(value)));
    tip.textContent = spoken.textContent = `${shortDay(days[index])}: ${panelMoney(value)}`;
    tip.hidden = false;
    tip.style.left = `${Math.max(0, Math.min(w - 120, g.x(index) - 55))}px`;
  };
  const hide = () => { at = null; cursor.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  const nearest = event => {
    const offset = event.clientX - drawing.getBoundingClientRect().left;
    read(known.reduce((a, b) => (Math.abs(g.x(b) - offset) < Math.abs(g.x(a) - offset) ? b : a)));
  };
  node.addEventListener('pointermove', nearest);
  node.addEventListener('pointerdown', nearest);
  node.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') hide(); });
  node.addEventListener('blur', hide);
  node.addEventListener('keydown', event => {
    const position = at === null ? known.length - 1 : known.indexOf(at);
    const to = { ArrowLeft: position - 1, ArrowRight: position + 1, Home: 0, End: known.length - 1 }[event.key];
    if (event.key === 'Escape') { hide(); return; }
    if (to === undefined) return;
    event.preventDefault();
    read(known[Math.max(0, Math.min(known.length - 1, to))]);
  });
  return node;
}

const box = (title, text, ...more) => el('div', 'pg-get', el('b', '', title), text && el('p', '', text), ...more);
const retry = (label, onClick, key) => {
  const node = button('btn btn-outline btn-sm', '', onClick, key);
  node.append(icon('refresh'), label);
  return node;
};
const statusRow = (glyph, tone, text, ...more) => el('div', 'w-guide pg-status', el('span', `w-glyph ${tone}`.trim(), icon(glyph)), el('span', '', text), ...more);
const headRow = (left, right) => el('div', 'pg-head', heading3('', left), el('span', '', right));

function historyBox(model, act) {
  if (model.state === 'loading') {
    const bar = el('div', 'progress', el('span'));
    bar.children[0].style.width = `${Math.round(model.share * 100)}%`;
    const node = box('Loading the price history', 'Once, about 7 MB. After that only the new days.', bar);
    bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', 'Price history loaded');
    bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100'); bar.setAttribute('aria-valuenow', String(Math.round(model.share * 100)));
    node.dataset.say = 'Loading the price history';
    return node;
  }
  if (model.state === 'unreachable' || model.state === 'none') {
    const title = model.state === 'none' ? 'No price history yet' : 'The price history could not be loaded';
    const node = box(title, 'The price above is from today. Until the history is here, there is no line and no low or high.',
      retry(model.state === 'none' ? 'Load' : 'Try again', () => act('history'), 'history-retry'));
    node.dataset.say = title;
    return node;
  }
  if (model.state === 'short') return box('No history for this printing', `Prices only since ${model.since}.`);
  return null;
}

function newsRow(news, act) {
  if (!news) return null;
  const check = news.action && button('link-btn', news.action.label, () => act('news'), 'news-check');
  if (check) { check.disabled = news.action.disabled; check.dataset.tip = 'Asks Scryfall one general question about announced cards.'; }
  return el('div', 'pg-news',
    statusRow(news.found ? 'sparkles' : 'clock', news.found ? 'warn' : '', news.text),
    ...news.more.map(line => el('p', 'pg-note', line)),
    news.found && news.stale && el('p', 'pg-note', `Checked ${news.checked}.`),
    news.error && el('div', 'pg-pad', alertBox('danger', '', news.error)),
    check && el('div', 'pg-check', check));
}
const costBox = cost => cost && el('div', 'pg-cost', el('b', '', cost.total), el('p', '', cost.parts), el('p', '', cost.caveat));
const factRow = (label, small, value) => el('div', 'pg-row', el('span', '', label, small && el('small', '', small)), el('span', 'pg-value', value), el('span', 'pg-change', ''));
const rangeSection = range => range && el('section', '', headRow(range.title, 'usual price'),
  ...range.rows.map(row => factRow(row.label, row.day, row.value)), el('p', 'pg-fact', range.sentence));
const finishSection = finishes => finishes && el('section', '', headRow('Foil and non-foil', 'usual price'),
  ...finishes.rows.map(row => factRow(row.label, row.set, row.value)), el('p', 'pg-fact', finishes.sentence));

// missing: the history line of the Watchlist when days could not be loaded, or null.
// whyOpen: the details of the sudden move are shown.
export function buildPriceView(model, { act, width, allPrintings, missing, whyOpen = false }) {
  const pick = select(model.options, model.scope, value => act('scope', value), { key: 'printing', label: 'Printing' });
  const foil = el('input');
  foil.type = 'checkbox'; foil.checked = model.finish === 'foil'; foil.dataset.key = 'foil';
  foil.addEventListener('change', () => act('foil', foil.checked ? 'foil' : 'nonfoil'));
  const picker = el('div', 'pg-picker', cameraButton({ productId: model.camera.productId, name: model.name, set: model.camera.set, key: 'picker' }), pick,
    model.foil && el('label', 'p-check pg-foil', foil, el('span', '', 'Foil')));
  const tip = (text, data) => {
    const node = button('pg-tip', text, () => {});
    node.append(icon('info'));
    node.dataset.tip = data;
    return node;
  };
  const hero = el('div', 'pg-hero', el('div', 'pg-big', model.price), el('div', 'pg-label', model.label),
    el('div', 'pg-under', tip('usual price', 'The usual price is Cardmarket’s own “trend”: what copies really sell for, not what sellers ask. It mixes all conditions and languages.'), el('span', '', model.offers)),
    el('div', 'pg-under pg-right', model.label ? tip('for the last 90 days', model.labelTip) : ''));
  const history = historyBox(model, act);
  const rows = model.rows.map(row => el('div', 'pg-row', el('span', '', row.label, row.note && el('small', '', row.note)), el('span', 'pg-value', row.value), el('span', 'pg-change', row.change)));
  const shown = allPrintings ? model.printings : model.printings.slice(0, FIRST_PRINTINGS);
  const printing = row => {
    const press = button('pg-press', '', () => act('scope', row.id), `printing-${row.id}`);
    press.append(el('span', 'pg-name', el('span', 'pg-set', row.set), row.version && el('small', '', row.version)), el('span', 'pg-value', row.value), el('span', 'pg-change', row.change), icon('right'));
    return el('div', 'pg-line', cameraButton({ productId: row.id, name: model.name, set: [row.set, row.version].filter(Boolean).join(', '), key: `printing-${row.id}` }), press);
  };
  const why = model.jump && button('link-btn pg-why', model.jump.known ? 'Why?' : 'Details', () => act('why'), 'jump-why');
  if (why) { why.setAttribute('aria-expanded', String(whyOpen)); why.setAttribute('aria-label', 'What is known about this sudden move'); }
  const rest = model.printings.length - FIRST_PRINTINGS;
  const more = rest > 0 && button('pg-more', allPrintings ? 'Show fewer' : `${rest} more ${rest === 1 ? 'printing' : 'printings'}`, () => act('more'), 'more-printings');
  if (more) more.setAttribute('aria-expanded', String(allPrintings));
  const facts = model.facts || {};
  return [picker, hero,
    model.note && el('p', 'pg-note', model.note),
    newsRow(facts.news, act),
    costBox(facts.cost),
    history && el('div', 'pg-pad', history),
    model.chart && el('div', 'pg-pad', chartNode(model.chart, width, 'chart')),
    missing && statusRow('alert', 'warn', missing.text, retry(missing.action, () => act('history'), 'history-missing')),
    model.jump && statusRow('alert', 'warn', model.jump.text, why),
    model.jump && whyOpen && el('div', 'pg-reason', ...model.jump.details.map(line => el('p', '', line))),
    model.sentence && statusRow(model.sentence.glyph, model.sentence.tone, model.sentence.text),
    rows.length && el('section', '', headRow('Before', 'change since then'), ...rows),
    rangeSection(facts.range),
    finishSection(facts.finishes),
    model.printings.length && el('section', '', headRow(model.printingsTitle, 'usual price'), ...shown.map(printing), more)];
}
