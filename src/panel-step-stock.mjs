// Stock step of the side panel: which sellers of this cart or Wizard result were checked, what each
// has on the selected wants list and what that does to the total. Pure model + DOM + run control.
// Requests stay in the content script (extension/stock-sync-content.js); captures never move the
// flow, only the user's own click does (panel-steps.mjs).
import { computeSellerSavings, describeSellerSaving, headline } from './seller-savings.mjs?v=20261224g';
import { optimizeWithCandidates, SAVINGS_EPSILON } from './candidate-impact.mjs?v=20261224g';
import { normalizeSellerName } from './candidates.mjs?v=20261224g';
import { normalizeOfferKey } from './offer-groups.mjs?v=20261224g';
import { buildSellerStockPlan, deriveSellerStockSource, reusableCapture, SELLER_STOCK_CAPTURE_TTL_MS } from './seller-stock-sync.mjs?v=20261224g';
import { SELLER_STOCK_SYNC_PROGRESS_MESSAGE, sellerStockChannelError } from './host.mjs?v=20261224g';
import { CAPTURES_KEY } from './page-captures.mjs?v=20261224g';
import { alertBox, badge, button, count, disclosure, el, mountView, panelMoney } from './panel-view.mjs?v=20261224g';

const nameKey = normalizeSellerName;
const LOCK_POLL_MS = 10_000;

export function isCardmarketUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /(^|\.)cardmarket\.com$/i.test(url.hostname);
  } catch { return false; }
}

// ── one run ───────────────────────────────────────────────────────────────────────────────
// run: { active, adopted, reached, runId, tabId, wantsListId, targets, current, outcomes, savedCount, last, cancelling, ended }
export function reduceStockRun(run, event) {
  if (event.type === 'start') {
    const targets = event.targets || [];
    return {
      active: true, adopted: event.adopted === true, reached: false, runId: event.runId, tabId: event.tabId ?? null,
      wantsListId: String(event.wantsListId || ''), targets: targets.map(target => target.sellerName),
      // An adopted run says which seller it is reading with its next message.
      current: targets.length ? { name: targets[0].sellerName, page: 0, pages: 0 } : null,
      outcomes: {}, savedCount: event.savedCount || 0, last: '', cancelling: false, ended: null
    };
  }
  if (!run?.active) return run;
  if (event.type === 'cancel') return { ...run, cancelling: true };
  if (event.type === 'finish') return finishRun(run, event.result || {});
  const progress = event.progress || {};
  if (progress.phase === 'finished') return finishRun({ ...run, reached: true }, progress);
  const next = { ...run, reached: true };
  if (progress.phase === 'waiting') next.current = { name: progress.sellerName, page: 0, pages: 0 };
  else if (progress.phase === 'page' || progress.phase === 'waiting-page') {
    next.current = { name: progress.sellerName, page: Number(progress.page) || 0, pages: Number(progress.sellerPages) || 0 };
  } else if (progress.phase === 'seller-complete') {
    const savedCount = Number(progress.savedSellerCount) || 0;
    next.last = nameKey(progress.sellerName);
    // An adopted run may have saved sellers before the panel started to listen.
    const saved = savedCount > run.savedCount;
    next.outcomes = { ...run.outcomes, [next.last]: { saved, reason: progress.stoppedReason || '' } };
    next.savedCount = Math.max(run.savedCount, savedCount);
    next.current = null;
  }
  return next;
}

function finishRun(run, result) {
  const cancelled = result.cancelled === true;
  const outcomes = { ...run.outcomes };
  // The page that was being read when the user stopped is not a failure of that seller.
  if (cancelled && run.last && !outcomes[run.last]?.saved) delete outcomes[run.last];
  for (const name of result.rejectedTargets || []) outcomes[nameKey(name)] = { saved: false, reason: 'KAIKATA could not build a safe address for this seller.' };
  return {
    ...run, active: false, cancelling: false, current: null, outcomes,
    ended: { cancelled, reason: String(result.stoppedReason || ''), error: String(result.error || ''), started: run.reached || !result.error }
  };
}

