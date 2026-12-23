// Lists step of the side panel. The model reads the applied wants capture and the app's own
// quantities; every action goes back to an existing control (see panel-flow.mjs).
import { captureAge } from './page-captures.mjs?v=20261220a';
import { makeVariantKey } from './offer-groups.mjs?v=20261223c';
import { alertBox, badge, button, cardmarketUrl, count, disclosure, el, icon, mountView, pageLink, panelMoney, select } from './panel-view.mjs?v=20261222a';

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
const reasonText = reason => REASONS[reason] || `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`;

export const wantsListIdOf = url => {
  try { return new URL(url).pathname.match(/\/Wants\/(\d+)/i)?.[1] || ''; } catch { return ''; }
};

function chipsFor(want, reasons) {
  const flagged = pattern => reasons.some(reason => pattern.test(reason));
  const chips = [
    { text: want.minCondition ? `${want.minCondition}+` : 'Condition ?', unknown: !want.minCondition || flagged(/condition/) },
    { text: want.languageAny === true ? 'Any language' : want.languages?.length ? want.languages.join(', ') : 'Language ?',
      unknown: (want.languageAny !== true && !want.languages?.length) || flagged(/language/) },
    { text: want.productPath === 'any' ? 'Any printing' : want.productPath === 'product' ? want.expansion || 'One printing' : 'Printing ?',
      unknown: !['any', 'product'].includes(want.productPath) || flagged(/printing|expansion/) }
  ];
  for (const [field, label] of [['foil', 'Foil'], ['signed', 'Signed'], ['altered', 'Altered']]) {
    const unknown = !['yes', 'no', 'any'].includes(want[field]) || flagged(new RegExp(`^${field} `));
    if (unknown || want[field] === 'yes') chips.push({ text: unknown ? `${label} ?` : label, unknown });
  }
  return chips;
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

// captures: the view of panel-captures.mjs; its `applied` is the wants list in use for this cart.
export function listsStepModel({ parsed, offerGroups = [], demandGroups = null, desired = {}, preferences = {}, captures = null,
  accepted = false, editable = true, activePage = {}, cartUrl = '', now = Date.now() } = {}) {
  const lists = captures?.lists || [], applied = captures?.applied || null, busy = captures?.busy === true;
  const openId = wantsListIdOf(activePage.url);
  const cartIds = parsed?.wantsListIds || [];
  const targetId = applied?.capture.data.id || cartIds[0] || openId || captures?.selectedId || '';
  const entry = lists.find(list => list.id === targetId);
  const errors = [captures?.saveError && { text: captures.saveError, retry: true }, captures?.error && { text: captures.error, retry: false }].filter(Boolean);
  const base = {
    errors, editable, busy, openId, targetId,
    name: applied?.capture.data.name || entry?.name || (targetId ? `List ${targetId}` : ''),
    href: cardmarketUrl(targetId ? `Wants/${targetId}` : 'Wants', activePage.url, cartUrl)
  };
  const go = { label: 'Continue to seller stock →', action: 'accept-lists', disabled: false, note: '' };
  // Without a wants list a Wizard result fixes its own copy counts (see optimize-run.mjs).
  const canEdit = editable && !(parsed?.source === 'wizard-capture' && !demandGroups);
  const quantity = group => ({ qtyKey: group.cardName, qty: desired[group.cardName] ?? 1, editQty: canEdit, inCart: Number(group.requiredQuantity) || 0, variants: variantsOf(group, preferences) });

  if (!applied && !accepted) {
    const age = captureAge(entry?.capture, now);
    return {
      ...base, mode: 'unread', fromCart: cartIds.length > 0, onPage: Boolean(openId), otherList: Boolean(openId && cartIds.length && !cartIds.includes(openId)),
      choices: !cartIds.length && !openId && lists.length > 1 ? lists.map(list => [list.id, list.name]) : [],
      stored: entry?.capture && !age.stale && !openId ? age.text.replace(/^Read/, 'read') : '',
      primary: { label: busy ? 'Reading…' : 'Read wants list', action: 'read-list', disabled: busy || !openId || Boolean(captures?.loadError) || !captures, note: openId ? '' : 'Open the wants list first' }
    };
  }
  if (!applied) {
    return { ...base, mode: 'cart-only', wizard: parsed?.source === 'wizard-capture',
      rows: offerGroups.map(group => ({ key: group.cardName, name: group.displayCardName || group.cardName, ...quantity(group) })), primary: go };
  }

  const data = applied.capture.data, age = captureAge(applied.capture, now);
  const rows = data.wants.map((want, index) => {
    const group = (demandGroups || []).find(item => item.wantRow === want.row);
    const ambiguity = applied.entries.find(item => item.row === want.row);
    const allowed = captures.overrides?.[ambiguity?.key] || [];
    const reasons = (ambiguity?.reasons || []).filter(reason => !allowed.includes(reason));
    const review = reasons.length > 0;
    const why = review ? `${reasons.map(reasonText).join(' ')}${group ? '' : ' Accept to plan without it.'}`
      : !group ? 'Not in your cart, left out of the plan.'
        : !group.offers.length ? 'No copy in your cart fits this want, so the plan stays short of it.' : '';
    return {
      key: ambiguity?.key || group?.wantId || `row-${want.row ?? index}`, name: want.cardName || 'Unknown card', chips: chipsFor(want, reasons), review, why,
      ...(group ? quantity(group) : { qtyKey: '', qty: want.quantity ?? '?', editQty: false, inCart: 0, variants: [] })
    };
  });
  const kept = (demandGroups || []).filter(group => group.notOnList).map(group => ({ key: `kept-${group.cardName}`, name: group.displayCardName || group.cardName, ...quantity(group) }));
  const review = rows.filter(row => row.review).length;
  const newer = entry?.capture && Date.parse(entry.capture.capturedAt) > Date.parse(applied.capture.capturedAt);
  return {
    ...base, mode: 'read', rows, kept, review, stale: age.stale, newer: Boolean(newer),
    meta: `${count(rows.length, 'want')} · ${data.wants.reduce((sum, want) => sum + (Number(want.quantity) || 0), 0)} copies · ${age.text.replace(/^Read/, 'read')}`,
    short: rows.filter(row => !row.review && row.why).length,
    primary: review ? { ...go, disabled: true, note: `Review ${count(review, 'card')} to continue` } : go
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

function rowNode(row, model, run) {
  const info = el('span', 'p-min', el('span', 'title', row.name),
    row.chips && el('span', 'chips', ...row.chips.map(chip => el('span', `chip${chip.unknown ? ' unknown' : ''}`, chip.text))),
    row.inCart > 0 && Number(row.qty) !== row.inCart && el('span', 'meta p-block', `${row.inCart} in cart`),
    row.why && el('span', 'meta p-why', row.why));
  const ready = el('span', 'p-ready', icon('check'), el('span', 'sr-only', 'Ready'));
  const end = row.review && model.editable
    ? button('btn btn-sm btn-outline', 'Accept', () => run('accept', { key: row.key }), `accept-${row.key}`)
    : row.review || row.why ? '' : ready;
  if (end?.dataset?.key) { end.dataset.acceptWant = row.key; end.setAttribute('aria-label', `Accept ${row.name}`); }
  const node = el('div', `item${row.review ? ' warn' : ''}`, quantityNode(row, run), info, el('span', 'end', end));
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

function pickupRow() {
  const later = badge('muted', 'clock', 'Coming later');
  later.tabIndex = 0;
  later.dataset.tip = 'A second list of cards you would take only if they are cheap enough at a seller you already buy from.';
  return el('div', 'card p-pad p-row p-later', icon('plus'), el('span', 'p-grow', 'Add a pickup list'), later);
}

export function drawListsStep(root, model, run) {
  mountView(root, model, () => {
    const errors = model.errors.flatMap(error => [alertBox('danger', '', error.text),
      error.retry && model.editable && button('btn btn-sm btn-outline p-start', 'Try again', () => run('retry'), 'lists-retry')]);
    const between = (...nodes) => el('div', 'p-between', ...nodes);
    const openLink = text => pageLink('btn btn-outline', text, model.href);

    if (model.mode === 'unread') {
      const why = 'so KAIKATA can read the printing, language and condition you asked for.';
      const copy = el('p', 'p-text');
      if (model.fromCart) copy.append("Found in your cart's seller links: ", el('strong', '', model.name), `. Open it once ${why}`);
      else copy.append(model.name && !model.choices.length ? el('strong', '', `${model.name}. `) : '', `Open the wants list you are buying from once ${why}`);
      return [...errors, el('div', 'card p-pad p-stack',
        between(el('h3', 'p-title', 'Your wants list'), badge('muted', 'clock', 'Not read yet')), copy,
        model.choices.length > 0 && select(model.choices, model.targetId, id => run('select-list', { id }), { key: 'lists-choice', label: 'Wants list' }),
        model.otherList ? alertBox('warning', 'Another wants list is open.', 'Reading it uses that list for this cart.')
          : model.onPage ? alertBox('success', '', 'Wants list is open in your Cardmarket tab.') : openLink('Open wants list on Cardmarket ↗'),
        model.stored && button('btn btn-outline', `Use the copy ${model.stored}`, () => run('use-stored', { id: model.targetId }), 'lists-stored')),
      pickupRow(), button('link-btn p-start', 'Continue without a wants list', () => run('skip-list'), 'lists-skip')];
    }

    const reread = model.editable && (model.openId
      ? Object.assign(button('link-btn p-start', model.busy ? 'Reading…' : 'Read the open wants list', () => run('read-list'), 'lists-reread'), { disabled: model.busy })
      : pageLink('link-btn p-start', model.mode === 'read' ? 'Open this list on Cardmarket ↗' : 'Open wants list on Cardmarket ↗', model.href));
    if (model.mode === 'cart-only') {
      return [...errors, el('div', 'card p-pad', el('h3', 'p-title', 'No wants list used'),
        el('p', 'p-hint', model.wizard ? 'The plan buys the copies in your Wizard result, in any version.' : 'The plan buys the copies below, in any version from your cart.')),
      disclosure('lists-rows', true, [el('span', '', 'Cards to buy'), el('span', 'p-hint', String(model.rows.length))], model.rows.map(row => rowNode(row, model, run))),
      pickupRow(), reread];
    }
    return [...errors, el('div', 'card p-pad', between(el('span', '', el('h3', 'p-title', model.name), el('span', 'p-hint', model.meta)),
      model.stale ? badge('warning', 'clock', 'Old') : badge('success', 'check', 'Fresh'))),
    model.newer && model.editable && button('btn btn-outline', 'Use the newer read of this list', () => run('use-stored', { id: model.targetId }), 'lists-newer'),
    model.review ? alertBox('warning', `${count(model.review, 'card needs', 'cards need')} a look.`, 'KAIKATA could not check every detail. Accept a row to allow any value there, or fix it on Cardmarket and read again.')
      : model.short ? alertBox('warning', `${count(model.short, 'want is', 'wants are')} not covered by your cart.`, 'See the rows below.')
        : alertBox('success', `All ${count(model.rows.length, 'want is', 'wants are')} clear.`, ''),
    disclosure('lists-rows', model.review + model.short > 0, [el('span', '', 'Wanted cards'), el('span', 'p-hint', model.review ? `${model.review} to review` : `${model.rows.length - model.short} ready`)], model.rows.map(row => rowNode(row, model, run))),
    model.kept.length > 0 && disclosure('lists-kept', true, [el('span', '', 'Not on this list, kept'), el('span', 'p-hint', String(model.kept.length))],
      [el('p', 'p-hint', 'These cards are in your cart, so the plan keeps them. Set 0 to leave one out.'), ...model.kept.map(row => rowNode(row, model, run))]),
    pickupRow(), reread];
  });
}
