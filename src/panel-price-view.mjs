// The price of a card and the small price line: DOM only, the model comes from panel-price-model.mjs.
import { heading3, alertBox, button, el, icon, pageLink, panelMoney, select } from './panel-view.mjs?v=20270101a1';
import { isSectionOpen, setSectionOpen } from './panel-price-memory.mjs?v=20270101a1';
import { languageNodes } from './panel-language-offer.mjs?v=20270101c1';
import { germanNodes } from './panel-german-offer.mjs?v=20270101c1';
import { swapNodes } from './panel-price-swap.mjs?v=20270101e1';
import { PLAY_CREDIT } from './price-play.mjs';
import { shortDay } from './panel-price-model.mjs?v=20270101f1';

const SVG = 'http://www.w3.org/2000/svg';
const HEIGHT = 140, RIGHT = 44, TOP = 12, BOTTOM = 22;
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
  let path = '', area = '', from = 0, before = 0, drawing = false;
  const close = () => { if (path) area += `L${x(before).toFixed(1)} ${HEIGHT - BOTTOM}L${x(from).toFixed(1)} ${HEIGHT - BOTTOM}Z`; };
  values.forEach((value, index) => {
    if (!Number.isFinite(value)) { drawing = drawing && Number.isFinite(values[index + 1]); return; }
    if (!drawing) { close(); from = index; }
    const point = `${drawing ? 'L' : 'M'}${x(index).toFixed(1)} ${y(value).toFixed(1)}`;
    path += point; area += point; before = index;
    drawing = true;
  });
  close();
  return { low, high, step, ticks, x, y, path, area, showOwn };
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
    ...(g.area ? [svg('path', { class: 'area', d: g.area })] : []),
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
const small = text => el('p', 'pg-small', text);
const lead = (...parts) => el('p', 'pg-lead', ...parts);
const line = (glyph, tone, ...content) => el('div', `pg-say ${tone}`.trim(), icon(glyph), el('div', '', ...content));
const part = (...content) => el('div', 'pg-part', ...content);
const fact = (title, value, text) => el('div', 'pg-figure', el('b', '', title), value && el('span', 'pg-n', value), text && small(text));

const headOf = (glyph, title) => [el('span', 'pg-ic', icon(glyph)), heading3('pg-q', title)];

/** One question with its color and icon. A press on its head closes or opens it, for every card and across restarts. key: where its tile leads. */
export function section(key, tone, glyph, question, ...content) {
  const head = el('summary', 'pg-top', ...headOf(glyph, question), el('span', 'more', icon('down')));
  const node = el('details', `pg-sec ${tone}`, head, ...content);
  head.dataset.key = `section-${key}`;
  node.dataset.section = key;
  node.open = isSectionOpen(key);
  // Also fires for a section that is drawn open: then nothing changed.
  node.addEventListener('toggle', () => { if (node.isConnected !== false) setSectionOpen(key, node.open); });
  return node;
}
/** The same look for what is always open. */
export const plainSection = (tone, glyph, title, ...content) => el('section', `pg-sec ${tone}`, el('div', 'pg-top', ...headOf(glyph, title)), ...content);
const body = (...content) => el('div', 'pg-body', ...content);

const hidden = text => { const node = el('span', '', text); node.setAttribute('aria-hidden', 'true'); return node; };
/** A change with its sign, the percent below it: green is up, red is down. */
export const move = ({ text, share = '', tone, said = '' }, className = '') => el('b', `${className} ${tone && `pg-${tone}`}`.trim(),
  said && el('span', 'sr-only', said), hidden(text), share && hidden(share));

