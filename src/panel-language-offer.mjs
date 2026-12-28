// What a copy costs in one language: words and DOM. The Price Guide's "Card language" (All, English, German) and the
// part "The copies you accept" of a Watchlist row. What the page proves: language-offer.mjs. Nothing here may make a
// figure of the price list, which is for all languages, look like one of a single language.
import { targetFor } from './watch-check.mjs?v=20270101c1';
import { DOUBTS, oneOf, readAt, runModel } from './panel-offer-check.mjs?v=20270101c1';
import { button, el, linkedAlert, pageLink, panelMoney, readingStatus } from './panel-view.mjs?v=20270101a1';

export const GUIDE_LANGUAGES = ['English', 'German']; // the ones the Price Guide can show alone

// what: 'English copy' or 'copy you accept'. limitCents: the price of a watch.
export function copyModel(entry, found, run, { what, reading, intro, limitCents = 0 }) {
  const target = targetFor(entry, null);
  if (!target) return null;
  const base = runModel(target.key, run, reading);
  if (base.running) return base;
  if (!found) return { ...base, button: `Find the lowest ${what}`, text: intro, rows: [], none: '', url: '' };
  const { offer, better, sent, range, proven, why, shown, at } = found;
  const row = (one, label) => ({
    label, price: panelMoney(one.price), about: [one.condition, one.language, one.country].filter(Boolean).join(', '),
    total: one.total === null ? 'shipping unknown' : `${panelMoney(one.total)} delivered${one.importTax ? ' + import tax' : ''}`
  });
  const same = sent && better === sent;
  return {
    ...base, button: 'Read again', url: target.url,
    none: offer ? '' : proven ? `Nobody offers ${oneOf(what)} right now.` : why === 'more' ? `None of the ${shown} cheapest offers read is ${oneOf(what)}.` : `No ${what} was found.`,
    rows: [offer && row(offer, `Lowest ${what}${proven ? '' : ' seen'}`),
      better && row(better, `In Near Mint or better${proven ? '' : ', as seen'}${same ? ', also the cheapest delivered' : ''}`),
      sent && !same && row(sent, `Cheapest delivered, of the ${shown} read`)].filter(Boolean),
    good: Boolean(offer && limitCents && Math.round(offer.price * 100) <= limitCents) && 'That is at or below your price, before shipping.',
    text: [why && DOUBTS[why], range && `The ${range.count} cheapest ${range.low === range.high ? 'all cost' : `cost ${panelMoney(range.low)} to`} ${panelMoney(range.high)}.`,
      offer && 'Delivered means one copy sent alone to Germany, an estimate. Signed and altered copies are left out.', readAt(at)].filter(Boolean).join(' ')
  };
}

const copyWords = language => ({ what: `${language} copy`, reading: `Reading the ${language} offers`, intro: 'Reads one page of offers on Cardmarket.' });

/**
 * The switch of the Price Guide. language: '' for all. low: the lowest offer of the price list, all languages.
 * entryOf(language): the card on screen as a watch. offers: { English: languageOffer(), … }.
 * big and caption take the place of the usual price while one language is chosen.
 */
export function languageModel({ language, low, entryOf, offers, run }) {
  const value = found => (!found ? 'not read' : found.offer ? `${found.proven ? 'from' : 'seen'} ${panelMoney(found.offer.price)}` : 'none found');
  const choices = [{ id: '', label: 'All', value: low === null ? 'no offer' : `from ${panelMoney(low)}` }, ...GUIDE_LANGUAGES.map(id => ({ id, label: id, value: value(offers[id]) }))];
  const hint = `${GUIDE_LANGUAGES.every(id => offers[id]) ? '' : 'A press on English or German reads one page of offers on Cardmarket. '}“All” is from the daily price list. Lowest offers in any condition.`;
  if (!language) return { language, choices, hint, copy: null };
  const found = offers[language], copy = copyModel(entryOf(language), found, run, copyWords(language));
  if (!copy) return null;
  return {
    language, choices, hint, copy,
    big: copy.running ? 'Reading…' : found?.offer ? panelMoney(found.offer.price) : found ? 'None found' : 'Not read yet',
    caption: found?.offer && !copy.running ? copy.rows[0].label : `Lowest ${language} copy`
  };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
// press(), stop(): the two actions. key: tells several of them on one screen apart.
export function copyNodes(model, { press, stop, key, said }) {
  if (model.running) return readingStatus(model.status, said, stop, `${key}-stop`);
  const read = button('btn btn-outline btn-sm', model.button, press, key);
  read.disabled = model.busy;
  return [model.alert && linkedAlert(model.alert), model.none && el('p', 'pg-lead', model.none),
    ...model.rows.map(row => el('div', 'pg-offer', el('span', '', row.label), el('b', '', row.price), el('small', '', row.about), el('small', '', row.total))),
    model.good && el('p', 'pg-lead', model.good), el('p', 'pg-small', model.text),
    el('div', 'pg-acts', read, model.url && pageLink('w-link', 'Open on Cardmarket ↗', model.url, 'these offers'))].filter(Boolean);
}

export function languageNodes(model, act) {
  const group = el('div', 'pg-finish pg-three', ...model.choices.map(({ id, label, value }) => {
    const node = button('', '', () => act('language', id), `language-${id || 'all'}`);
    node.append(label, ' ', el('b', '', value));
    node.setAttribute('aria-pressed', String(model.language === id));
    return node;
  }));
  group.setAttribute('role', 'group'); group.setAttribute('aria-label', 'Card language');
  return el('div', 'pg-language', el('b', '', 'Card language'), group, el('p', 'pg-small', model.hint),
    model.copy && el('div', 'pg-german', ...copyNodes(model.copy, { press: () => act('language-read'), stop: () => act('offer-stop'), key: 'language-read', said: `${model.language} offers read` })));
}
