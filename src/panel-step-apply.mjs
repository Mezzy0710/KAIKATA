// Apply screen of the side panel: what still has to happen in the Cardmarket cart, in order, and the one
// next press. After a confirmation KAIKATA adds or removes the cards itself (cart-press.mjs); each card can
// also be shown on its page, where the user presses Cardmarket's own button.
// Pure model + DOM. What is in the cart comes from planProgress() alone, never from a press here.
import { normalizeSellerName } from './candidates.mjs?v=20261230a1';
import { conditionCode, svgIcon } from './panel-icons.mjs?v=20261230a1';
import { box, boxFold, boxHead, boxRow, needBox } from './panel-box.mjs?v=20261230a1';
import { cardRow } from './panel-card-row.mjs?v=20261230a1';
import { pressMinutes } from './cart-press.mjs?v=20261230a1';
import { alertBox, button, cardmarketUrl, count, el, keyNumber, mountView, panelMoney, sellerRow } from './panel-view.mjs?v=20261230a1';
import { announceSummary } from './panel-a11y.mjs';

// "Nykthos, Shrine to Nyx" → "Nykthos": a note has one line.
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

// What the search for an offer found (offer-search.mjs): the word on the card, and what is wrong with the offer.
function foundText(search, row, left) {
  const name = row.cardName, planned = panelMoney(row.currentUnitPrice ?? row.unitPrice);
  switch (search?.state) {
    case 'opening': return { word: 'Opening', tone: 'dim', glyph: 'loader' };
    case 'found': return { word: 'Page open', tone: 'dim', glyph: 'ext' };
    case 'sold': return { word: 'Sold', tone: 'warn', title: `${name} was sold`, why: 'The seller has no copy left.' };
    case 'missing': return { word: 'Not found', tone: 'warn', title: `${name} was not found`, why: 'It is not on the pages of this seller that KAIKATA can see.' };
    case 'dearer': return { word: `Now ${panelMoney(search.price)}`, tone: 'warn', title: `${name} costs more now`, why: `It costs ${panelMoney(search.price)}. Your plan expected ${planned}.` };
    case 'worse': return { word: 'Changed', tone: 'warn', title: `${name} is in worse condition than planned`, why: 'The seller changed this offer.' };
    case 'fewer': return left < search.left ? { word: 'No more', tone: 'warn', title: `No more copies of ${name}`, why: `The seller has no more copies. You still need ${left}.` }
      : { word: `Only ${search.available}`, tone: 'warn', title: `Only ${search.available} of ${left} copies of ${name} left`, why: `If you want ${search.available === 1 ? 'it' : 'them'}, open the page and add ${search.available === 1 ? 'it' : 'them'} first.` };
    case 'in-cart?': return { word: 'Check cart', tone: 'warn', glyph: 'cart' };
    default: return null;
  }
}

