// The wants list part of the Cart screen (panel-step-cart.mjs). The model reads the applied wants capture and the app's own
// quantities; every action goes back to an existing control (see panel-flow.mjs).
import { ABSENT, canLookFor, chosenCondition, withChosenCondition } from './offer-demand-adapter.mjs?v=20261227c1';
import { cartOffer, missingCards } from './missing-cards.mjs?v=20261227c1';
import { captureAge } from './page-captures.mjs?v=20261227c1';
import { cameraButton } from './panel-card-picture.mjs?v=20261227c1';
import { makeVariantKey } from './offer-groups.mjs?v=20261227c1';
import { alertBox, badge, button, cardmarketUrl, conditionText, count, disclosure, el, fold, icon, pageLink, panelMoney, select } from './panel-view.mjs?v=20261227c1';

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
const QUESTIONS = [[/quantity/, 'How many copies?'], [/^foil /, 'Foil or not?'], [/^signed /, 'Signed or not?'], [/^altered /, 'Altered or not?'],
  [/language/, 'Which language?'], [/condition/, 'Which condition?'], [/printing|expansion/, 'Which printing?']];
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

// The printing whose picture a row shows: the one the want names, else the cheapest copy in the cart.
function pictureOf(group, want) {
  if (want?.productPath === 'product' && want.idProduct) return { productId: String(want.idProduct), set: want.expansion || '' };
  const cheapest = (group?.offers || []).filter(offer => offer.productId).sort((a, b) => a.unitPrice - b.unitPrice)[0];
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
    errors, editable, busy, openId, targetId,
    name: applied?.capture.data.name || entry?.name || (targetId ? `List ${targetId}` : ''),
    href: cardmarketUrl(targetId ? `Wants/${targetId}` : 'Wants', activePage.url, cartUrl)
  };
  const go = { label: 'Make a plan', action: 'accept-lists', disabled: false, note: '' };
  // Without a wants list a Wizard result fixes its own copy counts (see optimize-run.mjs).
  const canEdit = editable && !(parsed?.source === 'wizard-capture' && !demandGroups);
  const quantity = (group, want) => ({ picture: pictureOf(group, want), qtyKey: group.cardName, qty: desired[group.cardName] ?? 1, editQty: canEdit, inCart: Number(group.requiredQuantity) || 0, variants: variantsOf(group, preferences) });

  if (choosing || (!applied && !accepted)) {
    const age = captureAge(entry?.capture, now);
    return {
      ...base, mode: 'unread', fromCart: cartIds.length > 0, onPage: Boolean(openId), otherList: Boolean(openId && cartIds.length && !cartIds.includes(openId)),
      keep: choosing ? applied?.capture.data.name || '' : '',
      question: !choosing && ['several', 'old'].includes(recognized?.kind) ? {
        text: recognized.kind === 'old' ? 'This list matches your Wizard result, but it was read more than 24 hours ago. Open it once so KAIKATA reads it again.'
          : `${recognized.ids.length} of your lists match your Wizard result. Which one did you use?`,
        options: lists.filter(list => recognized.ids.includes(list.id)).map(list => {
          const age = captureAge(list.capture, now);
          return { id: list.id, name: list.name, age: age.text, usable: !age.stale, href: cardmarketUrl(`Wants/${list.id}`, activePage.url, cartUrl) };
        })
      } : null,
      choices: lists.length > 1 && !openId && (choosing || (!cartIds.length && recognized?.kind !== 'several')) ? lists.map(list => [list.id, list.name]) : [],
      stored: entry?.capture && !age.stale && !openId && (choosing || recognized?.kind !== 'several') ? { label: `Use ${entry.name}`, age: age.text } : null,
      primary: { label: busy ? 'Reading…' : 'Read wants list', action: 'read-list', disabled: busy || !openId || Boolean(captures?.loadError) || !captures, note: openId ? '' : 'Open the wants list first' }
    };
  }
  if (!applied) {
    return { ...base, mode: 'cart-only', wizard: parsed?.source === 'wizard-capture',
      rows: offerGroups.map(group => ({ key: group.cardName, name: group.displayCardName || group.cardName, ...quantity(group) })), primary: go };
  }

  const data = applied.capture.data, age = captureAge(applied.capture, now), rule = usualRule(data.wants);
  const place = wizard ? 'your Wizard result' : 'this cart';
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
      ...(review ? { question: ask ? 'Lowest condition?' : choosable ? questionText(reasons).replace('Which condition?', 'Lowest condition?') : questionText(reasons), answer: group && !reasons.some(reason => /quantity/.test(reason)) ? 'Any is fine' : 'Leave it out' } : {}),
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
    ...base, mode: 'read', extra: editable ? cartOffer(missingCards({ view: captures, demandGroups }), wizard) : null, notes: data.warnings || [], rows, kept, review, rule: ruleText(rule), absent, absentTitle: `${count(absent.length, 'card')} on your list ${absent.length === 1 ? 'is' : 'are'} not in ${place}`,
    found: recognized?.kind === 'one' && recognized.ids[0] === data.id ? `Using ${data.name}, it matches your Wizard result.` : '', canChange: wizard && editable, age: age.text, stale: age.stale, newer: Boolean(newer),
    meta: `${count(all.length, 'want')} · ${data.wants.reduce((sum, want) => sum + (Number(want.quantity) || 0), 0)} copies · ${age.text.replace(/^Read/, 'read')}`,
    short: rows.filter(row => !row.review && row.why).length,
    primary: review ? { ...go, disabled: true, note: `Answer the ${review === 1 ? 'question' : 'questions'} first` } : go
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