const TILES = [['price', 'blue', 'chart'], ['pay', 'teal', 'truck'], ['why', 'violet', 'trophy'], ['next', 'rose', 'calendar']];
const tileRow = (tiles, act) => el('div', 'pg-tiles', ...TILES.map(([key, tone, glyph]) => {
  const node = button(`pg-tile ${tone}`, '', () => act('section', key), `tile-${key}`);
  node.append(el('span', 'pg-ic', icon(glyph)), el('span', '', el('b', '', tiles[key][0]), ' ', el('small', '', tiles[key][1])));
  return node;
}));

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
  return model.state === 'blank' ? lead('There are too few days with a price for this printing to compare.') : null;
}

function gauge(range) {
  const dot = el('i'), today = el('span', '', 'today');
  dot.style.left = `${range.at}%`;
  today.style.left = `${Math.max(9, Math.min(91, range.at))}%`;
  const bar = el('div', 'pg-gauge', today, dot);
  bar.setAttribute('aria-hidden', 'true');
  const end = ({ value, day }, word) => el('div', '', el('b', '', value), el('span', '', `${word}, ${day}`));
  return el('div', '', bar, el('div', 'pg-ends', end(range.low, 'lowest'), end(range.high, 'highest')), range.since && small(`Prices since ${range.since}.`));
}

/** What is known about a sudden move: the reason, its article, (all) the figures, and the search for more. */
export const jumpLines = ({ details, source, search }, all) => [el('p', '', details[0]),
  source && el('p', '', 'Source: ', pageLink('', source.site, source.url), `, ${source.when}.`), ...(all ? details.slice(1) : []).map(text => el('p', '', text)),
  search && el('p', 'pg-reason', pageLink('btn btn-sm btn-outline', 'Search for a reason ↗', search), el('small', '', 'Opens Claude with the question filled in. You press Send there.'))];

function priceSection(model, facts, { act, width, missing, whyOpen }) {
  const jump = model.jump;
  const why = jump && button('link-btn pg-why', whyOpen ? 'Less' : 'More', () => act('why'), 'jump-why');
  if (why) { why.setAttribute('aria-expanded', String(whyOpen)); why.setAttribute('aria-label', 'What is known about this sudden move'); }
  const history = historyBox(model, act);
  return section('price', 'blue', 'chart', 'Is today a good price?', body(
    model.verdict && lead(el('b', '', model.verdict[0]), ` ${model.verdict[1]}`),
    model.lead && lead('This printing is new here, so there are no older prices to compare. The line shows the cheapest of the others.'),
    history,
    facts.range && gauge(facts.range),
    model.chart && chartNode(model.chart, width, 'chart'),
    missing && line('alert', 'warn', missing.text, retry(missing.action, () => act('history'), 'history-missing')),
    jump && el('div', 'pg-jump', line('alert', 'warn', el('b', '', `${jump.text}. `), ...jumpLines(jump, whyOpen), jump.details.length > 1 && why)),
    model.changes.length > 0 && el('div', 'pg-changes', ...model.changes.map(one => el('div', '', small(one.label), move(one)))),
    model.swing && line(model.swing.glyph, model.swing.tone, model.swing.text),
    model.verdict && small('The past says nothing about tomorrow: in our test, prices marked low, normal or high all came close to a coin flip afterwards.')));
}

function paySection({ cost }, { german, act }) {
  const found = german && germanNodes(german, act);
  if (!cost) return section('pay', 'teal', 'truck', 'What would I really pay?', body(lead('There is no usual price for this printing.'), found));
  const bar = el('div', 'pg-stack', ...cost.rows.map(row => { const node = el('i'); node.style.flex = String(row.amount); return node; }));
  bar.setAttribute('aria-hidden', 'true');
  return section('pay', 'teal', 'truck', 'What would I really pay?', body(
    found,
    lead('One copy alone from a German seller who asks the usual price:'),
    el('div', 'pg-cost', bar, ...cost.rows.map(row => el('div', 'pg-r', el('i', 'pg-key'), el('span', '', row.label), el('span', '', row.value))),
      el('div', 'pg-r pg-sum', el('span', '', 'Together'), el('span', 'pg-badge', 'Estimate'), el('span', '', cost.total))),
    small(cost.caveat)));
}