// plan: the confirmed plan. progress: planProgress() of both records. checked: the cart page was read for this
// plan. search: { index, state, … } of offer-search.mjs. countries: seller index → country.
// summary: { total, saving, badge, shipments, shipmentsLabel } of the Plan screen, for the end.
// parcels: dearerParcels() of plan-parcels.mjs, the shipments that cost more in the cart than planned; `kept` once the
// user pressed "Keep it". parcelsRead: how many shipments the cart page showed the real price of.
// self: the user adds and removes the cards with their own hands (their choice, remembered).
// declared: an older version was told that the adds are done.
// press: the run that changes the cart now (cart-press.mjs): { kind, row, step, at, total, stopping }.
export function applyStepModel({ plan, progress, checked = false, search = null, countries = new Map(), summary = null, declared = false, finished = false, self = false, parcels = [], parcelsRead = 0, press = null, activePage = {}, cartUrl = '', busy = false, notice = null, editable = true } = {}) {
  if (!plan || !progress) return { mode: 'none', alerts: [], primary: { label: 'Open your cart', action: 'open-cart', disabled: true, note: 'Use a plan first' } };
  const alerts = notice ? [notice] : [], needs = [], onCart = activePage.type === 'cart', wizard = plan.source === 'wizard-capture';
  const readCart = (extra = {}) => ({ label: busy ? 'Reading…' : 'Read cart again', action: 'check-cart', disabled: busy, note: '', outline: true, ...extra });
  const openCart = (label, extra = {}) => ({ label, action: 'open-cart', disabled: false, note: '', glyph: 'ext', ...extra });
  if (progress.state === 'unreadable') {
    alerts.push({ tone: 'danger', strong: 'The cart page could not be read.', text: `${progress.message} Nothing was checked. Reload the cart page and read it again.` });
    return { mode: 'unreadable', alerts, primary: onCart ? readCart() : openCart('Open your cart') };
  }
  for (const one of parcels.filter(parcel => !parcel.kept)) {
    needs.push({ key: `shipping-${one.sellerName}`, title: `Shipping from ${one.sellerName} is ${panelMoney(one.difference)} dearer than planned`,
      text: `Your cart: ${panelMoney(one.real)}${one.method ? ` (${one.method})` : ''}, with the trustee fee. The plan: ${panelMoney(one.planned)}. A new plan with the real price moves these cards only if that saves more than €0.50.`,
      actions: editable ? [{ action: 'plan-real', label: `Plan again with ${panelMoney(one.real)}`, disabled: busy || Boolean(press) }, { action: 'keep-shipping', label: 'Keep it', detail: { id: one.id }, disabled: Boolean(press) }] : [] });
  }
  const extraShipping = parcels.reduce((sum, one) => sum + one.difference, 0);
  const isDone = progress.state === 'done' && checked && !press;
  if (finished && !isDone) alerts.push({ tone: 'info', strong: 'You finished this plan.', text: 'Your cart has changed since then.' });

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
      picture: { productId: String(row.productId || ''), set: printingOf(row) }, seller: progress.rows[row.index].sellerName,
      meta: [printingOf(row), row.language && row.language !== 'English' && row.language, row.foil && 'Foil', row.signed === true && 'Signed', row.altered === true && 'Altered'].filter(Boolean).join(', '),
      price: panelMoney(removing ? row.unitPrice : row.currentUnitPrice ?? row.unitPrice),
      part: removing ? (keep && left ? `keep ${keep} of ${cart}` : '') : !done && cart ? `${cart} of ${keep} in your cart` : '',
      state: done ? { word: removing ? 'Removed' : 'In cart', tone: 'good', glyph: 'check' } : pressing || found, title: found?.title || '', why: found?.why || '', add, missing: state === 'missing'
    };
  };
  const rows = plan.rows.map((row, index) => ({ ...row, index })), seen = row => progress.rows[row.index];
  const unchanged = wizard ? rows.filter(row => row.decision !== 'add' && seen(row).keep && seen(row).state !== 'review').map(row => line(row, 'wiz')) : [];
  const added = rows.filter(row => row.decision === 'add').map(row => line(row, 'add'));
  const back = wizard ? [] : rows.filter(row => seen(row).state === 'missing' && row.decision !== 'add').map(row => line(row, 'add'));
  const removed = rows.filter(row => seen(row).remove || (!wizard && seen(row).removed)).map(row => line(row, 'rem'));

  const all = [...unchanged, ...added, ...back, ...removed], open = all.filter(one => !one.done);
  const adding = !declared && [...unchanged, ...added, ...back].some(one => !one.done);
  const opening = search?.state === 'opening', cuts = removed.filter(one => !one.done).length;
  const removing = press ? press.kind === 'remove' : !adding && cuts > 0;
  // Removals wait until every new copy is in, so the user never ends up without a card.
  for (const one of all) if (!one.done && !one.state && (one.kind !== 'rem' || !onCart)) one.button = { action: one.kind === 'rem' ? 'open-cart' : 'show', disabled: opening || Boolean(press) || (one.kind === 'rem' && adding) };

  const bySeller = list => {
    const blocks = new Map();
    for (const one of list) {
      const index = plan.rows[one.index].sellerIndex;
      if (!blocks.has(index)) blocks.set(index, { key: String(index), name: seen(one).sellerName, country: countries.get(index) || '', rows: [] });
      blocks.get(index).rows.push(one);
    }
    return [...blocks.values()].map(block => ({ ...block, finished: block.rows.filter(one => one.done).length, total: block.rows.length }));
  };
  const groups = [{ id: 'plan', blocks: bySeller([...unchanged, ...added, ...back]) }, { id: 'rem', waits: adding, blocks: bySeller(removed) }].filter(group => group.blocks.length);
  // The seller whose page is open goes on; otherwise the first one with something left.
  const unfinished = groups[0]?.id === 'plan' ? groups[0].blocks.filter(block => block.finished < block.total) : [];
  const at = press ? (press.kind === 'remove' ? null : press.row) : search?.index;
  const current = removing ? null : unfinished.find(block => block.rows.some(one => one.index === at && !one.done))
    || (activePage.type === 'seller-offers' && unfinished.find(block => normalizeSellerName(block.name) === normalizeSellerName(activePage.seller))) || unfinished[0];
  const searched = open.find(one => one.index === search?.index && one.kind !== 'rem');
  if (current && (self || press || searched?.state)) current.current = true;

  const buying = all.filter(one => one.kind !== 'rem'), totals = list => ({ done: list.filter(one => one.done).length, total: list.length });
  const cards = totals(buying), sellersOf = new Set(rows.filter(row => seen(row).keep).map(row => row.sellerIndex)).size;
  if (isDone) {
    return { mode: 'done', alerts, needs, summary, groups: groups.slice(0, 1).filter(group => group.id === 'plan'), cards: rows.filter(row => seen(row).keep).length, sellers: sellersOf,
      shipping: extraShipping > 0 ? `Shipping, ${panelMoney(extraShipping)} dearer than planned` : parcelsRead > 0 && parcelsRead === sellersOf ? 'Shipping as planned' : '',
      primary: { label: 'Check out on Cardmarket', action: 'check-out', disabled: false, note: 'You pay there. KAIKATA never does.', glyph: 'ext' } };
  }

  const note = (row, text) => ({ name: row.cardName, meta: [row.sellerName, row.condition].filter(Boolean).join(', '), text });
  const names = list => list.map(row => ({ title: row.name, text: [row.meta, row.text].filter(Boolean).join(', '), actions: [] }));
  if (searched?.why && !press) {
    needs.unshift({ key: 'offer', title: searched.title, text: `${searched.why} ${cards.done ? `The ${count(cards.done, 'card')} already in your cart ${cards.done === 1 ? 'stays' : 'stay'} there. ` : ''}You can let KAIKATA find another seller, or look at the page yourself.`,
      actions: [{ action: 'show-again', label: 'Open the page', disabled: busy }, ...(editable && buying.length > 1 ? [{ action: 'buy-without', label: 'Buy without this card', detail: { index: searched.index }, disabled: busy }] : [])] });
  }
  const review = progress.rows.filter(row => row.state === 'review').map(row => note(row, ''));
  if (review.length) needs.push({ key: 'review', title: `Look at ${count(review.length, 'card')} yourself`, text: 'KAIKATA could not read every detail of them in your cart.', list: names(review) });
  // The same card, but not the printing the plan buys: said by name, or it looks like a card KAIKATA missed.
  const versions = progress.unknown.filter(row => row.otherPrinting).map(row => ({ ...note(row, count(row.cart, 'copy', 'copies')), printing: row.otherPrinting.printing, planned: printingOf(plan.rows[row.otherPrinting.row]) }));
  const unknown = progress.unknown.filter(row => !row.otherPrinting).map(row => note(row, count(row.cart, 'copy', 'copies'))), newPlan = editable && !press && progress.unknown.length > 0;
  const fresh = newPlan ? [{ action: 'new-plan', label: 'Use this cart for a new plan' }] : [];
  if (versions.length) needs.push({ key: 'versions', title: versions.length === 1 ? `${versions[0].name} is another printing than planned` : `${versions.length} cards are other printings than planned`, text: 'Swap them on Cardmarket, or make a new plan.',
    list: versions.map(row => ({ title: row.name, text: `${row.meta}. In your cart: ${row.printing || 'another printing'}. Your plan: ${row.planned || 'a different one'}.`, actions: [] })), actions: unknown.length ? [] : fresh });
  if (unknown.length) needs.push({ key: 'unknown', title: `${count(unknown.length, 'card')} in your cart ${unknown.length === 1 ? 'is' : 'are'} not in this plan`, text: `KAIKATA leaves ${unknown.length === 1 ? 'it' : 'them'} alone.`, list: names(unknown), actions: fresh });

  const model = {
    mode: 'open', alerts, needs, groups, self, removing, left: open.length, done: all.length - open.length, total: summary?.total || '', estimate: summary?.badge?.text === 'Estimate',
    cards, cuts: totals(removed), fromCart: !wizard, minutes: pressMinutes(press ? press.total - press.at : removing ? cuts : cards.total - cards.done),
    run: press && { remove: press.kind === 'remove', text: press.row === null ? 'Reading your cart first' : `${press.stopping ? 'Stopping after' : press.kind === 'remove' ? 'Removing' : 'Adding'} ${plan.rows[press.row].cardName}${press.stopping ? '' : ` ${press.kind === 'remove' ? 'from your cart' : `from ${seen({ index: press.row }).sellerName}`}`}` },
    // The Wizard can put its own cards in at once, without those the plan buys elsewhere. Of several copies the plan keeps, one leaves later.
    wizard: self && waitsForWizard && unchanged.length && !press ? { cards: unchanged.length, open: activePage.type === 'wizard',
      untick: rows.filter(row => row.decision !== 'add' && !row.leftOver && !seen(row).keep).map(row => ({ index: row.index, name: String(row.cardName || ''), picture: { productId: String(row.productId || ''), set: printingOf(row) }, condition: conditionCode(row) || '', meta: `from ${seen(row).sellerName}`, end: count(Number(row.quantity) || 1, 'copy', 'copies') })) } : null,
    versions, unknown, newPlan
  };

  // ── the next press ──
  const next = () => {
    if (press) return { label: press.stopping ? 'Stopping…' : 'Stop', action: 'press-stop', disabled: press.stopping, outline: true, glyph: press.stopping ? '' : 'pause', note: press.stopping ? 'After the card it is working on' : 'Keep this panel open and leave the Cardmarket tab alone.' };
    if (opening) return { label: 'Opening…', action: '', disabled: true, note: '' };
    if (searched?.why && editable) return { label: 'Find another seller', action: 'plan-without', disabled: busy, note: `Makes a new plan for ${shortName(searched.name)}. Your cart stays as it is.` };
    if (searched && search.state === 'in-cart?') return openCart('Check my cart', { note: `${searched.name} may be in your cart already` });
    const check = extra => (onCart ? readCart({ label: busy ? 'Reading…' : 'Check my cart', outline: false, ...extra }) : openCart('Check my cart', extra));
    if (adding || cuts) {
      const [kind, verb, number] = adding ? ['add', 'Add', open.length - cuts] : ['remove', 'Remove', cuts];
      if (self) return check({ skip: { label: `Let KAIKATA ${kind} them instead`, action: 'by-self', self: false, disabled: false } });
      return { label: `${verb} ${count(number, 'card')} for me`, action: 'press-ask', kind, disabled: busy, note: 'It asks once more before it starts.', skip: { label: number === 1 ? `I ${kind} it myself` : `I ${kind} them myself`, action: 'by-self', self: true, disabled: false } };
    }
    return onCart ? readCart() : openCart('Check my cart', { note: 'KAIKATA compares it with your plan' });
  };
  return { ...model, primary: next() };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