function detailLine(details) {
  if (!details?.length) return '';
  const line = el('span', 'meta p-block'), full = details.map(part => part.text).join(' · ');
  details.forEach((part, index) => line.append(index ? ' · ' : '', part.unknown ? el('span', 'chip unknown', `? ${part.text}`) : part.text));
  line.title = full;
  return line;
}

const camera = (row, at = 'list') => cameraButton({ ...row.picture, name: row.name, key: `${at}-${row.key}` });

function rowNode(row, model, run) {
  const info = el('span', 'p-min', el('span', 'title', row.name),
    detailLine(row.details),
    row.inCart > 0 && Number(row.qty) !== row.inCart && el('span', 'meta p-block', `${row.inCart} in cart`),
    row.why && el('span', 'meta p-why', row.why));
  const ready = el('span', 'p-ready', icon('check'), el('span', 'sr-only', 'Ready'));
  const end = row.review && model.editable
    ? button('btn btn-sm btn-outline', 'Accept', () => run('accept', { key: row.key }), `accept-${row.key}`)
    : row.review || row.why ? '' : ready;
  if (end?.dataset?.key) { end.dataset.acceptWant = row.key; end.setAttribute('aria-label', `Accept ${row.name}`); }
  const node = el('div', `item has-cam${row.review ? ' warn' : ''}`, camera(row), quantityNode(row, run), info, el('span', 'end', end));
  if (row.chosen && model.editable) info.append(button('link-btn p-start', 'Change condition', () => run('condition', { key: row.key, code: null }), `condition-change-${row.key}`));
  if (row.variants.length) {
    const body = row.variants.map((variant, index) => el('label', 'p-variant', el('span', '', variant.text),
      model.editable
        ? select(PREFERENCES, variant.value, value => run('preference', { cardName: row.qtyKey, variantKey: variant.key, value }), { key: `pref-${row.key}-${index}` })
        : el('span', 'chip', PREFERENCES.find(([value]) => value === variant.value)?.[1] || 'Any')));
    const details = el('details', 'p-variants', el('summary', '', `${row.variants.length} versions`), ...body);
    details.dataset.key = `versions-${row.key}`;
    node.append(details);
  }
  return node;
}

function leaveOut(row, run) {
  const node = button('btn btn-sm btn-outline', 'Leave it out', () => run('accept', { key: row.key }), `accept-${row.key}`);
  node.setAttribute('aria-label', `Leave it out: ${row.name}`);
  return node;
}

