// Shared DOM helpers for the 2.9 panel views. Text goes in through textContent only.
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

const GLYPHS = { check: '✓', clock: '◷', alert: '!', info: 'ⓘ', plus: '+', eye: '◉', pause: 'Ⅱ', bell: '●' };
export function icon(name) {
  const node = el('span', 'icon', GLYPHS[name] || '');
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

// The summary's "Show ⌄ / Hide ⌃" text comes from the .more rule in styles.css.
export function disclosure(key, open, summary, body) {
  const node = el('details', 'disc', el('summary', '', ...summary, el('span', 'more')), el('div', 'body', ...body));
  node.dataset.key = key;
  node.open = open;
  return node;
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

// Links stay in the user's own language and game: ".../en/Magic/<path>".
export function cardmarketUrl(path, ...known) {
  for (const value of known) {
    try {
      const url = new URL(value);
      const prefix = url.pathname.match(/^\/[a-z]{2}\/[A-Za-z]+(?=\/)/)?.[0];
      if (url.protocol === 'https:' && /(^|\.)cardmarket\.com$/i.test(url.hostname) && prefix) return `https://www.cardmarket.com${prefix}/${path}`;
    } catch { /* not a URL */ }
  }
  return `https://www.cardmarket.com/en/Magic/${path}`;
}
