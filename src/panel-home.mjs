import { createWatchlistStore, WATCHLIST_KEY } from './watchlist.mjs';
import { ALERTS_KEY } from './watchlist-alerts.mjs';
import { deriveStep, stageNumber, STAGES } from './panel-steps.mjs?v=20261225z2';
import { createdAtMs } from './price-files.mjs';
import { svgIcon } from './panel-icons.mjs?v=20261225z2';
import { isCardmarketUrl } from './page-type.mjs?v=20261225z2';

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

// The age of the stored prices, in the words of the Watchlist. createdAt: Cardmarket's date of them.
export function guideStatus(createdAt, now = Date.now()) {
  return Number.isFinite(createdAtMs(createdAt)) ? `Prices from ${dataAge(createdAtMs(createdAt), now)}` : 'No prices yet';
}

// Completion must be explicit, never inferred from confirmation alone.
export function homeTileStatus(state = {}, watchSummary = {}, now = Date.now()) {
  const saved = state.optimizationResult?.savings;
  const optimizer = state.planDone === true
    ? `Plan done${Number.isFinite(saved) && saved > 0 ? ` · €${saved.toFixed(2)} saved${state.optimizationResult.estimated ? ' (estimate)' : ''}` : ''}`
    : state.parsed?.sellers?.length ? `Step ${stageNumber(deriveStep(state, state.activePage))} of ${STAGES.length}`
      : suggestedTile(state.activePage) === 'optimizer' ? 'Ready for this page' : 'No cart yet';
  const hits = Math.max(0, Number(watchSummary.hits) || 0), watches = Math.max(0, Number(watchSummary.watches) || 0);
  const jumped = Math.max(0, Number(watchSummary.jumped) || 0);
  return {
    optimizer, hits,
    watchlist: watchSummary.failed ? 'Could not be read' : hits ? `${hits} price ${hits === 1 ? 'hit' : 'hits'}` : watches ? `${watches} ${watches === 1 ? 'watch' : 'watches'}, no price hit` : 'No watches yet',
    jumped,
    guide: jumped ? `${jumped} ${jumped === 1 ? 'card' : 'cards'} moved suddenly` : guideStatus(state.pricesCreatedAt, now)
  };
}

const drawnHome = new WeakMap();
export function renderPanelHome(root, state, watchSummary, onOpen) {
  const doc = root.ownerDocument;
  const el = (tag, cls, ...children) => { const n = doc.createElement(tag); n.className = cls; n.append(...children); return n; };
  const statuses = homeTileStatus(state, watchSummary), suggested = suggestedTile(state.activePage);
  // Runs with every drawing of the panel: the tiles, and the keyboard focus on one, stay as long as they say the same.
  const signature = JSON.stringify([statuses, suggested]);
  if (drawnHome.get(root) === signature) return;
  drawnHome.set(root, signature);
  const focused = root.contains?.(doc.activeElement) ? doc.activeElement.dataset.tile : '';
  const tiles = el('div', 'tiles');
  for (const [id, name, icon] of [['optimizer', 'Cart Optimizer', 'cart'], ['watchlist', 'Watchlist', 'eye'], ['guide', 'Price Guide', 'chart']]) {
    const tile = el('button', `tile${suggested === id ? ' suggested' : ''}`); tile.type = 'button'; tile.dataset.tile = id;
    const status = el('span', 'tile-status', statuses[id]);
    if (id === 'watchlist' && statuses.hits) { status.className += ' p-save'; status.replaceChildren(svgIcon('bell', 'small'), statuses.watchlist); }
    if (id === 'guide' && statuses.jumped) { status.className += ' warn'; status.replaceChildren(svgIcon('alert', 'small'), statuses.guide); }
    const copy = el('span', '', el('span', 'tile-name', name), status);
    if (suggested === id && statuses[id] !== 'Ready for this page') copy.append(el('span', 'sr-only', 'Fits this page'));
    tile.append(el('span', 'tile-icon', svgIcon(icon, 'large')), copy);
    tile.append(el('span', 'chev', svgIcon('right')));
    tile.addEventListener('click', () => onOpen(id));
    tiles.append(tile);
  }
  const heading = el('h1', 'sr-only', 'Home');
  heading.dataset.screen = '';
  root.replaceChildren(heading, tiles, el('p', 'home-note', 'Never buys. Never changes your cart.'));
  if (focused) [...tiles.children].find(tile => tile.dataset.tile === focused)?.focus({ preventScroll: true });
}

// The trend is an average of past sales, not a price anyone asks: alone it is no hit here.
const isTrend = key => { try { const [, kind, metric] = JSON.parse(key); return kind === 'guide' && metric === 'trend'; } catch { return false; } };

// Live price hits: a crossing of an active watch seen in the last 24 hours.
export function hitRuleIds(entries, alerts, now = Date.now()) {
  const active = new Set(entries.filter(entry => !entry.paused).map(entry => entry.id));
  return new Set(Object.entries(alerts?.crossings || {}).filter(([key]) => !isTrend(key)).map(([, item]) => item)
    .filter(item => active.has(item.ruleId) && item.below && item.observedAt <= now && now - item.observedAt < 86400000)
    .map(item => item.ruleId));
}

export const HOME_STORAGE_KEYS = [WATCHLIST_KEY, ALERTS_KEY];
export async function loadHomeData(storage, now = Date.now()) {
  const entries = await createWatchlistStore({ storage }).load();
  const alerts = (await storage.get([ALERTS_KEY]))[ALERTS_KEY] || null;
  return {
    watchSummary: { watches: entries.length, hits: hitRuleIds(entries, alerts, now).size },
    entries, alerts
  };
}