function cardNode(card, run, meta = '') {
  const end = card.state ? el('span', `a-state ${card.state.tone}`, svgIcon(card.state.glyph || 'alert', 'small'), card.state.word)
    : card.button && button('btn btn-outline btn-sm', 'Show', () => run(card.button.action, { index: card.index }), `apply-card-${card.index}`);
  if (card.button && end) { end.disabled = card.button.disabled; end.setAttribute('aria-label', `Show ${card.name} ${card.kind === 'rem' ? 'on your cart page' : "on the seller's page"}`); }
  return cardRow({ key: `apply-${card.kind}-${card.index}`, name: `${card.quantity > 1 ? `${card.quantity}× ` : ''}${card.name}`, picture: card.picture, condition: card.condition, meta: card.part || [meta, card.meta].filter(Boolean).join(', '), price: card.price, end, tone: card.done ? 'in' : '' });
}
// Without "Show" the user presses nothing in the rows: KAIKATA does it, or it is not their turn yet.
const quiet = card => ({ ...card, button: null });

const blockNode = (block, run, self) => sellerRow({
  // The key says whether it is the block to work on, so the next one opens by itself.
  key: `apply-${block.key}${block.current ? '-now' : ''}`, name: block.name, country: block.country,
  total: el('span', block.finished === block.total ? 'x-good' : '', `${block.finished} of ${block.total}`, el('span', 'sr-only', ' in your cart')), quiet: true, open: Boolean(block.current), body: block.rows.map(card => cardNode(self ? card : quiet(card), run))
});

