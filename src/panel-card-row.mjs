// One card, the same way on every screen: camera, name, condition, set, price and what can be done with it.
// The camera shows exactly the version of the row (panel-card-picture.mjs). DOM only.
import { cameraButton } from './panel-card-picture.mjs?v=20261230a1';
import { conditionPill } from './panel-icons.mjs?v=20261230a1';
import { el } from './panel-view.mjs?v=20261230a1';

// picture: { productId, set }. condition: a code, undefined without a pill. off: crossed out. below: lines under the row.
export function cardRow({ key, name, picture = {}, condition, meta = picture.set || '', price = '', end = '', off = false, tone = '' }, ...below) {
  const title = el('span', 'c-name', name), small = el('span', 'c-set', meta);
  title.title = name; small.title = meta;
  return el('div', `c-row${off ? ' off' : ''}${tone ? ` ${tone}` : ''}`, cameraButton({ ...picture, name, key }), title,
    el('span', 'c-meta', condition !== undefined && conditionPill(condition), small), el('span', 'c-price', price), end && el('span', 'c-end', end),
    ...below.filter(Boolean).map(node => el('div', 'c-below', node)));
}