// ── what the stock does to the plan ───────────────────────────────────────────────────────
const captureSignature = capture => [nameKey(capture.sellerName), capture.capturedAt, capture.wantsListId, capture.offers?.length, capture.sellerCountry, capture.shippingCostOverride].join('|');
const offerId = (sellerName, idArticle) => `${nameKey(sellerName)}|${idArticle}`;
const candidateIds = result => new Set((result?.selectedOffers || []).filter(offer => offer.source === 'candidate').map(offer => offerId(offer.sellerName, offer.articleId)));
const cardKey = name => normalizeOfferKey(String(name || ''));

// Compares one capture per tick, so drawing never waits, and keeps every result until the cart,
// the demand or the capture changes. read() → { parsed, key, offerGroups(), unresolved }; merge and
// optimize are the app's own, so the numbers here are the plan's numbers.
export function createStockComparer({ read, merge, optimize, planCaptures = captures => captures, defer = work => setTimeout(work, 0), onChange = () => {} }) {
  let context = null, wanted = [], scheduled = false;

  function currentContext() {
    const { parsed, key, offerGroups, unresolved } = read();
    if (!context || context.parsed !== parsed || context.key !== key) {
      context = { parsed, key, unresolved, groups: null, offerGroups, merged: new Map(), results: new WeakMap(), entries: new Map(), full: new Map() };
    }
    return context;
  }
  const cartOf = ctx => ({ sellers: ctx.parsed?.sellers || [], offerGroups: ctx.groups ||= ctx.offerGroups() });
  function mergeFor(ctx, captures) {
    const signature = captures.map(captureSignature).join(';');
    if (!ctx.merged.has(signature)) ctx.merged.set(signature, merge(ctx.parsed.sellers, cartOf(ctx).offerGroups, captures));
    return ctx.merged.get(signature);
  }
  // Wizard results are scored with and without the estimated trustee fee.
  function optimizeOnce(ctx, sellers, groups) {
    const kind = sellers.some(seller => seller?.trusteeUnknown === true) ? 'plain' : 'known';
    if (!ctx.results.has(groups)) ctx.results.set(groups, {});
    return ctx.results.get(groups)[kind] ||= optimize(sellers, groups);
  }
  const savings = (ctx, captures) => computeSellerSavings({
    cart: cartOf(ctx), captures, mergeFor: subset => mergeFor(ctx, subset), optimize: (sellers, groups) => optimizeOnce(ctx, sellers, groups)
  });

  function compareCapture(ctx, capture) {
    const inCart = new Set((ctx.parsed.sellers || []).flatMap(seller => (seller.items || []).map(item => cardKey(item.cardName))));
    const offers = (capture.offers || []).map(offer => {
      const { stats } = merge(ctx.parsed.sellers, cartOf(ctx).offerGroups, [{ ...capture, offers: [offer] }]);
      if (stats.unreadable) return 'unreadable';
      if (stats.notInCart) return inCart.has(cardKey(offer.cardName)) ? 'not-compared' : 'not-in-cart';
      if (stats.alreadyInCart) return 'in-cart';
      if (stats.otherPrinting) return 'other-printing';
      if (stats.otherCopy) return 'other-copy';
      return stats.excludedByDemand || stats.excludedByPreference ? 'settings' : 'compared';
    });
    const { rows: [row], fullResult } = savings(ctx, [capture]);
    return { row, offers, alone: candidateIds(fullResult) };
  }
  function compareAll(ctx, captures) {
    const { rows, planSaving, estimate } = savings(ctx, captures);
    // What the plan will really use: the same comparison the Plan step runs, with the other Wizard results.
    const all = planCaptures(captures);
    const { impact, result } = optimizeWithCandidates({
      cart: cartOf(ctx), captures: all, merged: mergeFor(ctx, all), optimize: (sellers, groups) => optimizeOnce(ctx, sellers, groups)
    });
    return { rows, planSaving, estimate, used: impact.state === 'improved' ? candidateIds(result) : new Set() };
  }
  const guarded = (work, fallback) => {
    try { return work(); } catch (error) { console.warn('[KAIKATA] Could not compare seller stock.', error); return fallback; }
  };
  const allSignature = () => wanted.map(captureSignature).join(';');

  function step() {
    scheduled = false;
    const ctx = currentContext();
    const next = wanted.find(capture => !ctx.entries.has(captureSignature(capture)));
    if (next) ctx.entries.set(captureSignature(next), guarded(() => compareCapture(ctx, next), { failed: true }));
    else if (wanted.length && !ctx.full.has(allSignature())) {
      ctx.full.clear();
      ctx.full.set(allSignature(), guarded(() => compareAll(ctx, wanted), { failed: true, rows: [], planSaving: null, used: new Set() }));
    } else return;
    onChange();
  }

  function update(captures = []) {
    wanted = captures;
    const ctx = currentContext();
    if (ctx.unresolved || !ctx.parsed?.sellers?.length) return { entries: new Map(), full: null, blocked: true };
    const full = ctx.full.get(allSignature()) || null;
    if (wanted.length && !full && !scheduled) { scheduled = true; defer(step); }
    return {
      entries: new Map(wanted.filter(capture => ctx.entries.has(captureSignature(capture))).map(capture => [nameKey(capture.sellerName), ctx.entries.get(captureSignature(capture))])),
      full, blocked: false
    };
  }
  return { update };
}

