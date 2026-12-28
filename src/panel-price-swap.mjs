// "Is there a cheaper card like it?" in the Price Guide: words and DOM. Which cards: cheaper-cards.mjs.
import { button, el, icon, panelMoney } from './panel-view.mjs?v=20270101a1';
import { cameraButton } from './panel-card-picture.mjs?v=20270101a1';
import { cheaperCards, CHECKED_FROM_EUR } from './cheaper-cards.mjs';
import { CHECKED_ON } from './cheaper-cards-list.mjs';

const whole = value => value.toLocaleString('en-US');
const CHECKED = new Date(CHECKED_ON).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const WORDS = {
  cards: ['', `Compared card by card on ${CHECKED}. Prices are today’s, for the cheapest printing.`],
  none: ['Nothing cheaper comes close.', `Compared card by card on ${CHECKED}. A newer card may do it.`],
  dear: ['Not at half the price today.', 'The closest cards now cost more than half of this one'],
  unchecked: ['Not checked yet.', `Compared so far: cards from €${CHECKED_FROM_EUR} that were among the 3,000 most played in Commander on ${CHECKED}.`]
};

/** ranks: { [metacardId]: Commander rank, 0 without one }, or null. rank: that of the card itself. Null: no section. */
export function swapModel(guide, card, { ranks = null, rank = 0 } = {}) {
  const found = cheaperCards(guide, card);
  if (!found) return null;
  const [lead, note] = WORDS[found.state];
  const named = found.state === 'dear' ? `${found.cards.length ? `: ${found.cards.map(one => `${one.name} (${panelMoney(one.price)})`).join(' and ')}` : ''}.` : '';
  const cards = found.state === 'cards' ? found.cards : [];
  const known = cards.some(one => ranks?.[one.metacardId]);
  return {
    lead: lead || `${cards.length === 1 ? 'This card does' : 'These cards do'} the same job for at most half the price, and this is what ${cards.length === 1 ? 'it does' : 'they do'} worse:`,
    strong: Boolean(lead), note: `${note}${named}${known && rank ? ` In Commander, ${card.name} is No. ${whole(rank)}; number 1 is played most.` : ''}`,
    cards: cards.map(one => ({
      metacardId: one.metacardId, productId: one.productId, name: one.name, worse: one.worse, price: panelMoney(one.price),
      rank: ranks?.[one.metacardId] ? `No. ${whole(ranks[one.metacardId])} in Commander` : ''
    }))
  };
}

/** What stands in the section. open(card): shows the price of that card. */
export function swapNodes(model, open) {
  const rows = model.cards.map(card => {
    const node = button('pg-swap', '', () => open(card), `swap-${card.metacardId}`);
    node.append(el('b', '', card.name), el('b', '', card.price), icon('right'), el('span', 'pg-worse', card.worse), card.rank && el('small', '', card.rank));
    // Beside the row, not in it: one press target each.
    return el('div', 'pg-swaps', cameraButton({ productId: card.productId, name: card.name, key: `swap-${card.metacardId}` }), node);
  });
  return [el('div', 'pg-body', el('p', 'pg-lead', model.strong ? el('b', '', model.lead) : model.lead)), ...rows,
    el('p', 'pg-small pg-foot', model.note)];
}