const inMinutes = (minutes, one) => (minutes > 1 ? `about ${minutes} min` : one);
const lead = text => el('div', 'x-body', el('p', '', text));

// What this screen does next, said before the press.
function workBox(model, run) {
  if (model.run) return box(boxHead({ glyph: model.run.remove ? 'trash' : 'cart', color: model.run.remove ? 'violet' : 'blue', title: model.run.remove ? 'Taking the old cards out' : 'Putting your cards in the cart', sub: `${inMinutes(model.minutes, 'about 1 min')} left` }), lead(model.run.text));
  if (model.needs.some(one => one.key === 'offer')) return null;
  const cuts = model.cuts.total - model.cuts.done, them = cuts === 1 ? 'it' : 'them';
  if (model.removing) return box(boxHead({ glyph: 'trash', color: 'violet', title: `${count(cuts, 'card')} you no longer need`, sub: model.self ? 'You remove them yourself' : `Takes ${inMinutes(model.minutes, 'about 1 min')}` }),
    lead(`Your plan does not need ${them} any more, because it buys other copies or fewer of them. Every card of your plan is in your cart, so ${cuts === 1 ? 'the old one' : 'the old ones'} can go. ${model.self ? `KAIKATA marked ${them} on your cart page.` : `KAIKATA presses Cardmarket’s own remove button for ${them} and touches nothing else.`}`));
  if (model.cards.done === model.cards.total) return box(boxHead({ glyph: 'cart', color: 'blue', title: 'Check your cart once more', sub: 'Reads the page. Buys nothing.' }), lead('KAIKATA compares your Cardmarket cart with your plan, so that nothing is missing or too much.'));
  if (!model.self) return box(boxHead({ glyph: 'cart', color: 'blue', title: 'KAIKATA can fill your cart for you', sub: `Takes ${inMinutes(model.minutes, 'about 1 min')}` }), el('div', 'x-body',
    el('p', 'x-lead', 'It opens each seller’s page and presses Cardmarket’s own button, one card at a time.'),
    boxRow({ glyph: 'check', tone: 'good', title: 'It stops when something is off', text: 'A card is sold or dearer, or a page looks different.' }),
    boxRow({ glyph: 'check', tone: 'good', title: 'It never pays', text: 'You check your cart and pay on Cardmarket yourself.' })));
  const { wizard } = model;
  return box(boxHead({ glyph: 'cart', color: 'blue', title: 'Add the cards yourself', sub: 'This list follows by itself' }),
    lead('Press Show at a card. KAIKATA opens the seller’s page and marks the card there. You press Cardmarket’s button, then the card gets a check mark here.'),
    wizard && boxFold('apply-wizard', { glyph: 'wand', color: 'violet', title: `${count(wizard.cards, 'card')} at once from your Wizard result`, sub: `Saves you opening ${count(wizard.cards, 'page')}`, open: wizard.open }, [
      el('p', 'x-lead', wizard.untick.length ? 'Untick these in the Wizard result first, because your plan buys them elsewhere or not at all. Then put the rest in your cart there.' : 'Your plan keeps everything the Wizard picked. Put it in your cart there.'),
      ...wizard.untick.map(card => cardRow({ ...card, key: `untick-${card.index}` })), el('div', 'x-acts', button('btn btn-sm btn-outline', 'Open the Wizard result ↗', () => run('open-wizard'), 'apply-open-wizard'))]));
}