function barRow({ name, width, value }) {
  const fill = el('i');
  fill.style.width = `${width}%`;
  return el('div', 'pg-bar', el('span', '', name), el('u', '', fill), el('span', '', value));
}

function playPart(play) {
  if (!play) return part(el('b', '', 'Tournament decks'), small('No tournament figures yet. They come with the daily prices.'));
  const credit = el('a', '', PLAY_CREDIT.name, el('span', 'sr-only', ' (new tab)'));
  credit.href = PLAY_CREDIT.url; credit.target = '_blank'; credit.rel = 'noopener noreferrer';
  return part(el('b', '', 'Tournament decks'), play.none && lead(play.none),
    play.rows.length > 0 && el('div', '', ...play.rows.map(barRow)), el('p', 'pg-small', `${play.note} Data provided by `, credit));
}

// What cards sold the same way cost, beside this one.
function comparePart({ title, rows, text }) {
  return part(el('b', '', 'Compared with similar cards'), small(`${title}. Half of them cost the typical price or less.`), el('div', '', ...rows.map(barRow)), lead(text),
    small('Which card was in which product comes from MTGJSON. How many copies were printed is not public.'));
}

function yearsChart(years) {
  if (years.length < 2) return null;
  const top = Math.max(...years.map(one => one.count));
  const bars = el('div', 'pg-years', ...years.map(one => {
    const node = el('i', one.count ? '' : 'none');
    if (one.count) { node.style.height = `${Math.max(18, Math.round(one.count / top * 100))}%`; node.title = `${one.year}: ${one.count}`; }
    return node;
  }));
  bars.setAttribute('role', 'img');
  bars.setAttribute('aria-label', `Sets per year: ${years.filter(one => one.count).map(one => `${one.year} ${one.count}`).join(', ')}`);
  const ends = el('div', 'pg-ends', el('span', '', String(years[0].year)), el('span', '', String(years.at(-1).year)));
  ends.style.maxWidth = `${Math.max(90, years.length * 16)}px`;
  return el('div', '', bars, ends);
}

// What stands in the two Scryfall sections while there is no answer.
function withoutFacts(facts, act) {
  if (facts.state === 'basic') return [lead('Nearly every set has basic lands, so a rank or a number of printings says nothing here.')];
  if (facts.state === 'none') return [lead('Scryfall does not know a playing card with this name.')];
  if (facts.state === 'asking') return [lead('Asking Scryfall…')];
  if (facts.state === 'error') return [alertBox('danger', '', facts.error), retry('Try again', () => act('facts'), 'facts-retry')];
  return [lead('Commander rank, printings and announced versions come from Scryfall. You switched it off under “Pictures and daily prices”.'),
    retry('Ask Scryfall about this card', () => act('facts'), 'facts-retry')];
}

const swapSection = (swap, act) => swap && section('swap', 'slate', 'swap', 'Is there a cheaper card like it?', ...swapNodes(swap, card => act('swap', card)));

function whySection(facts, act) {
  const { why } = facts;
  return section('why', 'violet', 'trophy', 'Why does it cost this much?', body(...(!why ? withoutFacts(facts, act) : [
    why.answer ? lead(el('b', '', why.answer)) : why.ask?.length > 0 && lead('Comparing it with similar cards…'),
    fact('Commander', why.rank.value, why.rank.text),
    why.leads && el('p', 'pg-small', 'It can also lead a Commander deck. ', pageLink('', 'How many decks it leads, at EDHREC', why.leads)),
    playPart(why.play),
    why.does && part(el('b', '', 'What it does'), lead(`${why.does.value}. ${why.does.text}`), small(why.does.note)),
    why.sold && part(fact('How it was sold', why.sold.value, why.sold.text)),
    why.compare && comparePart(why.compare),
    part(fact('Printed in', why.printed.value, why.printed.text), yearsChart(why.printed.years),
      why.reserved && line('lock', '', el('b', '', 'On the Reserved List.'), ' Wizards of the Coast has promised not to print this card again.'))
  ])));
}

