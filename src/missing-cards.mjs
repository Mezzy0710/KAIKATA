// Cards of the applied wants list that the cart or Wizard result does not hold: which of them are in the plan,
// which could be added, how many copies the loaded offers have, and the words for it on Cart and Plan. Pure.
// The demands themselves are made by adaptSelectedWants (offer-demand-adapter.mjs, addMissing).
import { isReadableOffer } from './offer-check.mjs?v=20261230a1';
import { normalizeOfferKey } from './offer-groups.mjs?v=20261230a1';
import { ABSENT, candidateOfferEligible, canLookFor, withChosenCondition } from './offer-demand-adapter.mjs?v=20261230a1';

const isAbsent = reason => ABSENT.includes(reason);
const cards = number => `${number} ${number === 1 ? 'card' : 'cards'}`;

// view: that of panel-captures.mjs. captures: the offers a plan would use, read only for cards that are not in it.
// open: could be added, with the copies among those offers. added: in the plan. adding: the user pressed "Add them".
export function missingCards({ view, demandGroups, captures = [] }) {
  if (!view?.applied) return null;
  const added = (demandGroups || []).filter(group => group.missingFromResult), inPlan = new Set(added.map(group => group.wantId));
  const absent = new Set(view.applied.entries.filter(entry => entry.reasons?.some(isAbsent) && !inPlan.has(entry.key)).map(entry => entry.row));
  const wants = view.applied.capture.data.wants.filter(want => absent.has(want.row) && canLookFor(want));
  const loaded = wants.length ? (typeof captures === 'function' ? captures() : captures).flatMap(capture => capture.offers || []).filter(isReadableOffer) : [];
  const open = wants.map(listed => {
    const key = view.applied.entries.find(entry => entry.row === listed.row).key, want = withChosenCondition(listed, view.overrides?.[key]);
    const fitting = new Map(loaded.filter(offer => normalizeOfferKey(offer.cardName) === normalizeOfferKey(want.cardName) && candidateOfferEligible({ want, offer }))
      .map(offer => [String(offer.idArticle), offer.available]));
    return { key, name: want.cardName, quantity: want.quantity, copies: [...fitting.values()].reduce((sum, copies) => sum + copies, 0) };
  });
  return { open, added, adding: view.adding === true };
}

const undo = { action: 'undo-missing', label: 'Undo' };
const add = (number, verb = 'Add') => ({ action: 'add-missing', label: `${verb} ${number === 1 ? 'it' : 'them'}` });

// The words on the Cart screen, under "… is not in your cart": the offers may not be loaded yet.
export function cartOffer(found, wizard) {
  if (!found) return null;
  const one = found.open.length === 1;
  if (found.open.length) return { text: `${wizard ? `The Wizard found no copy. ` : ''}The plan leaves ${one ? 'it' : 'them'} out unless KAIKATA looks for ${one ? 'it' : 'them'} too.`, ...add(found.open.length, 'Look for') };
  const single = found.added.length === 1;
  return found.adding && found.added.length ? { text: `KAIKATA looks for ${single ? 'it' : 'them'} too. Your total goes up, because ${single ? 'it is one more card' : `they are ${found.added.length} more cards`}.`, ...undo } : null;
}

// The line on the Plan screen. cost: what the added cards cost in this plan, null without a complete plan.
export function planOffer(found, { wizard, cost, money, fixed }) {
  if (!found) return null;
  const { open, added, adding } = found, there = open.filter(card => card.copies > 0).length;
  if (there && !fixed) return { text: `${cards(open.length)} on your list ${open.length === 1 ? 'is' : 'are'} not in your ${wizard ? 'Wizard result' : 'cart'}. The loaded offers have ${open.length === 1 ? 'it' : there === open.length ? 'all of them' : `${there} of them`}.`, ...add(open.length) };
  const own = wizard ? 'the cards of your Wizard result' : "your cart's own cards";
  const paid = Number.isFinite(cost) ? `: ${money(cost)} with shipping. The saving counts only ${own}.` : '.';
  if (!added.length || (!adding && !Number.isFinite(cost))) return null;
  return { text: `${cards(added.length)} from your list added${paid}`, ...(adding && !fixed ? undo : { action: '', label: '' }) };
}

// "Leave out what is missing": the rows without any copy are left out, the others ask only for the copies found.
export function dropFromPlan(insufficientGroups, overrides, desired) {
  const missing = insufficientGroups.filter(group => group.missingFromResult), left = { ...overrides }, quantities = { ...desired };
  for (const group of missing) {
    const copies = desired[group.cardName] - group.missingQuantity;
    if (copies > 0) quantities[group.cardName] = copies;
    else left[group.wantId] = leaveOut(left[group.wantId], group.replacesPrinting);
  }
  return { overrides: left, quantities };
}
const leaveOut = (reasons = [], otherPrinting) => [...reasons.filter(reason => !isAbsent(reason)), ABSENT[otherPrinting ? 1 : 0]];

// "Add them" for rows the user left out before, and its undo. lifted: the reasons that were taken away, by row.
export function liftLeftOut(overrides, keys) {
  const kept = { ...overrides }, lifted = {};
  for (const key of keys) {
    const out = (kept[key] || []).filter(isAbsent);
    if (!out.length) continue;
    lifted[key] = out;
    kept[key] = kept[key].filter(reason => !isAbsent(reason));
    if (!kept[key].length) delete kept[key];
  }
  return { overrides: kept, lifted };
}
export function restoreLeftOut(overrides, lifted = {}) {
  const back = { ...overrides };
  for (const [key, reasons] of Object.entries(lifted)) back[key] = [...new Set([...(back[key] || []), ...reasons])];
  return back;
}