const sellersBox = (model, blocks, run) => blocks.length > 0 && el('section', 'x-box a-plan', el('div', 'x-top x-hd', el('h2', '', model.self ? 'Your cards' : 'From these sellers'), el('span', 'x-small', 'in your cart')), ...blocks.map(block => blockNode(block, run, model.self && !model.removing && !model.run)));
const oldCards = (model, blocks, run) => blocks.flatMap(block => block.rows.map(card => cardNode(model.self && model.removing ? card : quiet(card), run, `from ${block.name}`)));

function progressTop(model) {
  const { done, total } = model.removing ? model.cuts : model.cards, percent = total ? Math.round(done / total * 100) : 100;
  const label = model.removing ? (total === 1 ? 'old card removed' : 'old cards removed') : `${model.fromCart ? 'new ' : ''}${total === 1 ? 'card' : 'cards'} in your cart`;
  const bar = el('div', 'progress p-bar-good', el('span'));
  bar.children[0].style = `width:${percent}%`;
  bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', label);
  bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100'); bar.setAttribute('aria-valuenow', String(percent)); bar.setAttribute('aria-valuetext', `${done} of ${total}`);
  const node = keyNumber({ value: [String(done), el('small', '', ` of ${total}`)], label });
  if (model.total) node.append(el('div', 'p-key-side', model.total), el('div', 'p-key-label p-key-end', model.estimate ? 'expected total, estimate' : 'expected total'));
  return el('div', 'p-stack a-top', node, bar);
}