function nextSection(facts) {
  const event = one => {
    const day = one.day && new Date(`${one.day}T00:00:00Z`);
    const tile = day ? el('span', 'pg-cal', el('small', '', day.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })), String(day.getUTCDate())) : el('span', 'pg-cal none', icon('check'));
    return el('div', 'pg-event', tile, el('div', '', lead(el('b', '', one.title)), small(one.text)));
  };
  const waiting = { basic: 'Every new set has new basic lands.', none: 'Nothing is known about it.', asking: 'Asking Scryfall…' }[facts.state] || 'This also comes from Scryfall.';
  return section('next', 'rose', 'calendar', 'What is coming up?', body(...(facts.next ? facts.next.map(event) : [lead(waiting)])));
}

function printingSection(model, { act, allPrintings, language }) {
  if (model.printings.length < 2) return null;
  const rest = model.printings.length - FIRST_PRINTINGS;
  const rows = (allPrintings ? model.printings : model.printings.slice(0, FIRST_PRINTINGS)).map(row => {
    const press = button('pg-pr', '', () => act('scope', row.id), `printing-${row.id}`);
    press.append(el('span', 'pg-name', el('span', '', row.set), row.version && ' ', row.version && el('small', '', row.version)), el('b', '', row.value), el('span', 'pg-change', row.change), icon('right'));
    return press;
  });
  const more = rest > 0 && button('pg-pr pg-more', allPrintings ? 'Show fewer' : `${rest} more`, () => act('more'), 'more-printings');
  if (more) more.setAttribute('aria-expanded', String(allPrintings));
  return section('printings', 'slate', 'layers', 'Which printing?', language?.language && body(small('Usual prices, for all languages.')), ...rows, more);
}

function hero(model, facts, { act, picture, language }) {
  const one = language?.language; // then the big figure is the lowest offer in it, and the usual price says that it is not
  const tip = button('pg-tip', 'usual price', () => {});
  tip.append(icon('info'));
  tip.dataset.tip = 'The usual price is Cardmarket’s own “trend”: what copies really sell for, not what sellers ask. It mixes all conditions and languages.';
  const finish = (value, label) => {
    const node = button('', '', () => act('foil', value), `finish-${value}`);
    node.append(label, !one && el('b', '', facts.finishes[value]));
    node.setAttribute('aria-pressed', String(model.finish === value));
    return node;
  };
  return el('div', `pg-hero${picture ? '' : ' no-pic'}`, picture, el('div', '',
    select(model.options, model.scope, value => act('scope', value), { key: 'printing', label: 'Printing' }),
    el('div', 'pg-big', one ? language.big : model.price),
    one && el('div', 'pg-under', language.caption),
    one ? el('div', 'pg-under', `All languages: usually ${model.price}, ${model.offers}`) : el('div', 'pg-under', tip, el('span', '', model.offers)),
    model.foil && el('div', 'pg-finish', finish('nonfoil', 'Non-foil'), finish('foil', 'Foil'))));
}

// german: the model of the lowest German copy (panel-german-offer.mjs).
// language: the model of the switch for one language (panel-language-offer.mjs).
// missing: the history line of the Watchlist when days could not be loaded, or null.
// whyOpen: all details of the sudden move are shown. picture: the node with the card picture, or null.
export function buildPriceView(model, options) {
  const { act, language } = options, facts = model.facts;
  return [hero(model, facts, options), ...(options.beside || []),
    language && languageNodes(language, act),
    language?.language && el('p', 'pg-note', 'From here on, usual and past prices are for all languages together. Cardmarket does not publish them per language.'),
    model.note && el('p', 'pg-note', model.note),
    tileRow(facts.tiles, act),
    priceSection(model, facts, options), paySection(facts, options), swapSection(model.swap, act), whySection(facts, act), nextSection(facts), printingSection(model, options)];
}
