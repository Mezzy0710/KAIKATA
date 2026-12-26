// Apply screen of the side panel: what still has to happen in the Cardmarket cart, in order, and the one
// next press. After a confirmation KAIKATA adds or removes the cards itself (cart-press.mjs); each card can
// also be shown on its page, where the user presses Cardmarket's own button.
// Pure model + DOM. What is in the cart comes from planProgress() alone, never from a press here.
import { normalizeSellerName } from './candidates.mjs?v=20261228a2';
import { conditionCode } from './panel-step-cart.mjs?v=20261228a2';
import { conditionPill, svgIcon } from './panel-icons.mjs?v=20261228a2';
import { alertBox, button, cardmarketUrl, count, el, keyNumber, mountView, panelMoney, sellerRow } from './panel-view.mjs?v=20261228a2';
import { announceSummary } from './panel-a11y.mjs';

const ASKS = 'First says what will happen. Buys nothing';
// "Nykthos, Shrine to Nyx" → "Nykthos": a button has one line.
const shortName = name => name.split(/,| \/\/ /)[0];

// "Modern Masters 2017" or "#232", whatever is known of a plan row.
function printingOf(row) {
  const set = String(row?.setName || row?.expansion || '').trim(), collector = String(row?.collectorNumber || '').replace(/^#/, '');
  return set && !set.startsWith('#') ? set : collector ? `#${collector}` : set;
}

// Where the user finds their Wizard result again. Only a Wizard page of Cardmarket is ever opened.
export function wizardAddress(plan, ...known) {
  try {
    const url = new URL(plan.sourceUrl);
    if (url.protocol === 'https:' && /(^|\.)cardmarket\.com$/i.test(url.hostname) && /\/Wants\/ShoppingWizard(\/|$)/i.test(url.pathname)) return url.href;
  } catch { /* no usable address */ }
  return cardmarketUrl('Wants/ShoppingWizard', ...known);
}

// What the search for an offer found (offer-search.mjs): the word on the card, and why it can't be bought.
function foundText(search, row, left) {
  switch (search?.state) {
    case 'opening': return { word: 'Opening', tone: 'dim', glyph: 'loader' };
    case 'found': return { word: 'Page open', tone: 'dim', glyph: 'ext' };
    case 'sold': return { word: 'Sold', tone: 'warn', why: `${row.cardName} was sold since the check` };
    case 'missing': return { word: 'Not found', tone: 'warn', why: `${row.cardName} is not on the pages KAIKATA can see` };
    case 'dearer': return { word: `Now ${panelMoney(search.price)}`, tone: 'warn', why: `${row.cardName} is dearer now: ${panelMoney(search.price)} instead of ${panelMoney(row.currentUnitPrice ?? row.unitPrice)}` };
    case 'worse': return { word: 'Changed', tone: 'warn', why: `${row.cardName} is offered in a worse condition now` };
    case 'fewer': return left < search.left ? { word: 'No more', tone: 'warn', why: `The seller has no more copies of ${row.cardName}` }
      : { word: `Only ${search.available}`, tone: 'warn', why: `Only ${search.available} of ${left} copies left. Add ${search.available === 1 ? 'it' : 'them'} first if you want ${search.available === 1 ? 'it' : 'them'}` };
    case 'in-cart?': return { word: 'Check cart', tone: 'warn', glyph: 'cart' };
    default: return null;
  }
}

// plan: the confirmed plan. progress: planProgress() of both records. checked: the cart page was read for this
// plan. search: { index, state, … } of offer-search.mjs. countries: seller index → country.
// summary: { total, saving, badge, shipments, shipmentsLabel } of the Plan screen, for the end.
// parcels: dearerParcels() of plan-parcels.mjs, the shipments that cost more in the cart than planned.
// declared: an older version was told that the adds are done.
// press: the run that changes the cart now (cart-press.mjs): { kind, row, step, at, total, stopping }.
export function applyStepModel({ plan, progress, checked = false, search = null, countries = new Map(), summary = null, declared = false, finished = false, parcels = [], press = null, activePage = {}, cartUrl = '', busy = false, notice = null, editable = true } = {}) {
  if (!plan || !progress) return { mode: 'none', alerts: [], primary: { label: 'Open your cart', action: 'open-cart', disabled: true, note: 'Use a plan first' } };
  const alerts = notice ? [notice] : [], onCart = activePage.type === 'cart', wizard = plan.source === 'wizard-capture';
  const readCart = (extra = {}) => ({ label: busy ? 'Reading…' : 'Read cart again', action: 'check-cart', disabled: busy, note: '', outline: true, ...extra });
  const openCart = (label, extra = {}) => ({ label, action: 'open-cart', disabled: false, note: '', glyph: 'ext', ...extra });
  if (progress.state === 'unreadable') {
    alerts.push({ tone: 'danger', strong: 'The cart page could not be read.', text: `${progress.message} Nothing was checked. Reload the cart page and read it again.` });
    return { mode: 'unreadable', alerts, primary: onCart ? readCart() : openCart('Open your cart') };
  }
  const dearer = parcels.length ? {
    lines: parcels.map(one => ({ title: `Shipping from ${one.sellerName} is ${panelMoney(one.difference)} dearer than planned.`, text: `Your cart: ${panelMoney(one.real)}${one.method ? ` (${one.method})` : ''}, with the trustee fee. The plan: ${panelMoney(one.planned)}.` })),
    again: editable, disabled: busy || Boolean(press)
  } : null;
  if (progress.state === 'done' && checked && !press) {
    return { mode: 'done', alerts, summary, dearer, primary: { label: 'Check out on Cardmarket', action: 'check-out', disabled: false, note: 'You pay there, not here', glyph: 'ext' } };
  }
  if (finished) alerts.push({ tone: 'info', strong: 'You finished this plan.', text: 'Your cart has changed since then.' });

  // ── the cards, one line each ──
  const waitsForWizard = wizard && !progress.inCart;
  const line = (row, kind) => {
    const { cart, keep, add, state } = progress.rows[row.index], removing = kind === 'rem';
    const done = removing ? !progress.rows[row.index].remove : cart >= keep, left = removing ? progress.rows[row.index].remove : Math.max(0, keep - cart);
    const found = !done && !removing && search?.index === row.index ? foundText(search, row, left) : null;
    const pressing = !done && press?.row === row.index && press.step === 'pressing' && { word: removing ? 'Removing' : 'Adding', tone: 'dim', glyph: 'loader' };
    return {
      index: row.index, name: String(row.cardName || ''), kind, done, left,
      quantity: removing ? left || progress.rows[row.index].removed : keep, condition: conditionCode(row) || '',
      meta: [row.setName || row.expansion, row.language, row.foil && 'Foil', row.signed === true && 'Signed', row.altered === true && 'Altered'].filter(Boolean).join(', '),
      price: panelMoney(removing ? row.unitPrice : row.currentUnitPrice ?? row.unitPrice),
      part: removing ? (keep && left ? `keep ${keep} of ${cart}` : '') : !done && cart ? `${cart} of ${keep} in your cart` : '',
      state: done ? { word: removing ? 'Removed' : 'In cart', tone: 'good', glyph: 'check' } : pressing || found, why: found?.why || '', add, missing: state === 'missing'
    };
  };
  const rows = plan.rows.map((row, index) => ({ ...row, index })), seen = row => progress.rows[row.index];
  const unchanged = wizard ? rows.filter(row => row.decision !== 'add' && seen(row).keep && seen(row).state !== 'review').map(row => line(row, 'wiz')) : [];
  const added = rows.filter(row => row.decision === 'add').map(row => line(row, 'add'));
  const back = wizard ? [] : rows.filter(row => seen(row).state === 'missing' && row.decision !== 'add').map(row => line(row, 'add'));
  const removed = rows.filter(row => seen(row).remove || (!wizard && seen(row).removed)).map(row => line(row, 'rem'));

  const all = [...unchanged, ...added, ...back, ...removed], open = all.filter(one => !one.done);
  const adding = !declared && [...unchanged, ...added, ...back].some(one => !one.done);
  const opening = search?.state === 'opening';
  // Removals wait until every new copy is in, so the user never ends up without a card.
  for (const one of all) if (!one.done && !one.state && !waitsForWizard && (one.kind !== 'rem' || !onCart)) one.button = { action: one.kind === 'rem' ? 'open-cart' : 'show', disabled: opening || Boolean(press) || (one.kind === 'rem' && adding) };

  const bySeller = list => {
    const blocks = new Map();
    for (const one of list) {
      const index = plan.rows[one.index].sellerIndex;
      if (!blocks.has(index)) blocks.set(index, { key: String(index), name: seen(one).sellerName, country: countries.get(index) || '', rows: [] });
      blocks.get(index).rows.push(one);
    }
    return [...blocks.values()];
  };
  const groups = [
    { id: 'wiz', title: 'Unchanged', hint: 'from your Wizard result', blocks: unchanged.length ? [{ key: 'wizard', name: 'Wizard result', wizard: true, rows: unchanged }] : [] },
    { id: 'add', title: 'New in your plan', hint: 'from the seller', blocks: bySeller(added) },
    { id: 'back', title: 'Missing from your cart', hint: 'your plan keeps them', blocks: bySeller(back) },
    { id: 'rem', title: 'Not needed any more', hint: adding ? 'once the new ones are in' : 'in your cart', blocks: bySeller(removed) }
  ].filter(group => group.blocks.length);
  const blocks = groups.flatMap(group => group.blocks);
  for (const block of blocks) Object.assign(block, { finished: block.rows.filter(one => one.done).length, total: block.rows.length });
  // The seller whose page is open goes on; otherwise the first one with something left.
  const unfinished = blocks.filter(block => block.finished < block.total), found = unfinished.find(block => block.rows.some(one => one.index === (press?.row ?? search?.index) && (press ? one.kind === 'rem' === (press.kind === 'remove') : one.kind !== 'rem') && !one.done));
  const here = activePage.type === 'seller-offers' && unfinished.find(block => !block.wizard && block.rows[0].kind === 'add' && normalizeSellerName(block.name) === normalizeSellerName(activePage.seller));
  const current = waitsForWizard && !press ? unfinished[0] : found || here || unfinished.find(block => adding || block.rows[0].kind === 'rem');
  if (current) Object.assign(current, { current: true, waits: waitsForWizard && !press });

  const note = (row, text) => ({ name: row.cardName, meta: [row.sellerName, row.condition].filter(Boolean).join(', '), text });
  const model = {
    mode: 'open', alerts, dearer, left: open.length, done: all.length - open.length,
    labels: removed.length || !wizard ? [open.length === 1 ? 'change left' : 'changes left', 'done'] : [open.length === 1 ? 'card to add' : 'cards to add', 'in your cart'],
    groups,
    // Cards of the Wizard result the plan buys elsewhere. Of several copies the plan keeps, one leaves later.
    untick: waitsForWizard && activePage.type === 'wizard' ? rows.filter(row => row.decision !== 'add' && !row.leftOver && !seen(row).keep).map(row => note({ ...row, sellerName: seen(row).sellerName }, count(Number(row.quantity) || 1, 'copy', 'copies'))) : [],
    review: progress.rows.filter(row => row.state === 'review').map(row => note(row, 'Check it')),
    // The same card, but not the printing the plan buys: said by name, or it looks like a card KAIKATA missed.
    versions: progress.unknown.filter(row => row.otherPrinting).map(row => ({ ...note(row, count(row.cart, 'copy', 'copies')), printing: row.otherPrinting.printing, planned: printingOf(plan.rows[row.otherPrinting.row]) })),
    unknown: progress.unknown.filter(row => !row.otherPrinting).map(row => note(row, count(row.cart, 'copy', 'copies'))), newPlan: editable && !press && progress.unknown.length > 0
  };

  // ── the next press ──
  const next = () => {
    if (press) return { label: press.stopping ? 'Stopping…' : 'Stop', action: 'press-stop', disabled: press.stopping, outline: true, glyph: press.stopping ? '' : 'pause', note: press.stopping ? 'After the card it is working on' : press.row === null ? 'Reading your cart first' : `${press.kind === 'remove' ? 'Removing' : 'Adding'} ${press.at + 1} of ${press.total}. Keep this panel open` };
    const toAdd = open.filter(one => one.kind !== 'rem').length;
    const addAll = { label: `Add ${count(toAdd, 'card')}`, action: 'press-ask', kind: 'add', disabled: busy };
    const searched = open.find(one => one.index === search?.index && one.kind !== 'rem');
    if (opening) return { label: 'Opening…', action: '', disabled: true, note: '' };
    if (searched?.why) return { label: 'Plan without this offer', action: 'plan-without', disabled: busy, note: searched.why, skip: { label: 'Look again', action: 'show-again', disabled: false } };
    if (waitsForWizard && open.length) {
      const wizardPage = { label: 'Open the Wizard result', action: 'open-wizard', disabled: false };
      return activePage.type === 'wizard' ? openCart('Check my cart', { note: 'Once the Wizard result is in your cart', skip: { ...addAll, label: `Let KAIKATA add ${count(toAdd, 'card')}` } })
        : { ...addAll, glyph: 'cart', note: ASKS, skip: wizardPage };
    }
    if (searched && search.state === 'in-cart?') return openCart('Check my cart', { note: `${searched.name} may be in your cart already` });
    if (adding) {
      // The page is open: the press is the user's. The next card comes up by itself once this one is in.
      if (searched && search.state === 'found' && activePage.type === 'seller-offers') {
        return openCart('Check my cart', { outline: true, note: 'Add the marked card on the page. This list follows', skip: { ...addAll, label: `Let KAIKATA add ${count(toAdd, 'card')}` } });
      }
      const card = current.rows.find(one => !one.done);
      return { ...addAll, glyph: 'cart', note: ASKS, skip: { label: `Show ${shortName(card.name)}, I add it myself`, action: 'show', index: card.index, disabled: false } };
    }
    const cuts = removed.filter(one => !one.done).length;
    if (cuts) return { label: `Remove ${count(cuts, 'card')}`, action: 'press-ask', kind: 'remove', disabled: busy, glyph: 'trash', note: ASKS, skip: onCart ? { ...readCart(), label: 'I removed them, read the cart' } : { label: 'Open your cart, I remove them myself', action: 'open-cart', disabled: false } };
    return onCart ? readCart() : openCart('Check my cart', { note: 'KAIKATA compares it with your plan' });
  };
  return { ...model, primary: next() };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
function cardNode(card, run) {
  const name = el('span', 'o-name', `${card.quantity}× ${card.name}`), meta = el('span', 'o-set', card.part || card.meta);
  name.title = card.name; meta.title = [card.meta, card.part].filter(Boolean).join(', ');
  const verb = card.kind === 'rem' ? 'on your cart page' : "on the seller's page";
  const end = card.state ? el('span', `a-state ${card.state.tone}`, svgIcon(card.state.glyph || 'alert', 'small'), card.state.word)
    : card.button && button('btn btn-outline btn-sm', 'Show', () => run(card.button.action, { index: card.index }), `apply-card-${card.index}`);
  if (card.button && end) { end.disabled = card.button.disabled; end.setAttribute('aria-label', `Show ${card.name} ${verb}`); }
  return el('div', `a-row${card.done ? ' done' : ''}`, name, el('span', 'o-meta', conditionPill(card.condition), meta), el('span', 'o-price', card.price), el('span', 'a-end', end));
}

function blockNode(block, run) {
  const done = block.finished === block.total;
  const mark = done && el('span', 'mark delta-add', svgIcon('check'), el('span', 'sr-only', 'finished'));
  return sellerRow({
    // The key says whether it is the block to work on, so the next one opens by itself.
    key: `apply-${block.rows[0].kind}-${block.key}${block.current ? '-now' : ''}`, name: block.name, country: block.country, ...(block.wizard ? { sign: svgIcon('wand') } : {}), marks: [mark].filter(Boolean),
    total: `${block.finished} of ${block.total}`, quiet: true, open: Boolean(block.current && !block.waits), body: block.rows.map(card => cardNode(card, run))
  });
}

const heading = (title, hint) => el('h3', 'p-group', title, el('span', '', hint));
const notes = (title, hint, rows) => rows.length > 0 && el('div', 'p-stack', heading(title, hint),
  el('div', 'list', ...rows.map(row => el('div', 'item', el('span', 'p-min', el('span', '', row.name), el('span', 'meta p-block', row.meta)), el('span', 'end p-hint', row.text)))));

// The real price of a parcel is only known once its cards are in the cart.
const dearerNode = (dearer, run) => {
  if (!dearer) return false;
  const again = dearer.again && button('btn btn-outline', 'Plan again with the real price', () => run('plan-real'), 'apply-plan-real');
  if (again) again.disabled = dearer.disabled;
  return el('div', 'p-stack', ...dearer.lines.map(line => alertBox('warning', line.title, line.text)), again,
    again && el('p', 'p-hint', 'Cards in your cart stay, unless buying those of this shipment elsewhere saves more than €0.50.'));
};

export function drawApplyStep(root, model, run) {
  // Cards reach the cart on Cardmarket's pages; here the count is said when it changes.
  announceSummary(root, model.mode === 'done' ? 'Your cart matches the plan' : model.mode === 'open' ? `${model.done} of ${model.left + model.done} done` : '');
  mountView(root, model, () => {
    const alerts = model.alerts.map(alert => alertBox(alert.tone, alert.strong || '', alert.text));
    if (model.mode === 'none') return [el('p', 'p-text', 'There is no plan to apply yet.')];
    if (model.mode === 'unreadable') return alerts;
    if (model.mode === 'done') {
      const { total, saving, badge, shipments, shipmentsLabel } = model.summary, tone = { good: 'p-save', warn: 'p-doubt' }[saving.tone] || 'p-plain';
      const title = el('div', 'a-finished', el('span', '', svgIcon('check', 'large')), el('h3', '', 'Your cart matches the plan'));
      return [...alerts, title, dearerNode(model.dearer, run), keyNumber({
        value: total, side: shipments, label: [saving.text && el('strong', tone, saving.text), badge?.text === 'Estimate' && el('span', '', 'estimate')].filter(Boolean),
        sideLabel: [shipmentsLabel.text, shipmentsLabel.fewer && el('strong', 'p-save', shipmentsLabel.fewer)].filter(Boolean)
      })];
    }
    const total = model.left + model.done, percent = total ? Math.round(model.done / total * 100) : 100;
    const bar = el('div', 'progress p-bar-good', el('span'));
    bar.children[0].style = `width:${percent}%`;
    bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', 'Cards done');
    bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100'); bar.setAttribute('aria-valuenow', String(percent)); bar.setAttribute('aria-valuetext', `${model.done} of ${total} done`);
    return [
      ...alerts, dearerNode(model.dearer, run),
      el('div', 'p-stack a-top', keyNumber({ value: String(model.left), label: model.labels[0], side: model.done, sideLabel: model.labels[1], sideIcon: 'check' }), bar),
      model.untick.length > 0 && el('div', 'p-stack', alertBox('info', `Untick ${count(model.untick.length, 'card')} in the Wizard result first.`, 'Your plan buys them elsewhere, or not at all.'),
        el('div', 'list', ...model.untick.map(row => el('div', 'item', el('span', 'p-min', el('span', '', row.name), el('span', 'meta p-block', row.meta)), el('span', 'end p-hint', row.text))))),
      ...model.groups.map(group => el('div', 'p-stack a-group', heading(group.title, group.hint), el('div', 'p-sellers a-sellers', ...group.blocks.map(block => blockNode(block, run))))),
      notes('Look at these yourself', 'not every detail could be read', model.review),
      model.versions.length > 0 && el('div', 'p-stack', heading('Another printing than planned', 'swap it, or plan again'),
        el('div', 'list', ...model.versions.map(row => el('div', 'item', el('span', 'p-min', el('span', '', row.name), el('span', 'meta p-block', row.meta),
          el('span', 'meta p-block', `In your cart: ${row.printing || 'another printing'}`), el('span', 'meta p-block', `Your plan: ${row.planned || 'a different one'}`)), el('span', 'end p-hint', row.text))))),
      notes('Not in this plan', 'KAIKATA leaves them alone', model.unknown),
      model.newPlan && button('btn btn-outline', 'Use this cart for a new plan', () => run('new-plan'), 'apply-new-plan')
    ];
  });
}
