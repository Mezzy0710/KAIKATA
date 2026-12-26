// Before KAIKATA changes the real cart it says what will happen, every time, and nothing starts without
// "yes" (owner's decision, 25 Dec 2026). Pure text + dialog. The focus starts on "Not now"; Escape means it.
import { button, count, el } from './panel-view.mjs?v=20261230a1';

// cards: [{ name, quantity, seller }] of the run. total: the plan's total as the Plan screen shows it.
export function pressQuestion({ kind, cards, total = '', estimate = false }) {
  const copies = cards.reduce((sum, card) => sum + card.quantity, 0), adding = kind === 'add', one = cards.length === 1;
  const many = `${count(cards.length, 'card')}${copies > cards.length ? ` (${copies} copies)` : ''}`;
  const names = cards.slice(0, 4).map(card => `${card.name} from ${card.seller}`).join(', ') + (cards.length > 4 ? ` and ${cards.length - 4} more` : '');
  return {
    title: adding ? `Put ${many} in your real cart?` : `Remove ${many} from your real cart?`,
    lead: [adding ? `${total ? `Your whole order costs ${estimate ? 'about ' : ''}${total} with shipping. ` : ''}KAIKATA buys nothing, you pay on Cardmarket yourself.`
      : `${names}. If a card of your plan is missing from the cart, nothing is removed.`, 'Leave the Cardmarket tab alone while it works. You can stop at any time.'].join(' '),
    risk: adding ? `Cardmarket may suspend accounts that fill carts without buying. Tools like KAIKATA are used at your own risk.` : '', only: adding ? `Only go on if you want to buy ${one ? 'this card' : 'these cards'}.` : '',
    yes: `Yes, ${adding ? 'add' : 'remove'} ${count(cards.length, 'card')}`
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
    const title = el('strong', '', question.title), text = el('div', 'press-text', el('p', '', question.lead), question.risk && el('p', 'press-risk', el('b', '', question.only), ' ', question.risk));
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
