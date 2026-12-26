// The wants list part of the Cart screen (panel-step-cart.mjs). The model reads the applied wants capture and the app's own
// quantities; every action goes back to an existing control (see panel-flow.mjs).
import { ABSENT, canLookFor, chosenCondition, withChosenCondition } from './offer-demand-adapter.mjs?v=20261230a1';
import { cartOffer, missingCards } from './missing-cards.mjs?v=20261230a1';
import { captureAge } from './page-captures.mjs?v=20261230a1';
import { box, boxHead, boxFold } from './panel-box.mjs?v=20261230a1';
import { cardRow } from './panel-card-row.mjs?v=20261230a1';
import { conditionCode, conditionPill } from './panel-icons.mjs?v=20261230a1';
import { makeVariantKey } from './offer-groups.mjs?v=20261230a1';
import { alertBox, button, cardmarketUrl, conditionText, count, el, icon, pageLink, panelMoney, select } from './panel-view.mjs?v=20261230a1';

// Offered where a list row shows no minimum condition. "Any is fine" stays beside them.
const CONDITION_CHOICES = ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];
const PREFERENCES = [['any', 'Any'], ['prefer', 'Prefer'], ['require', 'Require'], ['exclude', 'Exclude']];
const REASONS = {
  'no required card with this name exists in the cart or Wizard result': 'This card is not in your cart.',
  'required printing is absent from the cart or Wizard result': 'The printing you want is not in your cart.',
  'want quantity is missing or invalid': 'The quantity could not be read.',
  'selected printing ID is unknown': 'The printing you want could not be read.',
  'printing rule is unknown': 'The printing you want could not be read.',
  'printing is unknown': 'The printing of a copy in your cart is unknown.',
  'expansion is unknown': 'The set of a copy in your cart is unknown.',
  'offer language is unknown': 'The language of a copy in your cart is unknown.',
  'offer condition is unknown': 'The condition of a copy in your cart is unknown.',
  'condition cannot be compared': 'KAIKATA cannot compare the condition.'
};
// What KAIKATA could not read, asked in plain words.
const QUESTIONS = [[/quantity/, 'how many copies?'], [/^foil /, 'foil or not?'], [/^signed /, 'signed or not?'], [/^altered /, 'altered or not?'],
  [/language/, 'which language?'], [/condition/, 'which condition is still fine?'], [/printing|expansion/, 'which printing?']];
const questionText = reasons => [...new Set(reasons.map(reason => QUESTIONS.find(([pattern]) => pattern.test(reason))?.[1] || reasonText(reason)))].join(' ');
const reasonText = reason => REASONS[reason] || `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`;

export const wantsListIdOf = url => {
  try { return new URL(url).pathname.match(/\/Wants\/(\d+)/i)?.[1] || ''; } catch { return ''; }
};