// The rows KAIKATA cannot read for certain, each with its question.
export function listQuestions(model, run) {
  const asked = model.mode === 'read' ? model.rows.filter(row => row.review) : [];
  if (!asked.length) return [];
  const rows = asked.map(row => {
    const info = el('span', 'p-min', el('span', 'title', row.name), el('span', 'meta p-block p-ask', row.question));
    info.title = row.why;
    let end = '';
    if (model.editable) {
      end = button('btn btn-sm btn-outline', row.answer, () => run('accept', { key: row.key }), `accept-${row.key}`);
      end.dataset.acceptWant = row.key;
      end.setAttribute('aria-label', `${row.answer}: ${row.name}`);
    }
    const item = el('div', 'item has-cam', camera(row, 'ask'), el('span', 'qty', `${row.qty}×`), info, el('span', 'end', end));
    // All seven need the whole width of the row to stay on one line at 360 px.
    if (model.editable && row.conditions.length) item.append(el('div', 'p-choose', ...row.conditions.map(code => {
      const choice = button('btn btn-sm btn-outline', code, () => run('condition', { key: row.key, code }), `condition-${row.key}-${code}`);
      choice.setAttribute('aria-label', `${code} for ${row.name}: ${conditionText(code)}`);
      return choice;
    })));
    return item;
  });
  return [el('h2', 'p-group', asked.length === 1 ? 'One question about your cards' : `${asked.length} questions about your cards`, el('span', '', 'could not be read')), el('div', 'list p-questions', ...rows)];
}

const openLink = (className, text, model, about = '') => pageLink(className, text, model.href, about);

// An unknown or ambiguous list, an old one, or none: the choice stands where the questions stand.
export function listChoices(model, run) {
  const why = 'so KAIKATA can read the printing, language and condition you asked for.';
  const copy = el('p', 'p-text');
  if (model.fromCart) copy.append("Found in your cart's seller links: ", el('strong', '', model.name), `. Open it once ${why}`);
  else copy.append(model.name && !model.choices.length ? el('strong', '', `${model.name}. `) : '', `Open the wants list you are buying from once ${why}`);
  return [el('div', 'card p-pad p-stack',
    el('div', 'p-between', el('h2', 'p-title', 'Your wants list'), badge('muted', 'clock', 'Not read yet')), copy,
    model.question && el('p', 'p-text', model.question.text),
    ...(model.question?.options || []).map(option => el('div', 'p-between', el('span', 'p-min', el('strong', '', option.name), el('span', 'p-hint', option.age)),
      option.usable ? button('btn btn-sm btn-outline', `Use ${option.name}`, () => run('use-stored', { id: option.id }), `lists-use-${option.id}`) : pageLink('btn btn-sm btn-outline', 'Open ↗', option.href, option.name))),
    model.choices.length > 0 && select(model.choices, model.targetId, id => run('select-list', { id }), { key: 'lists-choice', label: 'Wants list' }),
    model.otherList ? alertBox('warning', 'Another wants list is open.', 'Reading it uses that list for this cart.')
      : model.onPage ? alertBox('success', '', 'Wants list is open in your Cardmarket tab.') : openLink('btn btn-outline', 'Open wants list on Cardmarket ↗', model),
    model.stored && el('div', 'p-stack p-tight', button('btn btn-outline', model.stored.label, () => run('use-stored', { id: model.targetId }), 'lists-stored'), el('span', 'p-hint', model.stored.age)),
    model.keep && button('link-btn p-start', `Keep ${model.keep}`, () => run('keep-list'), 'lists-keep'),
    !model.keep && button('link-btn p-start', 'Continue without a wants list', () => run('skip-list'), 'lists-skip'))];
}

