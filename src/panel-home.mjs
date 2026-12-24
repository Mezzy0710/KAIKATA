import { createWatchlistStore, WATCHLIST_KEY } from './watchlist.mjs';
import { ALERTS_KEY } from './watchlist-alerts.mjs';
import { PRICE_GUIDE_STORAGE_KEY } from './price-guide.mjs';
import { deriveStep, STEP_IDS, STEP_COPY } from './panel-steps.mjs?v=20261224f';
import { PAGE_TYPES, isCardmarketUrl } from './page-type.mjs?v=20261224f';

export function suggestedTile(page) {
  const type = typeof page === 'string' ? page : page?.type;
  if (['cart', 'wizard', 'wants-list', 'seller-offers'].includes(type)) return 'optimizer';
  if (type === 'product' || (isCardmarketUrl(page?.url) && /\/Products\//i.test(page.url))) return 'watchlist';
  return null;
}

export function dataAge(value, now = Date.now()) {
  const date = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(date) || date > now) return 'age unknown';
  const days = Math.floor((now - date) / 86400000);
  return days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}

// Completion must be explicit, never inferred from confirmation alone.
export function homeTileStatus(state = {}, watchSummary = {}, guideMeta = null) {
  const step = deriveStep(state, state.activePage);
  const saved = state.optimizationResult?.savings;
  const optimizer = state.planDone === true
    ? `Plan done${Number.isFinite(saved) && saved > 0 ? ` · €${saved.toFixed(2)} saved${state.optimizationResult.estimated ? ' (estimate)' : ''}` : ''}`
    : state.parsed?.sellers?.length ? `Step ${STEP_IDS.indexOf(step) + 1} of 6 · ${STEP_COPY[step].title}` : 'No cart yet';
  const hits = Math.max(0, Number(watchSummary.hits) || 0), watches = Math.max(0, Number(watchSummary.watches) || 0);
  return {
    optimizer, resume: state.planDone !== true && Boolean(state.parsed?.sellers?.length),
    watchlist: `${hits} price ${hits === 1 ? 'hit' : 'hits'} · ${watches} ${watches === 1 ? 'watch' : 'watches'}`,
    guide: guideMeta?.savedAt != null ? `Daily prices loaded ${dataAge(guideMeta.savedAt, guideMeta.now)}` : 'Daily prices not loaded'
  };
}

export function renderPanelHome(root, state, watchSummary, guideMeta, onOpen) {
  const doc = root.ownerDocument;
  const el = (tag, cls, text) => { const n = doc.createElement(tag); n.className = cls; if (text) n.textContent = text; return n; };
  const statuses = homeTileStatus(state, watchSummary, guideMeta), suggested = suggestedTile(state.activePage);
  const heading = el('div', '');
  heading.append(el('h1', '', 'What do you want to do?'), el('p', 'tile-desc', `You are on: ${suggested === 'watchlist' ? 'Product page' : PAGE_TYPES[state.activePage?.type] || 'Other page'}`));
  const tiles = el('div', 'tiles');
  for (const [id, name, icon, desc] of [
    ['optimizer', 'Cart Optimizer', 'cart', 'Buy your cards for less'],
    ['watchlist', 'Watchlist', 'eye', 'Get told when prices drop'],
    ['guide', 'Price Guide', 'chart', 'See price trends']
  ]) {
    const tile = el('button', `tile${suggested === id ? ' suggested' : ''}`); tile.type = 'button';
    const symbol = el('span', 'tile-icon');
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '20'); svg.setAttribute('height', '20'); svg.setAttribute('aria-hidden', 'true');
    const path = doc.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', {cart:'M2 3h3l3 13h11l3-10H6 M9 21h1 M18 21h1',eye:'M2 12Q12-2 22 12Q12 26 2 12 M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0',chart:'M3 3v18h18 M6 16l5-6 4 3 6-8'}[icon]);
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '2'); svg.append(path); symbol.append(svg);
    const copy = el('span', ''), title = el('span', 'tile-name', name);
    if (suggested === id) title.append(el('span', 'badge b-brand', '↗ Fits this page'));
    if (id === 'guide') { tile.dataset.tip = 'Planned: price history and trend statistics per card, to judge whether to buy now or wait.'; tile.setAttribute('aria-disabled', 'true'); title.append(el('span', 'badge b-muted', '◷ Coming later')); }
    else tile.addEventListener('click', () => onOpen(id));
    copy.append(title, el('span', 'tile-desc', desc), el('span', 'tile-status', statuses[id]));
    if (id === 'optimizer' && statuses.resume) copy.append(el('span', 'tile-resume', 'Resume →'));
    tile.append(symbol, copy);
    if (tile.getAttribute('aria-disabled') !== 'true') tile.append(el('span', 'chev', '›'));
    tiles.append(tile);
  }
  root.replaceChildren(heading, tiles, el('p', 'tile-desc', 'KAIKATA only advises. It never changes your cart or places an order.'));
}

// Live price hits: a crossing of an active watch seen in the last 24 hours.
export function hitRuleIds(entries, alerts, now = Date.now()) {
  const active = new Set(entries.filter(entry => !entry.paused).map(entry => entry.id));
  return new Set(Object.values(alerts?.crossings || {})
    .filter(item => active.has(item.ruleId) && item.below && item.observedAt <= now && now - item.observedAt < 86400000)
    .map(item => item.ruleId));
}

export const HOME_STORAGE_KEYS = [WATCHLIST_KEY, ALERTS_KEY, PRICE_GUIDE_STORAGE_KEY];
export async function loadHomeData(storage, now = Date.now()) {
  const entries = await createWatchlistStore({ storage }).load();
  const values = await storage.get([ALERTS_KEY, PRICE_GUIDE_STORAGE_KEY]);
  const alerts = values[ALERTS_KEY] || null;
  return {
    watchSummary: { watches: entries.length, hits: hitRuleIds(entries, alerts, now).size },
    guideMeta: values[PRICE_GUIDE_STORAGE_KEY], entries, alerts
  };
}