const languageText = want => want.languageAny === true ? 'Any language' : (want.languages || []).join(' or ');
// The value most rows share, '' without one.
function usual(values) {
  const counts = new Map();
  for (const value of values) if (value) counts.set(value, (counts.get(value) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}
export function usualRule(wants) {
  return {
    condition: usual(wants.map(want => want.minCondition && conditionText(want.minCondition))), language: usual(wants.map(languageText)),
    anyPrinting: wants.filter(want => want.productPath === 'any').length * 2 > wants.length
  };
}
const ruleText = rule => [rule.condition, rule.language, rule.anyPrinting && 'any printing'].filter(Boolean).map((text, index) => index && text.startsWith('Any ') ? text.toLowerCase() : text).join(', ');

// Only what differs from the usual rule, and everything that is unknown.
function detailsFor(want, reasons, rule) {
  const flagged = pattern => reasons.some(reason => pattern.test(reason));
  const parts = [], say = (text, unknown, same) => { if (unknown || !same) parts.push({ text, unknown }); };
  const condition = want.minCondition ? conditionText(want.minCondition) : 'Condition unknown', language = languageText(want) || 'Language unknown';
  say(condition, !want.minCondition || flagged(/condition/), condition === rule.condition);
  say(language, language === 'Language unknown' || flagged(/language/), language === rule.language);
  say(want.productPath === 'any' ? 'Any printing' : want.productPath === 'product' ? want.expansion || 'One printing' : 'Printing unknown',
    !['any', 'product'].includes(want.productPath) || flagged(/printing|expansion/), want.productPath === 'any' && rule.anyPrinting);
  for (const [field, label] of [['foil', 'Foil'], ['signed', 'Signed'], ['altered', 'Altered']]) {
    const unknown = !['yes', 'no', 'any'].includes(want[field]) || flagged(new RegExp(`^${field} `));
    if (unknown || want[field] === 'yes') parts.push({ text: unknown ? `${label} unknown` : label, unknown });
  }
  return parts;
}

const cheapestOf = (group, usable = () => true) => (group?.offers || []).filter(usable).sort((a, b) => a.unitPrice - b.unitPrice)[0];
// The printing whose picture a row shows: the one the want names, else the cheapest copy in the cart.
function pictureOf(group, want) {
  const cheapest = cheapestOf(group, offer => offer.productId);
  if (want?.productPath === 'product' && want.idProduct) return { productId: String(want.idProduct), set: want.expansion || cheapest?.setName || '' };
  return cheapest ? { productId: String(cheapest.productId), set: cheapest.setName || '' } : { productId: String(want?.idProduct || ''), set: '' };
}

function variantsOf(group, preferences) {
  const variants = new Map();
  for (const offer of group?.offers || []) {
    const key = makeVariantKey(offer);
    if (!variants.has(key)) variants.set(key, { key, price: Number(offer.unitPrice), text: [offer.setName, offer.language, offer.condition, offer.foil ? 'Foil' : ''].filter(Boolean).join(' · ') || 'Unknown printing' });
    variants.get(key).price = Math.min(variants.get(key).price, Number(offer.unitPrice));
  }
  if (variants.size < 2) return [];
  return [...variants.values()].map(variant => ({ ...variant, text: `${variant.text} · ${panelMoney(variant.price)}`, value: preferences?.[group.cardName]?.[variant.key] || 'any' }));
}

// KAIKATA reads open wants lists by itself, also in tabs the user is not looking at. A failure there says
// nothing about what is on screen, so only the tab in front gets the error and its reason.
function otherTabErrors(errors, { openId, lists, source }) {
  return errors.map(({ url, text }) => {
    const id = wantsListIdOf(url);
    if (!url || (id && id === openId)) return { text, retry: false };
    const name = lists.find(list => list.id === id)?.name;
    return { tone: 'info', retry: false, strong: source ? `Your ${source} is fine.` : '',
      text: `${name ? `The wants list "${name}"` : 'A wants list'} in another Cardmarket tab could not be read. Reload that tab, or close it if you don't need it.` };
  });
}

// captures: the view of panel-captures.mjs; its `applied` is the wants list in use for this cart.
export function listsStepModel({ parsed, offerGroups = [], demandGroups = null, desired = {}, preferences = {}, captures = null,
  accepted = false, editable = true, activePage = {}, cartUrl = '', now = Date.now() } = {}) {
  const lists = captures?.lists || [], applied = captures?.applied || null, busy = captures?.busy === true;
  const openId = wantsListIdOf(activePage.url);
  const cartIds = parsed?.wantsListIds || [];
  const recognized = captures?.recognized || null, wizard = parsed?.source === 'wizard-capture', choosing = captures?.choosing === true && editable;
  const targetId = (choosing && (openId || captures.selectedId)) || applied?.capture.data.id || cartIds[0] || (recognized?.kind === 'old' && !openId ? recognized.ids[0] : '') || openId || captures?.selectedId || '';
  const entry = lists.find(list => list.id === targetId);
  const errors = [captures?.saveError && { text: captures.saveError, retry: true }, captures?.error && { text: captures.error, retry: false },
    ...otherTabErrors(captures?.readErrors || [], { openId, lists, source: parsed && (wizard ? 'Wizard result' : 'cart') })].filter(Boolean);
  const base = {
    errors, editable, busy, openId, targetId, wizard, place: wizard ? 'your Wizard result' : 'your cart',
    name: applied?.capture.data.name || entry?.name || (targetId ? `List ${targetId}` : ''),
    href: cardmarketUrl(targetId ? `Wants/${targetId}` : 'Wants', activePage.url, cartUrl)
  };
  const go = { label: 'Make a plan', action: 'accept-lists', disabled: false, note: 'Next: find a cheaper way to buy these cards. Buys nothing.' };
  // Without a wants list a Wizard result fixes its own copy counts (see optimize-run.mjs).
  const canEdit = editable && !(parsed?.source === 'wizard-capture' && !demandGroups);
  const copyOf = group => { const copy = cheapestOf(group); return copy ? { price: panelMoney(copy.unitPrice), condition: conditionCode(copy) || '' } : {}; };
  const quantity = (group, want) => ({ picture: pictureOf(group, want), ...copyOf(group), qtyKey: group.cardName, qty: desired[group.cardName] ?? 1, editQty: canEdit, inCart: Number(group.requiredQuantity) || 0, variants: variantsOf(group, preferences) });

  if (choosing || (!applied && !accepted)) {
    const age = captureAge(entry?.capture, now);
    return {
      ...base, mode: 'unread', fromCart: cartIds.length > 0, onPage: Boolean(openId), otherList: Boolean(openId && cartIds.length && !cartIds.includes(openId)),
      keep: choosing ? applied?.capture.data.name || '' : '',
      question: !choosing && ['several', 'old'].includes(recognized?.kind) ? {
        text: recognized.kind === 'old' ? 'This list fits your Wizard result, but it was read more than 24 hours ago. Open it once, then KAIKATA reads it again.'
          : `${recognized.ids.length} of your lists fit your Wizard result. Which one did you use?`,
        options: lists.filter(list => recognized.ids.includes(list.id)).map(list => {
          const age = captureAge(list.capture, now);
          return { id: list.id, name: list.name, age: age.text, usable: !age.stale, href: cardmarketUrl(`Wants/${list.id}`, activePage.url, cartUrl) };
        })
      } : null,
      choices: lists.length > 1 && !openId && (choosing || (!cartIds.length && recognized?.kind !== 'several')) ? lists.map(list => [list.id, list.name]) : [],
      stored: entry?.capture && !age.stale && !openId && (choosing || recognized?.kind !== 'several') ? { label: `Use ${entry.name}`, age: age.text } : null,
      primary: {
        label: busy ? 'Reading…' : 'Read this wants list', action: 'read-list', disabled: busy || !openId || Boolean(captures?.loadError) || !captures, note: openId ? 'Only reads the page. Buys nothing.' : 'First open your wants list',
        skip: choosing && applied ? { label: `Keep ${applied.capture.data.name}`, action: 'keep-list', disabled: false } : { label: 'Go on without a list', action: 'skip-list', disabled: false }
      }
    };
  }
  if (!applied) {
    return { ...base, mode: 'cart-only', wizard: parsed?.source === 'wizard-capture',
      rows: offerGroups.map(group => ({ key: group.cardName, name: group.displayCardName || group.cardName, ...quantity(group) })), primary: go };
  }

  const data = applied.capture.data, age = captureAge(applied.capture, now), rule = usualRule(data.wants);
  const place = base.place;
  const all = data.wants.map((want, index) => {
    // A card the Wizard result lacks is a demand without offers: the plan waits for it (see the adapter).
    const demand = (demandGroups || []).find(item => item.wantRow === want.row);
    const waiting = Boolean(demand?.missingFromResult), group = waiting ? null : demand;
    const ambiguity = applied.entries.find(item => item.row === want.row);
    const allowed = captures.overrides?.[ambiguity?.key] || [];
    const reasons = (ambiguity?.reasons || []).filter(reason => !allowed.includes(reason));
    // Neither the card nor its wanted printing is there: nothing to review, listed apart.
    // A card the plan looks for needs its minimum condition, or no offer fits.
    const ask = waiting && !want.minCondition && !chosenCondition(captures.overrides?.[ambiguity?.key]);
    const absent = !group && !ask && (ambiguity?.reasons || []).some(reason => ABSENT.includes(reason));
    const review = ask || (!absent && reasons.length > 0);
    const why = ask ? 'Without it no offer can be used.' : review ? `${reasons.map(reasonText).join(' ')}${group ? '' : ' Accept to plan without it.'}`
      : !group ? 'Not in your cart, left out of the plan.'
        : !group.offers.length ? 'No copy in your cart fits this want, so the plan stays short of it.' : '';
    const key = ambiguity?.key || group?.wantId || String(want.idWant || `row-${want.row ?? index}`);
    const own = captures.overrides?.[key], chosen = want.minCondition ? '' : chosenCondition(own);
    const choosable = ask || review && Boolean(group) && reasons.includes('minimum condition is unknown') && !reasons.some(reason => /quantity/.test(reason));
    return {
      key, name: want.cardName || 'Unknown card', details: detailsFor(withChosenCondition(want, own), reasons, rule), absent, review, chosen,
      conditions: choosable ? CONDITION_CHOICES : [],
      // Without a matching copy, or without a quantity, the row is left out rather than widened.
      ...(review ? { question: ask ? 'which condition is still fine?' : questionText(reasons), answer: group && !reasons.some(reason => /quantity/.test(reason)) ? 'Any is fine' : 'Leave it out' } : {}),
      why: absent ? waiting ? demand.replacesPrinting && !demand.newCard ? 'Replaces the printing that is there now.' : 'The plan stays incomplete until a seller has it.'
        : !canLookFor(want) ? 'What you want here could not be read, so it cannot be added.' : ambiguity.reasons.includes(ABSENT[1]) ? 'Only another printing is there.' : wizard && ambiguity.reasons.includes(ABSENT[0]) ? 'Left out of the plan.' : '' : why,
      waiting,
      ...(group ? quantity(group, want) : { picture: pictureOf(null, want), qtyKey: waiting ? demand.cardName : '', qty: waiting ? desired[demand.cardName] ?? want.quantity : want.quantity ?? '?', editQty: waiting && canEdit, inCart: 0, variants: [] })
    };
  });
  const kept = (demandGroups || []).filter(group => group.notOnList).map(group => ({ key: `kept-${group.cardName}`, name: group.displayCardName || group.cardName, ...quantity(group) }));
  const rows = all.filter(row => !row.absent), absent = all.filter(row => row.absent);
  const review = rows.filter(row => row.review).length;
  const newer = entry?.capture && Date.parse(entry.capture.capturedAt) > Date.parse(applied.capture.capturedAt);
  return {
    ...base, mode: 'read', extra: editable ? cartOffer(missingCards({ view: captures, demandGroups }), wizard) : null, notes: data.warnings || [], rows, kept, review, rule: ruleText(rule), absent, absentTitle: absent.length === 1 ? `${absent[0].name} is not in ${place}` : `${absent.length} cards of your list are not in ${place}`,
    found: recognized?.kind === 'one' && recognized.ids[0] === data.id ? 'KAIKATA recognized it, because it fits your Wizard result.' : '', canChange: wizard && editable, age: age.text, stale: age.stale, newer: Boolean(newer),
    meta: `${count(all.length, 'card')}, ${data.wants.reduce((sum, want) => sum + (Number(want.quantity) || 0), 0)} copies, ${age.text.replace(/^Read/, 'read')}`,
    short: rows.filter(row => !row.review && row.why).length,
    primary: review ? { ...go, disabled: true, note: `Answer the ${review === 1 ? 'question' : `${review} questions`} above first` } : go
  };
}

function quantityNode(row, run) {
  if (!row.editQty) {
    const node = el('span', 'qty', `${row.qty}×`);
    node.setAttribute('aria-label', `${row.qty} copies`);
    return node;
  }
  const input = el('input', 'p-input p-qty');
  input.type = 'number'; input.min = '0'; input.step = '1'; input.value = String(row.qty);
  input.dataset.key = `qty-${row.key}`;
  input.dataset.panelQty = row.qtyKey;
  input.setAttribute('aria-label', `Copies of ${row.name}`);
  input.addEventListener('change', () => run('quantity', { cardName: row.qtyKey, value: input.value }));
  return input;
}

// "You accept: …" with what differs from the usual rule of the list. Unknown details are asked above.
function acceptLine(row) {
  const parts = (row.details || []).filter(part => !part.unknown).map(part => (part.text === row.picture?.set ? 'only this printing' : part.text));
  return parts.length > 0 && el('span', 'x-small', `You accept: ${parts.join(', ')}`);
}

function versionsNode(row, model, run) {
  if (!row.variants.length) return null;
  const body = row.variants.map((variant, index) => el('label', 'p-variant', el('span', '', variant.text),
    model.editable
      ? select(PREFERENCES, variant.value, value => run('preference', { cardName: row.qtyKey, variantKey: variant.key, value }), { key: `pref-${row.key}-${index}` })
      : el('span', 'chip', PREFERENCES.find(([value]) => value === variant.value)?.[1] || 'Any')));
  const details = el('details', 'p-variants', el('summary', '', `${row.variants.length} versions in your cart`), ...body);
  details.dataset.key = `versions-${row.key}`;
  return details;
}

function rowNode(row, model, run) {
  return cardRow({ key: `list-${row.key}`, name: row.name, picture: row.picture, condition: row.condition, price: row.price || '', end: quantityNode(row, run), off: Number(row.qty) === 0 },
    acceptLine(row),
    row.inCart > 0 && Number(row.qty) !== row.inCart && el('span', 'x-small', `${row.inCart} in ${model.place}`),
    row.why && !row.review && el('span', 'x-small warn', row.why),
    row.chosen && model.editable && button('link-btn p-start', 'Change condition', () => run('condition', { key: row.key, code: null }), `condition-change-${row.key}`),
    versionsNode(row, model, run));
}

// ── what needs the user: items of the amber box (needBox) ─────────────────────────────────
const openLink = (className, text, model, about = '') => pageLink(className, text, model.href, about);

function answers(row, run) {
  const accept = button('btn btn-sm btn-outline', row.answer, () => run('accept', { key: row.key }), `accept-${row.key}`);
  accept.dataset.acceptWant = row.key;
  accept.setAttribute('aria-label', `${row.answer}: ${row.name}`);
  return el('div', row.conditions.length ? 'x-chips' : 'x-acts', ...row.conditions.map(code => {
    const pill = conditionPill(code), choice = button('btn btn-sm btn-outline', '', () => run('condition', { key: row.key, code }), `condition-${row.key}-${code}`);
    choice.append(pill, el('span', '', pill.title));
    choice.setAttribute('aria-label', `${pill.title} for ${row.name}`);
    return choice;
  }), accept);
}

// The rows KAIKATA cannot read for certain, each with its question; then what went wrong with the list.
export function listNeeds(model) {
  const asked = model.mode === 'read' ? model.rows.filter(row => row.review) : [];
  const questions = asked.map(row => ({ key: `ask-${row.key}`, title: `${row.name}: ${row.question}`,
    text: row.conditions.length ? 'Your wants list does not say. Pick the worst condition you would accept.' : `KAIKATA could not read this from your wants list. ${row.why}`, row }));
  const errors = model.errors.filter(error => error.tone !== 'info').map((error, index) => ({ key: `list-error-${index}`, title: error.retry ? 'Your wants list is not saved' : 'Your wants list could not be read', text: error.text,
    actions: error.retry && model.editable ? [{ action: 'retry', label: 'Try again' }] : [] }));
  if (model.mode !== 'read') return errors;
  const short = model.rows.filter(row => !row.review && row.why);
  return [...errors, ...questions,
    model.stale && { key: 'list-old', title: 'Your wants list is old', text: `${model.age}. Open it once, then KAIKATA reads it again.`, actions: model.openId ? [] : [{ href: model.href, label: 'Open ↗' }] },
    model.newer && model.editable && { key: 'list-newer', title: 'Your wants list was read again', text: 'The new version is not used yet.', actions: [{ action: 'use-stored', detail: { id: model.targetId }, label: 'Use the newer read of this list' }] },
    ...model.notes.map((text, index) => ({ key: `list-gap-${index}`, title: 'Your wants list was read with a gap', text })),
    short.length > 0 && { key: 'list-short', title: `${count(short.length, 'card')} without a copy you accept`, text: `${short.map(row => row.name).join(', ')}: no copy in ${model.place} fits your wants list. The plan looks for one at other sellers.` }
  ].filter(Boolean);
}
// The answers of a question are built here, because they are more than plain buttons.
export const withAnswers = (needs, model, run) => needs.map(need => (need.row ? { ...need, rows: [cardRow({ key: `ask-${need.row.key}`, name: need.row.name, picture: need.row.picture }), model.editable && answers(need.row, run)].filter(Boolean) } : need));
// A list in another tab that could not be read says nothing about this cart: a calm note.
export const listNotes = model => model.errors.filter(error => error.tone === 'info').map(error => alertBox('info', error.strong || '', error.text));

// ── the wants list is not read yet ────────────────────────────────────────────────────────
export function listChoices(model, run) {
  const from = model.fromCart ? ` Your cart was filled from “${model.name}”.` : model.wizard ? ' Open the list you used for the Wizard.' : ' Open the list you are buying from.';
  const open = model.otherList ? alertBox('warning', 'Another wants list is open.', 'Reading it uses that list for this cart.')
    : model.onPage ? el('p', 'x-good x-open', icon('check'), 'A wants list is open') : el('div', 'x-acts', openLink('btn btn-sm btn-outline', model.targetId ? 'Open this wants list ↗' : 'Open my wants lists ↗', model));
  return box(boxHead({ glyph: 'list', color: 'blue', title: 'One more thing: your wants list', sub: 'So KAIKATA only suggests copies you accept' }), el('div', 'x-body',
    el('p', 'x-lead', `The list says how many copies you want, and which condition and language are fine for you.${from}`),
    model.question && el('p', 'x-lead', model.question.text),
    ...(model.question?.options || []).map(option => el('div', 'p-between x-choice', el('span', 'p-min', el('b', '', option.name), el('span', 'x-small', option.age)),
      option.usable ? button('btn btn-sm btn-outline', `Use ${option.name}`, () => run('use-stored', { id: option.id }), `lists-use-${option.id}`) : pageLink('btn btn-sm btn-outline', 'Open ↗', option.href, option.name))),
    model.choices.length > 0 && select(model.choices, model.targetId, id => run('select-list', { id }), { key: 'lists-choice', label: 'Wants list' }),
    open,
    model.stored && el('div', 'p-between x-choice', el('span', 'p-min', el('b', '', model.stored.label.replace(/^Use /, '')), el('span', 'x-small', model.stored.age)), button('btn btn-sm btn-outline', model.stored.label, () => run('use-stored', { id: model.targetId }), 'lists-stored'))));
}

// ── the cards ─────────────────────────────────────────────────────────────────────────────
const MOST = 15, FIRST = 12; // a long list shows its first cards, the others behind one line

export function listBox(model, run) {
  if (model.mode === 'unread') return null;
  const rows = [...model.rows, ...(model.kept || [])], on = rows.filter(row => Number(row.qty) !== 0), copies = on.reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
  const nodes = model.rows.map(row => rowNode(row, model, run)), long = nodes.length > MOST;
  const say = [model.editable && rows.some(row => row.editQty) && 'Check that these are the cards you want. Set one to 0 to leave it out.',
    model.mode === 'cart-only' ? `No wants list used: the plan buys the copies in ${model.place}, in any version.` : model.rule && `From your wants list: ${model.rule}. Other rules stand at the card.`].filter(Boolean).join(' ');
  const head = el('div', 'x-hd', el('h2', '', `${count(on.length, 'card')} to buy`), el('span', 'x-small', count(copies, 'copy', 'copies')));
  return el('section', 'x-box x-cards', el('div', 'x-top', head, say && el('p', 'x-say', say)), ...(long ? nodes.slice(0, FIRST) : nodes),
    long && boxFold(MORE_CARDS, { title: `${nodes.length - FIRST} more cards`, flush: true }, nodes.slice(FIRST)),
    model.kept?.length > 0 && el('p', 'x-say x-part', `In ${model.place}, but not on this list. The plan keeps them.`), ...(model.kept || []).map(row => rowNode(row, model, run)));
}
export const MORE_CARDS = 'cart-more';

function leaveOut(row, run) {
  const node = button('btn btn-sm btn-outline', 'Leave it out', () => run('accept', { key: row.key }), `accept-${row.key}`);
  node.setAttribute('aria-label', `Leave it out: ${row.name}`);
  return node;
}

// Cards of the list that the cart or Wizard result does not hold. No problem: the user decides whether the plan looks for them.
export function absentBox(model, run) {
  if (model.mode !== 'read' || !model.absent.length) return null;
  const { absent, extra } = model, waiting = absent.filter(row => row.waiting), one = absent.length === 1;
  const text = extra ? extra.text : waiting.length ? `The plan looks for ${one ? 'it' : 'them'} at other sellers. If none has ${one ? 'it' : 'one'}, you can leave it out.` : `The plan leaves ${one ? 'it' : 'them'} out.`;
  const rows = absent.map(row => cardRow({ key: `absent-${row.key}`, name: row.name, picture: row.picture, end: row.waiting ? quantityNode(row, run) : '' }, acceptLine(row), row.why && el('span', 'x-small', row.why), row.waiting && model.editable && leaveOut(row, run)));
  const press = extra?.action && button('btn btn-sm btn-outline', extra.label, () => run(extra.action), extra.action);
  return box(el('div', 'x-line', el('span', 'x-words', el('b', '', model.absentTitle), el('span', 'x-small', text)), press),
    boxFold('lists-absent', { title: one ? 'Show the card' : `Show the ${absent.length} cards`, open: waiting.length > 0, flush: true }, rows));
}

// The wants list in "Everything is read": which one, how old, and how to use another.
export function listSource(model, run) {
  const reread = model.editable && (model.mode === 'read' && model.canChange ? button('link-btn', 'Use another', () => run('change-list'), 'lists-change')
    : model.openId ? Object.assign(button('link-btn', model.busy ? 'Reading…' : model.mode === 'read' && model.openId === model.targetId ? 'Read again' : 'Read the open list', () => run('read-list'), 'lists-reread'), { disabled: model.busy })
      : openLink('link-btn', 'Open ↗', model, 'your wants list'));
  return { title: model.mode === 'read' ? `Wants list “${model.name}”` : 'No wants list used', value: reread || '', text: [model.mode === 'read' && model.meta, model.found].filter(Boolean).join('. ') };
}

// Cards of the list that are not in the cart, on Plan: add them, or take them out again.
export const extraLine = (extra, run) => extra && el('div', 'p-own', icon('list'), el('span', 'p-min', extra.text), extra.action && button('link-btn', extra.label, () => run(extra.action), extra.action));
