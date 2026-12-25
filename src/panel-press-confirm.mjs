// Before KAIKATA changes the real cart it says what will happen, every time, and nothing starts without
// "yes" (owner's decision, 25 Dec 2026). Pure text + dialog. The focus starts on "Not now"; Escape means it.
import { button, count, el } from './panel-view.mjs?v=20261225m8';
import { pressMinutes } from './cart-press.mjs?v=20261225m8';

// cards: [{ name, quantity, seller }] of the run. total: the plan's total as the Plan screen shows it.
export function pressQuestion({ kind, cards, total = '', estimate = false }) {
  const copies = cards.reduce((sum, card) => sum + card.quantity, 0), sellers = new Set(cards.map(card => card.seller)).size;
  const many = `${count(cards.length, 'card')}${copies > cards.length ? ` (${copies} copies)` : ''}`, minutes = pressMinutes(cards.length);
  const names = cards.slice(0, 4).map(card => card.name).join(', ') + (cards.length > 4 ? ` and ${cards.length - 4} more` : '');
  const adding = kind === 'add';
  return {
    title: 'This changes your real cart',
    lead: adding ? `KAIKATA adds ${many} from ${count(sellers, 'seller')} to your Cardmarket cart.` : `KAIKATA removes ${many} from your Cardmarket cart: ${names}.`,
    points: [
      adding && total && `Your whole plan costs ${estimate ? 'about ' : ''}${total} with shipping.`,
      !adding && 'Every card your plan buys has to be in the cart, or nothing is removed.',
      `One card at a time with pauses, about ${minutes} min. Keep this panel open and leave the Cardmarket tab alone.`,
      `It stops ${adding ? 'if a card is sold or dearer, or if' : 'if'} a page looks different. You can stop it any time.`,
      'It never checks out and never pays.'
    ].filter(Boolean),
    risk: adding ? 'Only go on if you want to buy these cards. Cardmarket may suspend accounts that fill carts without buying, and tools like KAIKATA are used at your own risk.' : '',
    yes: `${adding ? 'Add' : 'Remove'} ${count(cards.length, 'card')}`
  };
}

// Takes the place of the footer's buttons. Resolves to true only for the press on its own button.
let pending = null;
export function confirmPress(question, footer) {
  if (pending) { pending.focus(); return Promise.resolve(false); }
  const trigger = document.activeElement;
  return new Promise(resolve => {
    const finish = approved => {
      document.removeEventListener('keydown', onKey, true);
      pending = null;
      dialog.remove(); footer.classList.remove('asking');
      if (trigger?.isConnected) trigger.focus();
      resolve(approved);
    };
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); } };
    const title = el('strong', '', question.title), text = el('div', 'press-text', el('p', '', question.lead), el('ul', '', ...question.points.map(point => el('li', '', point))), question.risk && el('p', 'press-risk', question.risk));
    title.id = 'pressTitle'; text.id = 'pressText';
    const no = button('btn btn-outline', 'Not now', () => finish(false), 'press-no'), yes = button('btn btn-primary', question.yes, () => finish(true), 'press-yes');
    const dialog = el('div', 'press-ask', title, text, el('div', 'press-buttons', no, yes));
    dialog.setAttribute('role', 'alertdialog'); dialog.setAttribute('aria-labelledby', title.id); dialog.setAttribute('aria-describedby', text.id);
    footer.classList.add('asking');
    footer.append(dialog);
    document.addEventListener('keydown', onKey, true);
    pending = no;
    no.focus();
  });
}
