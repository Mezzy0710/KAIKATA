// Shared DOM helpers of the panel views. Text goes in through textContent only.
import { flag, svgIcon } from './panel-icons.mjs?v=20261225z2';

export function el(tag, className = '', ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter(child => child !== null && child !== undefined && child !== false && child !== ''));
  return node;
}

export function panelMoney(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
    ? `€${Number(value).toFixed(2)}` : 'Unknown';
}

export const count = (number, word, plural = `${word}s`) => `${number} ${number === 1 ? word : plural}`;

// "EX" → "Excellent or better", the way people say it.
const CONDITIONS = { MT: 'Mint', M: 'Mint', NM: 'Near Mint or better', EX: 'Excellent or better', GD: 'Good or better', LP: 'Light Played or better', PL: 'Played or better', PO: 'Any condition' };
export const conditionText = code => CONDITIONS[String(code || '').toUpperCase()] || (code ? `${code} or better` : 'Any condition');

export function icon(name) {
  const node = el('span', 'icon', name ? svgIcon(name) : '');
  node.setAttribute('aria-hidden', 'true');
  return node;
}

export const badge = (tone, glyph, text) => el('span', `badge b-${tone}`, icon(glyph), text);

export function alertBox(tone, strong, text) {
  const node = el('div', `alert alert-${tone}`,
    icon(tone === 'success' ? 'check' : tone === 'info' ? 'info' : 'alert'),
    el('span', '', strong ? el('strong', '', strong) : '', strong && text ? ' ' : '', text || ''));
  node.setAttribute('role', tone === 'danger' ? 'alert' : 'status');
  return node;
}

export function button(className, text, onClick, key = '') {
  const node = el('button', className, text);
  node.type = 'button';
  if (key) node.dataset.key = key;
  node.addEventListener('click', onClick);
  return node;
}

// A page is only ever opened by the user's own click.
export function pageLink(className, text, href) {
  const node = el('a', className, text);
  node.href = href; node.target = '_blank'; node.rel = 'noopener noreferrer';
  return node;
}

export function select(options, value, onChange, { key = '', label = '' } = {}) {
  const node = el('select', 'p-input');
  for (const [optionValue, text] of options) {
    const option = el('option', '', text);
    option.value = optionValue;
    node.append(option);
  }
  node.value = value;
  if (key) node.dataset.key = key;
  if (label) node.setAttribute('aria-label', label);
  node.addEventListener('change', () => onChange(node.value));
  return node;
}

function details(className, key, open, summary, body) {
  const node = el('details', className, summary, el('div', 'body', ...body));
  node.dataset.key = key;
  node.open = open;
  return node;
}

export const disclosure = (key, open, summary, body) => details('disc', key, open, el('summary', '', ...summary, el('span', 'more', icon('down'))), body);

const srText = text => el('span', 'sr-only', text);

// One line with label, count and chevron; closed at first.
export const fold = (key, { glyph = '', label, note = '', open = false }, body) => details('p-fold', key, open,
  el('summary', '', glyph && icon(glyph), el('span', 'p-fold-label', label), note && el('span', 'p-fold-note', note), el('span', 'more', icon('down'))), body);

// The one key number of a screen, with the number of shipments on its right.
// label and sideLabel: a text or a list of nodes.
export function keyNumber({ value, label = '', side = '', sideLabel = '', sideIcon = 'package' }) {
  const parts = content => (Array.isArray(content) ? content : [content]);
  return el('div', 'p-key', el('div', 'p-key-value', value),
    side !== '' && el('div', 'p-key-side', svgIcon(sideIcon), String(side)),
    el('div', 'p-key-label', ...parts(label)), side !== '' && el('div', 'p-key-label p-key-end', ...parts(sideLabel)));
}