export function drawApplyStep(root, model, run) {
  // Cards reach the cart on Cardmarket's pages; here the count is said when it changes.
  announceSummary(root, model.mode === 'done' ? 'Your cart is ready' : model.mode === 'open' ? `${model.done} of ${model.left + model.done} done` : '');
  mountView(root, model, () => {
    const alerts = model.alerts.filter(alert => alert.tone === 'info').map(alert => alertBox('info', alert.strong || '', alert.text));
    const trouble = model.alerts.filter(alert => alert.tone !== 'info').map((alert, index) => ({ key: `alert-${index}`, title: (alert.strong || 'KAIKATA could not go on').replace(/\.$/, ''), text: alert.text }));
    if (model.mode === 'none') return [el('p', 'p-text', 'There is no plan to apply yet.')];
    const need = needBox([...trouble, ...(model.needs || [])], run);
    if (model.mode === 'unreadable') return [need, ...alerts];
    if (model.mode === 'done') {
      const { total, saving, badge, shipments, shipmentsLabel } = model.summary, tone = { good: 'p-save', warn: 'p-doubt' }[saving.tone] || 'p-plain';
      return [...alerts, el('div', 'a-finished', el('span', '', svgIcon('check', 'large')), el('h2', '', 'Your cart is ready'), el('p', '', 'KAIKATA compared your Cardmarket cart with the plan. Every card is there. The last step is yours: check it and pay on Cardmarket.')),
        need, keyNumber({
          value: total, side: shipments, label: [saving.text && el('strong', tone, saving.text), badge?.text === 'Estimate' && el('span', '', 'estimate')].filter(Boolean),
          sideLabel: [shipmentsLabel.text, shipmentsLabel.fewer && el('strong', 'p-save', shipmentsLabel.fewer)].filter(Boolean)
        }),
        box(el('div', 'x-body', boxRow({ glyph: 'check', tone: 'good', title: `${count(model.cards, 'card')} in your cart`, value: `from ${count(model.sellers, 'seller')}` }),
          model.shipping && boxRow({ glyph: 'check', tone: 'good', title: model.shipping, text: model.shipping === 'Shipping as planned' ? 'To within €0.50 per seller.' : '' }))),
        ...model.groups.map(group => box(boxFold('apply-done', { glyph: 'store', color: 'teal', title: 'Your cards, seller by seller', flush: true }, group.blocks.map(block => blockNode(block, run, false)))))];
    }
    const plan = model.groups.find(group => group.id === 'plan')?.blocks || [], old = model.groups.find(group => group.id === 'rem')?.blocks || [];
    return [
      ...alerts, progressTop(model), need, workBox(model, run),
      ...(model.removing ? [el('section', 'x-box', el('div', 'x-top x-hd', el('h2', '', 'Not needed any more')), el('div', 'x-rows', ...oldCards(model, old, run))),
        plan.length > 0 && box(boxFold('apply-kept', { glyph: 'check', color: 'slate', title: `${count(model.cards.total, 'card')} of your plan`, sub: 'All in your cart', flush: true }, plan.map(block => blockNode(block, run, false))))]
        : [sellersBox(model, plan, run),
          old.length > 0 && box(boxFold('apply-later', { glyph: 'trash', color: 'violet', title: `${count(model.cuts.total, 'card')} you no longer need`, sub: 'They leave your cart once the new ones are in', flush: true }, oldCards(model, old, run)))])
    ];
  });
}