// ── model ─────────────────────────────────────────────────────────────────────────────────
const LABELS = {
  used: ['Used in the plan', 'success'], 'in-cart': ['Already in your cart', 'info'], none: ["Doesn't lower your total", 'muted'],
  settings: ["Doesn't match your list settings", 'warning'], 'not-in-cart': ['Not in your cart', 'muted'],
  'other-printing': ['No exact printing match', 'muted'], 'other-copy': ["Not the Wizard's language or condition", 'muted'], unreadable: ['Price or quantity not read', 'warning'],
  'not-compared': ['Not compared', 'warning'], 'not-needed': ['Not needed in the plan', 'muted'], pending: ['Comparing…', 'muted']
};

function offerLabel(kind, id, entry, full) {
  if (!kind) return 'pending';
  // More copies of an article that is already in the cart.
  if (kind === 'in-cart' && full?.used.has(id)) return 'used';
  if (kind !== 'compared') return kind;
  if (full?.used.has(id)) return 'used';
  if (entry.row.saving === null || full?.failed) return 'not-compared';
  if (entry.row.saving <= SAVINGS_EPSILON || !entry.alone.has(id)) return full ? 'none' : 'pending';
  return full ? 'not-needed' : 'pending';
}

function describeStock(capture, { comparison, planNames, wizard }) {
  const offers = capture.offers || [], key = nameKey(capture.sellerName);
  const usable = !planNames || planNames.has(key);
  const entry = usable ? comparison?.entries?.get(key) : null, full = comparison?.full || null;
  const kinds = offers.map((offer, index) => !usable || comparison?.blocked || entry?.failed ? 'not-compared'
    : offerLabel(entry?.offers[index], offerId(capture.sellerName, offer.idArticle), entry, full));
  const shown = offers.map((offer, index) => ({
    key: String(offer.idArticle), name: String(offer.cardName || ''),
    meta: [offer.expansion, offer.condition, offer.language, offer.foil && 'Foil', offer.signed === true && 'Signed', offer.altered === true && 'Altered'].filter(Boolean).join(' · '),
    price: panelMoney(offer.price), quantity: Number(offer.available) > 0 ? `${offer.available} available` : '',
    label: LABELS[kinds[index]][0], tone: LABELS[kinds[index]][1]
  }));
  const cards = new Set(offers.map(offer => cardKey(offer.cardName))).size;
  const stock = { summary: offers.length ? `${count(offers.length, 'offer')} for ${count(cards, 'card')} on your list` : 'Nothing from your list', outcome: '', amount: '', estimate: false, offers: shown };
  if (!offers.length) return stock;
  if (!usable) return { ...stock, outcome: 'Not used: read for another wants list' };
  if (comparison?.blocked) return { ...stock, outcome: 'Not compared yet: some card details are missing' };
  if (!entry) return { ...stock, outcome: comparison ? 'Comparing with your cart…' : '' };
  const saves = entry.row?.saving > SAVINGS_EPSILON;
  if (entry.failed || (!saves && kinds.includes('not-compared') && entry.row.saving !== null)) {
    return { ...stock, outcome: `KAIKATA could not compare these offers with your ${wizard ? 'Wizard result' : 'cart'}` };
  }
  const estimate = entry.row.estimate === true;
  if (saves) { const { amount, detail } = describeSellerSaving(entry.row); return { ...stock, amount, outcome: detail, estimate }; }
  return { ...stock, estimate, outcome: entry.row.saving === null ? describeSellerSaving(entry.row).detail : "Doesn't lower your total" };
}