// What changes at a seller. The sign or the icon carries the meaning, the color only repeats it.
const MARKS = {
  new: amount => ['delta-add', [`+${amount}`], `${amount} new`],
  out: amount => ['delta-rem', [`−${amount}`], `${amount} out`],
  partial: () => ['mark-warn', [svgIcon('alert')], 'Partly read'],
  unread: () => ['mark-warn', [svgIcon('alert')], 'Could not be read'],
  saved: amount => ['delta-add', [svgIcon('package', 'small'), `−${amount}`], count(amount, 'shipment fewer', 'shipments fewer')]
};
export function rowMark(kind, amount = 1) {
  const [className, shown, words] = MARKS[kind](amount);
  const visible = el('span', 'mark-shown', ...shown), node = el('span', `mark ${className}`, visible, srText(words));
  visible.setAttribute('aria-hidden', 'true');
  node.title = words;
  return node;
}

// A seller, in the same columns on every screen: flag, name, marks, shipping, total, chevron.
// Without `body` the row does not open. `quiet` grays an amount that is not a total; `estimated` marks
// a shipping price that Cardmarket did not show for exactly this shipment.
export function sellerRow({ key, name, country, sign = flag(country), marks = [], shipping = '', estimated = false, total = '', quiet = false, open = false, body = null }) {
  const title = el('span', 's-name', name);
  title.title = name;
  const ship = el('span', 's-ship', shipping && srText(estimated ? 'estimated shipping ' : 'shipping '), estimated ? el('span', 's-guess', shipping) : shipping);
  if (estimated) ship.title = 'Estimated shipping';
  const cells = [sign, title, el('span', 's-marks', ...marks), ship,
    el('span', `s-total${quiet ? ' quiet' : ''}`, total)];
  return body ? details('s-row', key, open, el('summary', 's-line', ...cells, el('span', 'more', icon('down'))), body)
    : el('div', 's-row', el('div', 's-line', ...cells));
}

// Result of the last action, for 6 seconds. undo: what the Undo button does (none: no button).
let toastTimer;
export function showToast(text, undo = null) {
  let node = document.querySelector('#panelToast');
  if (!node) {
    node = el('div', 'toast');
    node.id = 'panelToast'; node.setAttribute('role', 'status');
    document.body.append(node);
  }
  const hide = () => { clearTimeout(toastTimer); node.hidden = true; };
  node.replaceChildren(el('span', '', text), ...(undo ? [button('toast-undo', 'Undo', () => { hide(); undo(); })] : []));
  node.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(hide, 6000);
}

const signatures = new WeakMap();
// Rebuilds only when the model changed; open sections and keyboard focus survive.
export function mountView(root, model, build) {
  const signature = JSON.stringify(model);
  if (signatures.get(root) === signature) return false;
  const open = new Map([...root.querySelectorAll('details[data-key]')].map(node => [node.dataset.key, node.open]));
  const focused = root.contains(document.activeElement) ? document.activeElement.dataset.key : '';
  root.replaceChildren(...build(model).filter(Boolean));
  signatures.set(root, signature);
  for (const node of root.querySelectorAll('details[data-key]')) {
    if (open.has(node.dataset.key)) node.open = open.get(node.dataset.key);
  }
  if (focused) [...root.querySelectorAll('[data-key]')].find(node => node.dataset.key === focused && node.tagName !== 'DETAILS')?.focus();
  return true;
}

// Links keep the user's game and are always English, the only language KAIKATA reads: ".../en/Magic/<path>".
export function cardmarketUrl(path, ...known) {
  for (const value of known) {
    try {
      const url = new URL(value);
      const game = url.pathname.match(/^\/[a-z]{2}\/([A-Za-z]+)(?=\/)/)?.[1];
      if (url.protocol === 'https:' && /(^|\.)cardmarket\.com$/i.test(url.hostname) && game) return `https://www.cardmarket.com/en/${game}/${path}`;
    } catch { /* not a URL */ }
  }
  return `https://www.cardmarket.com/en/Magic/${path}`;
}
