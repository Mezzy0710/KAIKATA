// What the Watchlist shows: the watched cards in groups by what they mean for the user, and one line for the
// prices behind them. DOM only; the models are in panel-watchlist.mjs and panel-watch-check.mjs.
import { alertBox, button, el, icon, pageLink } from './panel-view.mjs?v=20270101a1';
import { boxFold, boxRow, box, sign } from './panel-box.mjs?v=20270101a1';
import { conditionPill } from './panel-icons.mjs?v=20270101a1';
import { cameraButton } from './panel-card-picture.mjs?v=20270101a1';
import { chartNode, move } from './panel-price-view.mjs?v=20270101e1';
import { copyNodes } from './panel-language-offer.mjs?v=20270101c1';
import { costNodes } from './panel-watch-check.mjs?v=20270101a1';

// Where your price stands on a row's bar, in percent: above it there is room for a dearer card.
export const MARK_AT = 66;

// Price against your own price. The words under the bar say the same, so the bar is decoration.
function gauge(watch) {
  const bar = el('span', `w-gauge ${watch.tone}`.trim()), fill = el('i'), mark = el('u');
  fill.style.width = `${watch.bar}%`;
  mark.style.left = `${MARK_AT}%`;
  bar.append(fill, mark);
  bar.setAttribute('aria-hidden', 'true');
  return bar;
}

const PRICES = 'Both come from Cardmarket’s daily price list. The cheapest copy can be in any country, condition or language, so it may not be one you accept. The usual price is what the card normally sells for.';

function watchNode(watch, act, width) {
  const price = (label, value) => el('span', '', el('span', 'x-small', label), el('strong', '', value));
  const small = (text, action, detail, key, look = 'btn-outline') => button(`btn btn-sm ${look}`, text, () => act(action, detail), key);
  const prices = small('', 'prices', watch.id, `prices-${watch.id}`);
  prices.append(icon('chart'), 'Prices');
  const actions = watch.deleting
    ? [el('span', 'p-grow', 'Stop watching this card?'), small('Keep it', 'ask-delete', '', `keep-${watch.id}`), small('Delete', 'delete', watch.id, `confirm-${watch.id}`, 'btn-destructive')]
    : [prices, small('Edit', 'edit', watch.id, `edit-${watch.id}`), small(watch.state === 'paused' ? 'Resume' : 'Pause', 'toggle', watch.id, `toggle-${watch.id}`), small('Delete', 'ask-delete', watch.id, `delete-${watch.id}`)];
  const why = el('details', 'x-why', el('summary', '', 'What do these prices mean?', icon('info')), el('p', 'x-small', [PRICES, watch.apart, watch.any && watch.cheapestIn && `Both are of the cheapest printing you accept, ${watch.cheapestIn}.`].filter(Boolean).join(' ')));
  why.dataset.key = `why-${watch.id}`;
  const node = el('details', 'w-row', el('summary', '', cameraButton({ productId: watch.productId, name: watch.name, set: watch.set, key: `watch-${watch.id}` }),
    el('span', 'w-name', el('b', '', watch.name), watch.condition && conditionPill(watch.condition)),
    el('span', `w-low ${watch.tone}`.trim(), el('span', 'sr-only', watch.seen ? 'Seen at a seller for ' : 'Cheapest copy '), watch.shown), el('span', 'more', icon('down')),
    el('span', 'w-under', watch.bar === null ? null : gauge(watch), el('span', 'w-meta', el('span', `w-gap ${watch.tone}`.trim(), watch.status), el('span', '', watch.limit)))),
  el('div', 'w-body',
    watch.hit && alertBox('success', '', watch.hit),
    watch.costs && costNodes(watch.costs),
    watch.chart && el('div', '', el('div', 'x-hd', el('h3', 'w-q', 'Usual price, last 90 days'), watch.chart.change && move(watch.chart.change.tone ? watch.chart.change : { ...watch.chart.change, text: 'no change' }, 'w-by')), chartNode(watch.chart, width, `watch-chart-${watch.id}`)),
    watch.chart?.lead && el('p', 'x-small', 'This printing is new in the price history. The line shows the cheapest of the others.'),
    el('div', 'p-grid2', price('Cheapest copy now', watch.low), price('Usual price', watch.trend)),
    el('p', 'x-small', 'All languages and conditions together.'), why,
    el('p', '', `You accept: ${watch.sub}`),
    watch.copies && el('div', 'pg-german w-copies', el('h3', 'w-q', 'The copies you accept'),
      ...copyNodes(watch.copies, { press: () => act('read-copies', watch.id), stop: () => act('stop-copies'), key: `copies-${watch.id}`, said: 'Offers read' })),
    watch.url && !watch.copies?.url && el('p', '', pageLink('w-link', 'See the offers on Cardmarket ↗', watch.url, `for ${watch.name}`)),
    el('div', 'p-row', ...actions)));
  node.dataset.key = `watch-${watch.id}`;
  node.dataset.panelWatch = watch.id;
  node.open = watch.deleting;
  return node;
}

export const groupNode = ({ title, sub, watches }, act, width) => el('section', 'x-box w-group', el('div', 'x-top x-hd', el('h2', '', title), sub && el('span', 'x-small', sub)), ...watches.map(watch => watchNode(watch, act, width)));

const way = (glyph, color, title, text) => el('div', 'x-opt', sign(glyph, color), el('span', 'x-words', el('b', '', title), el('span', 'x-small', text)));
export const emptyNodes = () => [el('div', 'x-hero', el('h2', '', 'Wait for a better price'), el('p', '', 'Pick a card and the price you would like to pay. KAIKATA looks at Cardmarket’s price list every day and shows the card here once a copy costs that little. It never buys anything.')),
  box(el('div', 'x-top x-hd', el('h2', '', 'Two ways to add a card')), way('plus', 'blue', 'Here in the panel', 'Search for the card by its name.'),
    way('eye', 'rose', 'On Cardmarket', 'Open a card or a wants list and press “Watch with KAIKATA”. The card is then filled in for you.'))];

// Where the prices come from and how old they are: closed, because it only matters when something looks wrong.
export function sourceNode({ guide, history }, act, loadHistory) {
  const again = history?.action && button('link-btn', history.action, loadHistory, 'load-history');
  const names = Object.assign(button('link-btn', guide.loading ? 'Loading…' : guide.names ? 'Load the names again' : 'Load them', () => act('load-guide'), 'load-guide'), { disabled: guide.loading, id: 'panelGuideLoad' });
  return boxFold(guide.names ? 'watch-prices' : 'watch-no-prices', { glyph: 'chart', color: 'slate', title: guide.text, sub: guide.names ? 'Updated every day by itself' : 'Load the card names and prices once', open: !guide.names }, [
    history && boxRow({ glyph: history.icon, tone: history.tone, title: 'Price history', text: history.short || history.text }, again),
    boxRow({ glyph: 'search', title: 'Card names and sets', value: guide.namesFrom, text: guide.names ? 'A brand-new card does not show up in the search? Load the names again, about 47 MB.' : 'Needed once for the search and today’s prices, about 47 MB from Cardmarket.' }, names)].filter(Boolean));
}