const EMPTY_STOCK = { summary: '', outcome: '', amount: '', estimate: false, offers: [] };

export function stockStepModel({
  parsed = null, wantsListId = '', captures = [], planNames = null, comparison = null, run = null, activePage = {}, excludedNote = '',
  storageError = '', notice = '', manual = null, editable = true, now = Date.now()
} = {}) {
  const sellers = parsed?.sellers || [];
  const wizard = /wizard/i.test(String(parsed?.source || ''));
  const source = deriveSellerStockSource({ parsedSellers: sellers, parsedSource: parsed?.source });
  const plan = buildSellerStockPlan({ sellers: source.sellers, source: source.source, wantsListId, captures, now });
  const listId = plan.wantsListId;
  // A finished run of another list says nothing about this one.
  const shownRun = run && (run.active || !run.wantsListId || run.wantsListId === listId) ? run : null;
  const running = shownRun?.active === true, ended = shownRun?.ended || null, stopped = ended?.started ? ended : null;
  const byName = new Map(captures.map(capture => [nameKey(capture.sellerName), capture]));
  const readable = new Set(source.sellers.map(seller => nameKey(seller.sellerName)));
  const sameList = capture => Boolean(listId) && String(capture?.wantsListId || '') === listId;
  const context = { comparison, planNames, wizard };

  const rows = [], seen = new Set();
  for (const seller of sellers) {
    const name = String(seller.sellerName || '').trim(), key = nameKey(name);
    const row = { key: `${key || 'unnamed'}-${rows.length}`, name: name || 'Unnamed seller', status: 'waiting', detail: '', ...EMPTY_STOCK };
    if (!readable.has(key)) { rows.push({ ...row, status: 'skipped', detail: 'This seller’s name could not be read.' }); continue; }
    if (seen.has(key)) continue;
    seen.add(key);
    const capture = sameList(byName.get(key)) ? byName.get(key) : null;
    const age = now - Date.parse(capture?.capturedAt || ''), fresh = age >= 0 && age <= SELLER_STOCK_CAPTURE_TTL_MS;
    const outcome = shownRun?.outcomes[key];
    if (running && shownRun.current && nameKey(shownRun.current.name) === key) {
      const { page, pages } = shownRun.current;
      row.status = 'reading';
      row.detail = `Reading page ${pages ? Math.min(page + 1, pages) : page + 1}${pages ? ` of ${pages}` : ''}`;
    } else if (listId && reusableCapture(capture, listId, now)) {
      Object.assign(row, { status: 'checked' }, describeStock(capture, context));
    } else if (capture && fresh) {
      const mine = stopped?.cancelled && shownRun.last === key;
      Object.assign(row, { status: 'partial' }, capture.offers?.length ? describeStock(capture, context) : EMPTY_STOCK,
        { detail: mine ? 'You stopped the check before its last page.' : capture.stoppedReason || 'Some of its pages were not read.' });
    } else if (outcome && !outcome.saved) {
      Object.assign(row, { status: 'failed', detail: outcome.reason || 'The page could not be read.' });
    } else if (stopped && (shownRun.adopted || shownRun.targets.some(target => nameKey(target) === key))) {
      Object.assign(row, { status: 'skipped', detail: stopped.cancelled ? 'You stopped the check.' : 'The check stopped before this seller.' });
    } else if (capture) row.detail = 'Last checked more than 24 hours ago.';
    rows.push(row);
  }

  const total = rows.length, checked = rows.filter(row => row.status === 'checked').length;
  const remaining = readable.size - checked, open = total - checked;
  const title = `${checked} of ${count(total, 'seller')} checked`;
  // Only stock the plan can use: from sellers outside this cart, or read for another list.
  const others = captures.filter(capture => !readable.has(nameKey(capture.sellerName)) || !sameList(capture)).map(capture => ({
    key: `other-${nameKey(capture.sellerName)}`, name: capture.sellerName, status: 'other',
    detail: readable.has(nameKey(capture.sellerName)) ? 'Read for another wants list.' : `Not in this ${wizard ? 'Wizard result' : 'cart'}.`,
    ...describeStock(capture, context)
  }));

  const pageOk = isCardmarketUrl(activePage.url);
  const blockedNote = !listId ? 'Read your wants list in the Lists step first' : !readable.size ? 'No seller names to check' : !pageOk ? 'Open any Cardmarket tab first' : '';
  const checkLabel = checked ? `Check the remaining ${count(remaining, 'seller')}` : stopped ? `Check the remaining ${count(remaining, 'seller')}` : 'Check seller stock';
  const openNote = open ? `${count(open, 'seller')} not ${rows.some(row => row.status === 'partial') ? 'fully ' : ''}checked` : '';
  const prepare = { label: 'Prepare buying plan →', action: 'finish-sync', disabled: false, note: openNote, noteAbove: Boolean(openNote) };
  const outline = (action, label, disabled = false) => ({ action, label, style: 'btn btn-outline', disabled });
  let primary, actions = [];
  if (running) {
    primary = { label: shownRun.cancelling ? 'Stopping…' : 'Stop', action: 'cancel-stock', disabled: shownRun.cancelling, note: '', noteAbove: false };
  } else if (stopped || (readable.size && !remaining)) {
    primary = prepare;
    if (remaining) actions.push(outline('check-stock', checkLabel, Boolean(blockedNote)));
  } else {
    primary = { label: checkLabel, action: 'check-stock', disabled: Boolean(blockedNote), note: blockedNote || (checked ? openNote : ''), noteAbove: !blockedNote && checked > 0 };
    if (captures.length) actions.push(outline('finish-sync', 'Prepare buying plan →'));
    actions.push({ action: 'skip-sync', label: 'Skip, plan with the cart only', style: 'link-btn', disabled: false });
  }
  if (!running && activePage.type === 'seller-offers' && /[?&]idWantslist=\d+/i.test(activePage.url || '')) {
    actions.push(outline('capture-full', "Load this seller's stock", manual?.busy === true), outline('capture-page', 'Capture this page only', manual?.busy === true));
  }

  const alerts = [];
  if (storageError) alerts.push({ tone: 'danger', strong: '', text: storageError });
  if (notice) alerts.push({ tone: 'danger', strong: '', text: notice });
  if (ended?.error) alerts.push({ tone: 'danger', strong: '', text: ended.error });
  else if (ended?.cancelled) alerts.push({ tone: 'info', strong: 'You stopped the check.', text: 'Everything read so far is kept.' });
  else if (ended?.reason) alerts.push({ tone: 'warning', strong: 'The check stopped early.', text: `${ended.reason} Everything read so far is kept.` });
  const saving = running ? null : savingAlert(comparison?.full, [...rows, ...others], remaining);
  if (saving) alerts.push(saving);
  if (manual?.message) alerts.push({ tone: 'info', strong: '', text: manual.message });

  const hints = !running && remaining && !blockedNote && !stopped
    ? [`Reads your sellers' pages one at a time: up to ${plan.pageBudget} pages, ${plan.estimatedDuration} plus loading.`,
      'Keep this Cardmarket tab open and use another one meanwhile. The check stops at once if Cardmarket asks you to log in or slow down.'] : [];
  if (excludedNote) hints.push(excludedNote);
  const current = running && shownRun.current?.name;
  return {
    title, checked, total, remaining, running, rows, others, alerts, hints, primary, editable, targets: plan.targets, plan,
    actions: editable ? actions : [],
    live: `${current ? `Reading ${current}. ` : ended ? 'Check ended. ' : ''}${title}.`
  };
}

