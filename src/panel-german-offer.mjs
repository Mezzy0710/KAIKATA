// "Find the lowest copy from Germany" in the Price Guide: words and DOM. Germany is where the seller is, not the
// language of the card. What the page proves: german-offer.mjs. The press: panel-offer-check.mjs.
import { GERMANY, germanTarget } from './german-offer.mjs?v=20270101c1';
import { countryPage } from './watch-check.mjs?v=20270101c1';
import { DOUBTS, oneOf, readAt, runModel } from './panel-offer-check.mjs?v=20270101c1';
import { button, el, linkedAlert, pageLink, panelMoney, readingStatus } from './panel-view.mjs?v=20270101a1';

// lowest: germanOffer(). run: of createOfferCheck(). Only the run of this very card shows here.
export function germanModel(entry, lowest, run) {
  const key = germanTarget(entry)?.key;
  if (!key) return null;
  const base = runModel(key, run, 'Reading the offers from Germany');
  if (base.running) return base;
  const { language = '' } = entry.filters, copy = `${language && `${language} `}copy from Germany`;
  if (!lowest) return { ...base, button: `Find the lowest ${copy}`, text: 'Reads one page of offers on Cardmarket.', rows: [], url: '' };
  const { offer, better, proven, why, shown } = lowest;
  const row = (one, label) => ({ label, price: panelMoney(one.price), about: [one.condition, one.language, one.seller && `from ${one.seller}`].filter(Boolean).join(', '), total: panelMoney(one.total) });
  const none = proven ? `No German seller offers this card${language && ` in ${language}`} right now.` : why === 'more' ? `None of the ${shown} cheapest offers read is ${oneOf(copy)}.` : `No ${copy} was found.`;
  return {
    ...base, button: 'Read again', url: countryPage(entry, GERMANY), none: offer ? '' : none,
    rows: [offer && row(offer, `Lowest ${copy}${proven ? '' : ' seen'}`), better && row(better, proven ? 'In Near Mint or better' : 'In Near Mint or better, as seen')].filter(Boolean),
    text: [why && DOUBTS[why], offer && 'Delivered is an estimate for this one copy in its own parcel. Signed and altered copies are left out.', readAt(lowest.at)].filter(Boolean).join(' ')
  };
}

export function germanNodes(model, act) {
  const node = el('div', 'pg-german');
  if (model.running) { node.append(...readingStatus(model.status, 'Offers from Germany read', () => act('offer-stop'), 'german-stop')); return node; }
  const press = button('btn btn-outline btn-sm', model.button, () => act('german'), 'german');
  press.disabled = model.busy;
  node.append(...[model.alert && linkedAlert(model.alert), model.none && el('p', 'pg-lead', model.none),
    ...model.rows.map(row => el('div', 'pg-offer', el('span', '', row.label), el('b', '', row.price), el('small', '', row.about), el('small', '', `${row.total} delivered`))),
    el('p', 'pg-small', model.text), el('div', 'pg-acts', press, model.url && pageLink('w-link', 'Open on Cardmarket ↗', model.url, 'offers from Germany'))].filter(Boolean));
  return node;
}
