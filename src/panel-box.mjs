// The boxes of the simplified screens (docs/ux/three-step-panel/spec.md, section 2): a box with a colored sign,
// a line that opens, the amber box for what needs the user, and the memory of what was opened. DOM only.
import { button, el, icon, pageLink } from './panel-view.mjs?v=20261230a1';

// Which lines the user opened, also across restarts (kaikataPanelStateV1.openLines).
// Problems are not remembered: they open by themselves.
const opened = new Map();
let changed = () => {};
export const isOpened = (key, usual = false) => opened.get(key) ?? usual;
export const openedLines = () => [...opened].filter(([, open]) => open).map(([key]) => key);
export function setOpened(key, open) {
  if (opened.get(key) === open) return;
  opened.set(key, open);
  changed();
}
export function restoreOpened(keys, onChange = changed) {
  changed = onChange;
  for (const key of Array.isArray(keys) ? keys.slice(0, 50) : []) if (typeof key === 'string') opened.set(key, true);
}

// color: blue, teal, violet, rose or slate. The sign only helps to find the box again; the words say what it is.
export const sign = (glyph, color) => el('span', `x-sign ${color}`, icon(glyph));
export const box = (...children) => el('section', 'x-box', ...children);

const words = (title, sub) => el('span', 'x-words', el('b', '', title), sub && el('span', 'x-small', sub));
// The head of a box that is always open.
export function boxHead({ glyph, color, title, sub = '' }, end = '') {
  const node = el('div', 'x-line', sign(glyph, color), words(title, sub), end);
  node.querySelector('b').setAttribute('role', 'heading');
  node.querySelector('b').setAttribute('aria-level', '2');
  return node;
}

// One line with title, a few words on what is behind it, a value, and the body it opens. The user's choice is kept.
export function boxFold(key, { glyph = '', color = 'slate', title, sub = '', value = '', open = false, flush = false }, body) {
  const node = el('details', 'x-fold', el('summary', 'x-line', glyph && sign(glyph, color), words(title, sub), value !== '' && el('span', 'x-value', String(value)), el('span', 'more', icon('down'))),
    el('div', flush ? 'x-rows' : 'x-body', ...body));
  node.dataset.key = key;
  // Only what the user changes is kept: a line that opens by itself also fires "toggle".
  let shown = isOpened(key, open);
  node.open = shown;
  node.addEventListener('toggle', () => { if (node.isConnected !== false && node.open !== shown) { shown = node.open; setOpened(key, shown); } });
  return node;
}

// One thing inside a box: icon, title, value, and small words or nodes below. tone: "good", "warn" or "".
export function boxRow({ glyph, tone = '', title, value = '', text = '' }, ...below) {
  const mark = icon(glyph);
  if (glyph === 'loader') mark.className += ' spin';
  if (tone) mark.className += ` ${tone}`;
  return el('div', 'x-row', mark, el('b', '', title), value === '' ? '' : value instanceof Object ? value : el('span', 'x-value', value), text && el('span', 'x-small', text), ...below.map(node => node && el('div', 'x-sub', node)));
}

const actionNodes = (actions, key, run) => actions.length > 0 && el('div', 'x-acts', ...actions.map(one => (one.href ? pageLink('btn btn-sm btn-outline', one.label, one.href)
  : Object.assign(button('btn btn-sm btn-outline', one.label, () => run(one.action, one.detail), `need-${key}-${one.key || one.action}`), { disabled: one.disabled === true, title: one.title || '' }))));

// What the user has to look at: one amber box, one line per problem, every title visible, the first one open.
// items: [{ key, title, text, rows: nodes, list: [{ title, text, actions }], actions: [{ label, action, detail, href, disabled, title }] }].
export function needBox(items, run) {
  if (!items.length) return null;
  const node = el('section', 'x-box x-need', ...items.map(({ key, title, text = '', rows = [], list = [], actions = [] }, index) => {
    const line = el('details', 'x-fold', el('summary', 'x-line', icon('alert'), el('b', 'x-words', title), el('span', 'more', icon('down'))),
      el('div', 'x-body', text && el('p', '', text), ...rows, ...list.map(one => el('div', 'x-item', el('b', '', one.title), el('span', 'x-small', one.text), actionNodes(one.actions, key, run))), actionNodes(actions, key, run)));
    line.dataset.key = `need-${key}`;
    line.dataset.say = [title, text].filter(Boolean).join('. ');
    line.open = index === 0;
    return line;
  }));
  node.setAttribute('aria-label', 'Needs you');
  return node;
}