function savingAlert(full, rows, remaining) {
  if (!full || full.failed || !full.rows.length) return null;
  const text = headline(full.rows, full.planSaving);
  if (!text) return null;
  if (full.planSaving > SAVINGS_EPSILON) {
    const [, strong, rest] = text.match(/^(.*?\d\.\d\d(?: \(estimate\))?\.)\s*(.*)$/) || [null, '', text];
    return { tone: 'success', strong, text: rest };
  }
  if (rows.some(row => row.offers.some(offer => offer.label === LABELS['not-compared'][0]))) return null;
  return { tone: 'info', strong: '', text: remaining ? 'The stock checked so far does not lower your total.' : text };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
// Icon and word for every state, so none depends on color.
const STATES = { waiting: ['muted', '○', 'Waiting'], reading: ['info', '↻', 'Reading'], checked: ['success', '✓', 'Checked'], partial: ['warning', '!', 'Partly read'], failed: ['danger', '✕', 'Failed'], skipped: ['muted', '–', 'Skipped'], other: ['muted', '+', 'Extra'] };
function stateBadge(status) {
  const [tone, glyph, text] = STATES[status];
  const node = badge(tone, '', text);
  node.children[0].textContent = glyph;
  return node;
}

function buildRow(row) {
  const lines = [row.detail, row.summary].filter(Boolean).map(text => el('span', 'p-hint', text));
  const outcome = row.outcome && el('span', 'stock-outcome',
    row.amount && el('strong', 'stock-amount', row.amount), row.amount && ' ', row.outcome,
    row.estimate && ' ', row.estimate && badge('info', 'info', 'Estimate'));
  const head = el('span', 'stock-head', el('span', 'stock-name', row.name), stateBadge(row.status));
  const text = el('span', 'stock-text', head, ...lines, outcome);
  if (!row.offers.length) return [text];
  return [disclosure(`stock-${row.key}`, false, [text], row.offers.map(offer => el('div', 'stock-offer',
    el('span', 'p-min', el('span', 'stock-card', offer.name), el('span', 'p-hint', offer.meta)),
    el('span', 'stock-price', offer.price, el('span', 'p-hint', offer.quantity)),
    badge(offer.tone, '', offer.label))))];
}

const skeletons = new WeakMap();
function skeletonOf(root) {
  if (skeletons.has(root)) return skeletons.get(root);
  const part = (className, tag = 'div') => el(tag, className);
  const parts = { alerts: part('p-stack'), title: part('p-title', 'h3'), bar: part('progress'), hints: part('p-stack'), list: part('list stock-list'), others: part('p-stack'), actions: part('p-stack stock-actions'), live: part('sr-only', 'p'), activeRow: '' };
  parts.fill = el('span');
  parts.bar.append(parts.fill);
  parts.bar.setAttribute('role', 'progressbar');
  parts.bar.setAttribute('aria-label', 'Sellers checked');
  parts.bar.setAttribute('aria-valuemin', '0');
  parts.list.setAttribute('role', 'list');
  parts.live.setAttribute('role', 'status');
  parts.live.setAttribute('aria-live', 'polite');
  root.replaceChildren(parts.alerts, el('div', 'stock-progress', parts.title, parts.bar), parts.hints, parts.list, parts.others, parts.actions, parts.live);
  skeletons.set(root, parts);
  return parts;
}

export function drawStockStep(root, model, run) {
  const parts = skeletonOf(root);
  mountView(parts.alerts, model.alerts, alerts => alerts.map(alert => {
    const node = alertBox(alert.tone, alert.strong, alert.text);
    // The live region speaks for the step; only errors interrupt.
    if (alert.tone !== 'danger') node.removeAttribute('role');
    return node;
  }));
  if (parts.title.textContent !== model.title) parts.title.textContent = model.title;
  parts.bar.setAttribute('aria-valuenow', String(model.checked));
  parts.bar.setAttribute('aria-valuemax', String(model.total));
  parts.bar.setAttribute('aria-valuetext', model.title);
  parts.fill.style.width = `${model.total ? (model.checked / model.total) * 100 : 0}%`;
  mountView(parts.hints, model.hints, hints => hints.map(text => el('p', 'p-hint', text)));

  if (parts.list.children.length !== model.rows.length) {
    parts.list.replaceChildren(...model.rows.map(() => {
      const node = el('div', 'stock-row');
      node.setAttribute('role', 'listitem');
      return node;
    }));
  }
  parts.list.dataset.running = String(model.running);
  model.rows.forEach((row, index) => {
    const node = parts.list.children[index];
    node.dataset.state = row.status;
    if (row.status === 'reading') node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current');
    mountView(node, row, buildRow);
  });
  const active = model.rows.findIndex(row => row.status === 'reading');
  if (active >= 0 && parts.activeRow !== model.rows[active].key) scrollInside(parts.list, parts.list.children[active]);
  parts.activeRow = active >= 0 ? model.rows[active].key : '';

  mountView(parts.others, model.others, others => others.length ? [
    el('h3', 'p-title', 'Other saved stock'),
    el('p', 'p-hint', 'Not counted above. The plan can still use it.'),
    el('div', 'list', ...others.map(row => el('div', 'stock-row', ...buildRow(row))))] : []);
  mountView(parts.actions, model.actions, actions => actions.map(action =>
    Object.assign(button(action.style, action.label, () => run(action.action), `stock-${action.action}`), { disabled: action.disabled })));
  if (parts.live.textContent !== model.live) parts.live.textContent = model.live;
}

// Moves the list, never the page.
function scrollInside(list, row) {
  const bottom = row.offsetTop + row.offsetHeight;
  if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

// ── control ───────────────────────────────────────────────────────────────────────────────
// read() → { parsed, captures (what the plan uses), activePage, … }; the rest of the model's input
// lives here. dispatchFlow is only called for the user's own clicks.
export function createStockStep({
  host, read, dispatchFlow, redraw, comparer,
  onProgress = listener => globalThis.chrome?.runtime?.onMessage?.addListener?.(listener)
}) {
  let run = null, runParsed = null, wantsListId = '', listCaptures = [], notice = '', manual = null, starting = false, sequence = 0, poll = null, refreshing = null, again = false;

  function apply(event) {
    run = reduceStockRun(run, event);
    clearInterval(poll); poll = null;
    if (run?.active && run.adopted) {
      // A closed tab cannot say goodbye: its lock just goes stale.
      poll = setInterval(() => { void followLock(); }, LOCK_POLL_MS);
      poll.unref?.();
    }
  }

  // Follows a run this panel did not start (reopened panel, another tab) while its lock lives.
  async function followLock() {
    const lock = await host.getSellerStockSyncLock?.() || null;
    if (run?.active && !run.adopted) return; // our own run ends with the tab's answer
    if (lock?.runId) {
      // Also right after a run: the tab answers before it releases its lock.
      if (run?.runId === String(lock.runId)) return;
      apply({ type: 'start', adopted: true, runId: String(lock.runId), tabId: lock.tabId, wantsListId: '', targets: [] });
      runParsed = read().parsed;
    } else if (run?.active) { run = null; apply({ type: 'lost' }); } else return;
    redraw();
  }

  // The selected list and what is saved for it, also when the cart was built from another list.
  function refresh() {
    if (refreshing) { again = true; return refreshing; }
    refreshing = (async () => {
      do {
        again = false;
        try { wantsListId = String((await host.storage.get(CAPTURES_KEY))?.[CAPTURES_KEY]?.selectedListId || ''); } catch { /* Lists reports storage errors. */ }
        try {
          const response = wantsListId && await host.getCandidates?.({ wantsListIds: [wantsListId] });
          listCaptures = response?.ok ? response.sellers || [] : [];
        } catch { listCaptures = []; }
      } while (again);
    })().finally(() => { refreshing = null; redraw(); });
    return refreshing;
  }

  function model(editable = true) {
    const { captures = [], ...input } = read();
    const known = new Set(captures.map(capture => nameKey(capture.sellerName)));
    // A finished run belongs to the cart it was started for.
    const shown = run && (run.active || runParsed === input.parsed) ? run : null;
    return stockStepModel({
      ...input, wantsListId, run: shown, notice, manual, editable, planNames: known,
      captures: [...captures, ...listCaptures.filter(capture => !known.has(nameKey(capture.sellerName)) && !capture.stale)],
      comparison: comparer.update(captures)
    });
  }

  async function check() {
    if (starting || run?.active) return;
    starting = true; notice = ''; manual = null;
    try {
      await refresh();
      const page = await host.getActivePage();
      const { plan } = model();
      if (!isCardmarketUrl(page?.url)) { notice = 'Open any Cardmarket tab, then check seller stock.'; return; }
      if (!plan.canRun) { notice = plan.wantsListId ? 'Every seller is already checked.' : 'Read your wants list in the Lists step first.'; return; }
      const runId = `stock-${Date.now()}-${++sequence}`;
      runParsed = read().parsed;
      apply({ type: 'start', runId, tabId: page.tabId, wantsListId: plan.wantsListId, targets: plan.targets });
      dispatchFlow({ type: 'restart-sync' });
      redraw();
      const lost = () => ({ ok: false, error: sellerStockChannelError({ reached: run.reached, savedSellerCount: run.savedCount }) });
      let result;
      try {
        result = await host.runSellerStockSync({ page, runId, targets: plan.targets, maxPages: plan.pageBudget });
        if (!result || result.code === 'no-script') result = lost();
      } catch { result = lost(); }
      if (run?.runId === runId) apply({ type: 'finish', result });
    } finally {
      starting = false;
      redraw();
    }
    await refresh();
    await followLock();
  }

  async function cancel() {
    if (!run?.active || run.cancelling) return;
    const { runId, tabId } = run;
    apply({ type: 'cancel' }); redraw();
    const answer = await host.cancelSellerStockSync({ tabId, runId });
    if (!answer?.ok && run?.runId === runId && run.active) {
      apply({ type: 'finish', result: { error: 'The Cardmarket tab of this check no longer answers. Everything saved so far is kept.' } });
      redraw();
    }
  }

  async function capture(mode) {
    if (manual?.busy || run?.active) return;
    manual = { busy: true, message: mode === 'full' ? 'Loading seller stock…' : 'Reading this page…' }; notice = ''; redraw();
    let result;
    try { result = await host.captureActiveSellerStock(mode); } catch (error) { result = { ok: false, error: error.message }; }
    manual = { busy: false, message: result?.ok ? `Loaded ${count(result.offerCount || 0, 'offer')} from ${result.sellerName}.${result.stoppedReason ? ` ${result.stoppedReason}` : ''}` : '' };
    if (!result?.ok) notice = result?.error || 'Could not read seller stock.';
    await refresh();
  }

  const actions = {
    'check-stock': check, 'cancel-stock': cancel,
    'capture-full': () => capture('full'), 'capture-page': () => capture('page'),
    'finish-sync': () => dispatchFlow({ type: 'finish-sync' }), 'skip-sync': () => dispatchFlow({ type: 'skip-sync' })
  };

  return {
    model, refresh,
    run: action => actions[action]?.(),
    pageChanged() { if (notice || manual?.message) { notice = ''; manual = manual?.busy ? manual : null; } },
    async init() {
      await followLock(); // before listening, so a reopened panel recognizes its run's messages
      onProgress(message => {
        if (message?.type !== SELLER_STOCK_SYNC_PROGRESS_MESSAGE || !run?.active || message.runId !== run.runId) return false;
        apply({ type: 'progress', progress: message.progress });
        if (message.progress?.phase === 'seller-complete' || message.progress?.phase === 'finished') void refresh();
        redraw();
        return false;
      });
      host.onSellerStockSyncLockChanged?.(() => { void followLock(); });
      await refresh();
    }
  };
}