// What must be seen without opening the list: read problems and figures that are not certain.
export function listAlerts(model, run) {
  const errors = model.errors.flatMap(error => [alertBox(error.tone || 'danger', error.strong || '', error.text),
    error.retry && model.editable && button('btn btn-sm btn-outline p-start', 'Try again', () => run('retry'), 'lists-retry')]);
  if (model.mode !== 'read') return errors;
  return [...errors,
    model.stale && el('div', 'p-stack p-tight', alertBox('warning', 'Your wants list is old.', `${model.age}. Open it once so KAIKATA reads it again.`),
      !model.openId && openLink('btn btn-sm btn-outline p-start', 'Open ↗', model, 'your wants list')),
    model.newer && model.editable && button('btn btn-outline', 'Use the newer read of this list', () => run('use-stored', { id: model.targetId }), 'lists-newer'),
    ...model.notes.map(text => alertBox('warning', 'Read with a gap.', text)),
    extraLine(model.extra, run),
    model.short > 0 && alertBox('warning', `${count(model.short, 'want is', 'wants are')} not covered by your cart.`, 'Open the list below.')];
}

// Cards of the list that are not in the cart: add them, or take them out again. On Cart and on Plan.
export const extraLine = (extra, run) => extra && el('div', 'p-own', icon('list'), el('span', 'p-min', extra.text), extra.action && button('link-btn', extra.label, () => run(extra.action), extra.action));

// The fold with every card, its quantity and its printings.
export function listFold(model, run) {
  if (model.mode === 'unread') return null;
  const reread = model.editable && (model.openId
    ? Object.assign(button('link-btn p-start', model.busy ? 'Reading…' : model.mode === 'read' && model.openId === model.targetId ? 'Refresh' : 'Read the open wants list', () => run('read-list'), 'lists-reread'), { disabled: model.busy })
    : openLink('link-btn p-start', model.mode === 'read' ? 'Open this list on Cardmarket ↗' : 'Open wants list on Cardmarket ↗', model));
  const rows = list => el('div', 'p-rows', ...list.map(row => rowNode(row, model, run)));
  if (model.mode === 'cart-only') {
    return fold('cart-list', { glyph: 'list', label: 'Cards to buy', note: count(model.rows.length, 'card') }, [
      el('p', 'p-note-row', `No wants list used. ${model.wizard ? 'The plan buys the copies in your Wizard result, in any version.' : 'The plan buys the copies below, in any version from your cart.'}`),
      rows(model.rows), el('p', 'p-note-row', reread)]);
  }
  const ready = model.rows.filter(row => !row.review && !row.why).length;
  return fold('cart-list', { glyph: 'list', label: model.name, note: `${ready} of ${count(model.rows.length, 'card')} ready` }, [
    el('div', 'p-note-row p-stack p-tight', el('div', 'p-between', el('span', 'p-hint', model.meta), model.stale ? badge('warning', 'clock', 'Old') : badge('success', 'check', 'Fresh')),
      model.found && el('p', 'p-hint', model.found),
      model.rule && el('p', 'p-hint', 'Your usual rule: ', el('strong', '', model.rule), '. Other rules are shown on the card.'),
      model.canChange && button('btn btn-sm btn-outline p-start', 'Change list', () => run('change-list'), 'lists-change')),
    rows(model.rows.filter(row => !row.review)),
    model.absent.length > 0 && disclosure('lists-absent', model.absent.some(row => row.waiting), [el('span', 'p-min', model.absentTitle), ''], [
      el('p', 'p-note-row', model.absent.some(row => row.waiting) ? 'The plan needs them. Check a seller for one, or leave it out.' : 'They are not part of the plan.'),
      ...model.absent.map(row => el('div', 'item has-cam', camera(row), quantityNode(row, run), el('span', 'p-min', el('span', 'title', row.name), detailLine(row.details), row.why && el('span', 'meta p-block', row.why)),
        row.waiting && model.editable ? el('span', 'end', leaveOut(row, run)) : ''))]),
    model.kept.length > 0 && disclosure('lists-kept', true, [el('span', '', 'Not on this list, kept'), el('span', 'p-hint', String(model.kept.length))],
      [el('p', 'p-hint', 'These cards are in your cart, so the plan keeps them. Set 0 to leave one out.'), ...model.kept.map(row => rowNode(row, model, run))]),
    reread && el('p', 'p-note-row', reread)]);
}
