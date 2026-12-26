// The seller check of the Plan screen: which sellers were read, for this cart or Wizard result, and
// the run itself. Pure model + its status line + run control. What the stock does to the plan is
// panel-step-plan.mjs. Requests stay in the content script (extension/stock-sync-content.js).
import { normalizeSellerName } from './candidates.mjs?v=20261228a2';
import { buildSellerStockPlan, deriveSellerStockSource, readToTheEnd, reusableCapture, SELLER_STOCK_CAPTURE_TTL_MS } from './seller-stock-sync.mjs?v=20261228a2';
import { SELLER_STOCK_SYNC_PROGRESS_MESSAGE, sellerStockChannelError } from './host.mjs?v=20261228a2';
import { CAPTURES_KEY, captureAge } from './page-captures.mjs?v=20261228a2';
import { svgIcon } from './panel-icons.mjs?v=20261228a2';
import { announce } from './panel-a11y.mjs';
import { button, cardmarketUrl, count, el, icon, mountView, linkedAlert, pageLink, refusedLink } from './panel-view.mjs?v=20261228a2';

const nameKey = normalizeSellerName;
const LOCK_POLL_MS = 10_000;
const EARLIER_MS = 10 * 60_000; // without a run in memory (a reload), stock older than this was read earlier

export function isCardmarketUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /(^|\.)cardmarket\.com$/i.test(url.hostname);
  } catch { return false; }
}

// ── one run ───────────────────────────────────────────────────────────────────────────────
// run: { active, adopted, reached, startedAt, runId, tabId, wantsListId, targets, current, outcomes, savedCount, last, cancelling, ended }
export function reduceStockRun(run, event) {
  if (event.type === 'start') {
    const targets = event.targets || [];
    return {
      active: true, adopted: event.adopted === true, reached: false, startedAt: event.startedAt ?? Date.now(), runId: event.runId, tabId: event.tabId ?? null,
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
    // A seller that is read on later in the same run stays saved.
    next.outcomes = { ...run.outcomes, [next.last]: { saved: saved || run.outcomes[next.last]?.saved === true, reason: progress.stoppedReason || '' } };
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
    ended: { cancelled, reason: String(result.stoppedReason || ''), error: String(result.error || ''), refused: result.refused || null, started: run.reached || !result.error }
  };
}

// ── model ─────────────────────────────────────────────────────────────────────────────────
// "1 to 3 min" from the waiting times of the stock plan (seller-stock-sync.mjs); loading comes on top.
export function minutes({ minWaitSeconds, maxWaitSeconds }) {
  const low = Math.max(1, Math.ceil(minWaitSeconds / 60)), high = Math.max(low, Math.ceil(maxWaitSeconds / 60));
  return low === high ? `about ${low} min` : `about ${low} to ${high} min`;
}
const agoText = (capturedAt, now) => captureAge({ capturedAt }, now).text;

// Reading this seller again would not help, or not before the user changed something on the page.
const staysPartial = (capture, now) => capture.filtered === true || readToTheEnd(capture, capture.wantsListId, now);

// phase: "before", "done" or "skipped" (checkPhase in panel-steps.mjs). planNames: the sellers whose
// stock the plan can use. One count covers every seller of this cart or Wizard result and every other
// seller whose stock is used, so the check and the plan never name two different numbers.
export function stockStepModel({
  parsed = null, phase = 'before', wantsListId = '', captures = [], planNames = null, run = null, ending = false, activePage = {}, excludedNote = '',
  storageError = '', notice = '', manual = null, topSellers = null, reading = false, editable = true, now = Date.now()
} = {}) {
  const sellers = parsed?.sellers || [];
  const source = deriveSellerStockSource({ parsedSellers: sellers, parsedSource: parsed?.source });
  const plan = buildSellerStockPlan({ sellers: source.sellers, source: source.source, wantsListId, captures, now });
  const listId = plan.wantsListId;
  // A finished run of another list says nothing about this one.
  const shownRun = run && (run.active || !run.wantsListId || run.wantsListId === listId) ? run : null;
  const running = shownRun?.active === true, ended = shownRun?.ended || null, stopped = ended?.started ? ended : null;
  const byName = new Map(captures.map(capture => [nameKey(capture.sellerName), capture]));
  const readable = new Set(source.sellers.map(seller => nameKey(seller.sellerName)));
  const usable = capture => (planNames ? planNames.has(nameKey(capture.sellerName)) : String(capture.wantsListId || '') === listId);
  const earlier = capture => Date.parse(capture.capturedAt) < (shownRun?.startedAt ?? now - EARLIER_MS);

  // status: waiting | reading | checked | partial | failed | skipped
  const rows = [], seen = new Set();
  for (const seller of sellers) {
    const name = String(seller.sellerName || '').trim(), key = nameKey(name);
    const row = { key: key || `unnamed-${rows.length}`, name: name || 'Unnamed seller', country: seller.sellerCountry || '', status: 'waiting', detail: '', age: '' };
    if (!readable.has(key)) { rows.push({ ...row, status: 'skipped', detail: 'This seller’s name could not be read.' }); continue; }
    if (seen.has(key)) continue;
    seen.add(key);
    const found = byName.get(key), capture = listId && String(found?.wantsListId || '') === listId ? found : null;
    const age = now - Date.parse(capture?.capturedAt || ''), fresh = age >= 0 && age <= SELLER_STOCK_CAPTURE_TTL_MS;
    const outcome = shownRun?.outcomes[key];
    if (capture && fresh) row.age = agoText(capture.capturedAt, now);
    if (running && shownRun.current && nameKey(shownRun.current.name) === key) {
      const { page, pages } = shownRun.current;
      row.status = 'reading';
      row.detail = `Reading page ${pages ? Math.min(page + 1, pages) : page + 1}${pages ? ` of ${pages}` : ''}`;
    } else if (listId && reusableCapture(capture, listId, now)) row.status = 'checked';
    else if (capture && fresh) {
      const mine = stopped?.cancelled && shownRun.last === key;
      Object.assign(row, { status: 'partial', detail: mine ? 'You stopped the check before its last page.' : capture.stoppedReason || 'Some of its pages were not read.', stays: staysPartial(capture, now) });
    } else if (outcome && !outcome.saved) Object.assign(row, { status: 'failed', detail: outcome.reason || 'The page could not be read.' });
    else if (stopped && (shownRun.adopted || shownRun.targets.some(target => nameKey(target) === key))) {
      Object.assign(row, { status: 'skipped', detail: stopped.cancelled ? 'Not read: you stopped the check.' : 'Not read: the check stopped before this seller.' });
    } else if (capture) row.detail = 'Last read more than 24 hours ago.';
    else if (found) row.detail = 'Read for another wants list.';
    rows.push(row);
  }
  for (const capture of captures) {
    const key = nameKey(capture.sellerName);
    if (readable.has(key) || !usable(capture)) continue;
    const complete = reusableCapture(capture, capture.wantsListId, now);
    rows.push({ key, name: capture.sellerName, country: capture.sellerCountry || '', outside: true, stays: !complete && staysPartial(capture, now), status: complete ? 'checked' : 'partial',
      detail: complete ? '' : capture.stoppedReason || 'Some of its pages were not read.', age: agoText(capture.capturedAt, now) });
  }

  // Sellers of this run beside the order, until their stock is saved.
  for (const name of running ? shownRun.targets : []) {
    const key = nameKey(name), row = rows.find(one => one.key === key), now = nameKey(shownRun.current?.name) === key;
    if (readable.has(key)) continue;
    if (row) { if (now) row.status = 'reading'; }
    else rows.push({ key, name, country: '', outside: true, status: now ? 'reading' : 'waiting', detail: '', age: '' });
  }

  const total = rows.length, checked = rows.filter(row => row.status === 'checked').length, remaining = plan.targets.length;
  const pageOk = isCardmarketUrl(activePage.url);
  const blocked = !listId ? 'Read your wants list on the Cart screen first' : !readable.size ? 'No seller names to check'
    : remaining && !pageOk ? 'Open any Cardmarket tab first' : '';
  const used = rows.filter(row => row.age).map(row => byName.get(row.key)).filter(earlier);
  const oldest = used.length ? agoText(used.reduce((old, capture) => (capture.capturedAt < old.capturedAt ? capture : old)).capturedAt, now).replace(/^Read /, '') : '';
  const note = !used.length ? '' : used.length === 1 ? `1 seller read ${oldest}` : `${used.length} sellers read earlier, the oldest ${oldest}`;
  const again = (label, action = 'check-stock') => (editable ? { action, label, disabled: Boolean(blocked), title: blocked } : null);
  let status = null;
  if (running) {
    status = { kind: 'running', name: shownRun.current?.name || '', text: `${checked} of ${total} read`, note: '', percent: total ? Math.round((checked / total) * 100) : 0,
      action: { action: 'cancel-stock', label: shownRun.cancelling ? 'Stopping…' : 'Stop', disabled: shownRun.cancelling, title: '' } };
  } else if (phase === 'skipped') status = { kind: 'none', text: 'Seller pages not used', note: '', action: again('Look for better offers') };
  else if (phase === 'done') {
    // The order's own sellers and the others are counted apart, so nobody has to wonder which ones are meant.
    const own = rows.filter(row => !row.outside), others = rows.filter(row => row.outside), order = ` of your ${source.source || 'cart'}`;
    const line = (list, one, many, of) => {
      const done = list.filter(row => row.status === 'checked').length;
      return done === list.length ? { kind: 'ok', text: list.length === 1 ? `The ${one}${of} was read` : `All ${list.length} ${many}${of} read` }
        : { kind: 'warning', text: `${done} of ${count(list.length, one, many)}${of} fully read` };
    };
    status = {
      ...line(own, 'seller', 'sellers', order), note, extra: others.length ? line(others, 'extra seller', 'extra sellers', '') : null,
      stays: rows.filter(row => row.stays).map(({ name, detail }) => ({ name, detail })), action: remaining ? again(remaining === 1 ? 'Read the last one' : `Read the other ${remaining}`) : null
    };
  }

  // The footer before the check. With every seller read it goes on without a request.
  const start = running || ending || phase !== 'before' ? null : {
    primary: {
      label: 'Look for better offers', glyph: 'search', action: 'check-stock', disabled: Boolean(blocked),
      note: blocked || (!remaining ? `Uses what was read ${oldest || 'just now'}. Nothing is read again`
        : `Reads ${remaining < readable.size ? `${remaining} of your ${readable.size}` : readable.size === 1 ? 'your' : `your ${readable.size}`} sellers’ pages, ${minutes(plan)}`)
    },
    skip: { label: 'Skip, take it as it is', action: 'skip-sync', disabled: false }
  };
  const more = editable && !running && !ending && phase !== 'skipped' && listId && readable.size
    ? moreSellers({ topSellers, source, listId, captures, phase, remaining, activePage, pageOk, reading, now }) : null;
  const actions = [];
  if (editable && !running) {
    if (phase === 'before' && blocked && planNames?.size) actions.push({ action: 'finish-sync', label: 'Use the stock already read', disabled: false });
    if (activePage.type === 'seller-offers' && /[?&]idWantslist=\d+/i.test(activePage.url || '')) {
      for (const [action, label] of [['capture-full', "Load this seller's stock"], ['capture-page', 'Capture this page only']]) actions.push({ action, label, disabled: manual?.busy === true });
    }
  }

  const alerts = [];
  if (storageError) alerts.push({ tone: 'danger', strong: '', text: storageError });
  if (notice) alerts.push({ tone: 'danger', strong: '', text: notice });
  if (ended?.error) alerts.push({ tone: 'danger', strong: '', text: ended.error, link: refusedLink(ended.refused) });
  else if (ended?.cancelled) alerts.push({ tone: 'info', strong: 'You stopped the check.', text: 'The plan uses everything read so far.' });
  else if (ended?.reason) alerts.push({ tone: 'warning', strong: 'The check stopped early.', text: `${ended.reason} The plan uses everything read so far.`, link: refusedLink(ended.refused) });
  if (manual?.message) alerts.push({ tone: 'info', strong: '', text: manual.message });

  const hints = [];
  const otherList = planNames ? captures.filter(capture => !planNames.has(nameKey(capture.sellerName))).length : 0;
  if (otherList) hints.push(`Stock of ${count(otherList, 'seller')} was read for another wants list and is not used.`);
  if (excludedNote) hints.push(excludedNote);
  const current = running && shownRun.current?.name;
  return {
    phase, running, ending, checked, total, remaining, sellers: rows, status, start, more, alerts, hints, actions, editable, targets: plan.targets, plan,
    live: running ? `${current ? `Reading ${current}. ` : ''}${status.text}.` : ended ? `Check ended. ${checked} of ${count(total, 'seller')} fully read.` : ''
  };
}

// The block "More sellers": the ones with the most cards of the list, read with whatever is still open of
// the order. The table has no prices, so it never promises a saving.
function moreSellers({ topSellers, source, listId, captures, phase, remaining, activePage, pageOk, reading, now }) {
  const title = 'More sellers', plan = buildSellerStockPlan({ sellers: [...source.sellers, ...(topSellers?.sellers || [])], source: source.source, wantsListId: listId, captures, now });
  const extra = plan.targets.length - remaining;
  if (extra > 0) {
    const own = remaining ? ` and ${remaining === 1 ? 'the open one' : `the ${remaining} open ones`} of your order` : '';
    return {
      title, plan, link: null,
      text: `${count(extra, 'seller')} with the most cards of your list${own}: up to ${plan.pageBudget} pages, ${minutes(plan)}. Prices are known only after reading.`,
      action: { action: 'check-more', label: phase === 'before' ? `Check ${extra} more too` : `Check ${extra} more`, disabled: !pageOk, title: pageOk ? '' : 'Open any Cardmarket tab first' }
    };
  }
  if (topSellers?.state === 'loaded') {
    return phase === 'done' && topSellers.found ? { title, plan, link: null, action: null, text: 'Every seller with the most cards of your list was read. Another Shopping Wizard run can name others.' } : null;
  }
  const here = activePage.type === 'wants-list' && new RegExp(`/Wants/${listId}(?:[/?#]|$)`, 'i').test(activePage.url || '');
  return {
    title, plan,
    text: `${topSellers?.state === 'old' ? 'The sellers with the most cards were read over 24 hours ago. ' : ''}On your wants list page, press “Load sellers with most cards” at the bottom. Then read ${here ? 'it' : 'the sellers'} here.`,
    link: here ? null : { label: 'Open list ↗', href: cardmarketUrl(`Wants/${listId}`, activePage.url) },
    action: here ? { action: 'read-sellers', label: reading ? 'Reading…' : 'Read sellers', disabled: reading, title: '' } : null
  };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
const GLYPHS = { ok: ['check', 'p-good'], warning: ['alert', 'mark-warn'], none: ['store', ''] };

const skeletons = new WeakMap();
function skeletonOf(root) {
  if (skeletons.has(root)) return skeletons.get(root);
  const parts = { shown: el('div', 'p-stack'), bar: el('div', 'progress'), fill: el('span'), live: el('p', 'sr-only') };
  parts.bar.append(parts.fill);
  parts.bar.setAttribute('role', 'progressbar');
  parts.bar.setAttribute('aria-label', 'Sellers read');
  parts.bar.setAttribute('aria-valuemin', '0');
  parts.live.setAttribute('role', 'status');
  parts.live.setAttribute('aria-live', 'polite');
  root.replaceChildren(parts.shown, parts.bar, parts.live);
  skeletons.set(root, parts);
  return parts;
}

// The status line of the check with its notes. The live region stays, so it speaks at every change.
export function drawStockStatus(root, model, run) {
  const parts = skeletonOf(root), { status } = model;
  parts.bar.hidden = status?.kind !== 'running';
  parts.bar.setAttribute('aria-valuenow', String(model.checked));
  parts.bar.setAttribute('aria-valuemax', String(model.total));
  parts.fill.style.width = `${status?.percent || 0}%`;
  if (parts.live.textContent !== model.live) parts.live.textContent = model.live;
  const { alerts, hints, actions } = model, more = model.more && { title: model.more.title, text: model.more.text, link: model.more.link, action: model.more.action };
  mountView(parts.shown, { status, alerts, hints, actions, more }, () => {
    const act = ({ action, label, disabled, title = '' }, className = 'link-btn') => Object.assign(button(className, label, () => run(action), `stock-${action}`), { disabled, title });
    const [glyph, tone] = GLYPHS[status?.kind] || [];
    const spinner = el('span', 'icon spin', svgIcon('loader'));
    spinner.setAttribute('aria-hidden', 'true');
    const mark = status && (status.kind === 'running' ? spinner : icon(glyph));
    if (tone) mark.className += ` ${tone}`;
    return [
      status && el('div', 'p-status', mark, status.name && el('span', 'p-check-name', status.name), el('span', status.name ? 'p-check-count' : 'p-min', status.text),
        status.action && act(status.action, 'link-btn p-end')),
      status?.extra && el('div', 'p-status', Object.assign(icon(GLYPHS[status.extra.kind][0]), { className: `icon ${GLYPHS[status.extra.kind][1]}` }), el('span', 'p-min', status.extra.text)),
      status?.note && el('p', 'p-hint', status.note),
      status?.stays?.length > 0 && el('div', 'p-hint p-stays', el('p', '', `${count(status.stays.length, 'seller')} could not be read completely. What was read is used:`),
        el('ul', '', ...status.stays.map(({ name, detail }) => el('li', '', el('b', '', name), ` ${detail}`)))),
      ...alerts.map(alert => {
        const node = linkedAlert(alert);
        if (alert.tone !== 'danger') { delete node.dataset.say; node.setAttribute('role', 'note'); } // the live region speaks; only errors interrupt
        return node;
      }),
      ...hints.map(text => el('p', 'p-hint', text)),
      more && el('div', 'p-option', el('span', '', el('h3', 'p-title', more.title), el('span', 'p-hint', more.text)),
        more.action ? act(more.action, 'btn btn-sm btn-outline') : more.link && pageLink('btn btn-sm btn-outline', more.link.label, more.link.href)),
      actions.length > 0 && el('div', 'p-row', ...actions.map(action => act(action, 'btn btn-sm btn-outline')))
    ];
  });
}

// ── control ───────────────────────────────────────────────────────────────────────────────
// read() → { parsed, phase, captures (what the plan uses), activePage, … }; the rest of the model's
// input lives here. When a run ends, `loadStock` brings its captures to the plan and the check is done.
export function createStockStep({
  host, read, dispatchFlow, redraw, loadStock = async () => {}, topSellers = () => null, readTopSellers = async () => '',
  onProgress = listener => globalThis.chrome?.runtime?.onMessage?.addListener?.(listener)
}) {
  let run = null, runParsed = null, wantsListId = '', listCaptures = [], notice = '', manual = null, starting = false, reading = false, sequence = 0, poll = null, refreshing = null, again = false, ending = false;
  // A run this panel only follows is about the saved cart, which may load after it.
  const ofCart = parsed => run?.adopted === true || runParsed === parsed;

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
    const live = await host.getSellerStockSyncLock?.() || null, lock = live?.kind === 'cards' ? null : live; // card pages: panel-step-cards.mjs
    if (run?.active && !run.adopted) return; // our own run ends with the tab's answer
    if (lock?.runId) {
      // Also right after a run: the tab answers before it releases its lock.
      if (run?.runId === String(lock.runId)) return;
      apply({ type: 'start', adopted: true, runId: String(lock.runId), tabId: lock.tabId, startedAt: Number(lock.startedAt) || Date.now(), wantsListId: '', targets: [] });
      runParsed = read().parsed;
    } else if (run?.active) { await endCheck(true); } else return;
    redraw();
  }

  // A run that ended, was stopped or lost its tab: the plan follows without another press. Not for
  // another cart, and not over a check that was already done or skipped.
  async function endCheck(lost = false) {
    const { parsed } = read(), mine = ofCart(parsed), followed = run?.adopted === true;
    if (lost) { run = null; apply({ type: 'lost' }); }
    if (!mine) return;
    ending = true;
    try { await Promise.all([refresh(), loadStock()]); } finally { ending = false; }
    const now = read();
    // Nobody can tell which sellers a followed run was for: it counts once one of this cart was read.
    if (now.parsed === parsed && now.phase === 'before' && !run?.active && (!followed || model().checked > 0)) dispatchFlow({ type: 'finish-sync' });
    else redraw();
  }

  // The selected list and what is saved for it, also when the cart was built from another list.
  function refresh() {
    if (refreshing) { again = true; return refreshing; }
    refreshing = (async () => {
      do {
        again = false;
        try { wantsListId = String((await host.storage.get(CAPTURES_KEY))?.[CAPTURES_KEY]?.selectedListId || ''); } catch { /* Cart reports storage errors. */ }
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
    const shown = run && (run.active || ofCart(input.parsed)) ? run : null;
    const all = [...captures, ...listCaptures.filter(capture => !known.has(nameKey(capture.sellerName)) && !capture.stale)];
    return stockStepModel({
      ...input, topSellers: topSellers(wantsListId, all), reading, ending, wantsListId, run: shown, notice, manual, editable, planNames: known,
      captures: all
    });
  }

  // more: also the sellers with the most cards of the list (moreSellers).
  // found: { sellers, pageBudget }, only these sellers from the card pages (panel-step-cards.mjs).
  async function check(more = false, found = null) {
    if (starting || run?.active) return;
    starting = true; notice = ''; manual = null;
    try {
      await refresh();
      const page = await host.getActivePage();
      const now = model(), before = read().phase;
      const plan = found ? buildSellerStockPlan({ ...found, wantsListId, captures: listCaptures }) : more && now.more ? now.more.plan : now.plan, { targets } = plan;
      if (found && !targets.length) return;
      if (plan.wantsListId && plan.sellerCount && !targets.length) { if (before !== 'done') dispatchFlow({ type: 'finish-sync' }); return; }
      if (!isCardmarketUrl(page?.url)) { notice = 'Open any Cardmarket tab, then look for better offers.'; return; }
      if (!plan.canRun) { notice = plan.wantsListId ? 'No seller names to check.' : 'Read your wants list on the Cart screen first.'; return; }
      const runId = `stock-${Date.now()}-${++sequence}`;
      runParsed = read().parsed;
      apply({ type: 'start', runId, tabId: page.tabId, wantsListId: plan.wantsListId, targets });
      dispatchFlow({ type: 'restart-sync' });
      redraw();
      const lost = () => ({ ok: false, error: sellerStockChannelError({ reached: run.reached, savedSellerCount: run.savedCount, url: page.url }) });
      let result;
      try {
        result = await host.runSellerStockSync({ page, runId, targets, maxPages: plan.pageBudget });
        if (!result || result.code === 'no-script') result = lost();
      } catch { result = lost(); }
      if (run?.runId === runId) {
        apply({ type: 'finish', result });
        // Nothing was read: back to where the user was.
        if (!run.ended.started && before !== 'before') dispatchFlow({ type: before === 'done' ? 'finish-sync' : 'skip-sync' });
        else if (run.ended.started) await endCheck();
      }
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
      apply({ type: 'finish', result: { error: 'The Cardmarket tab of this check no longer answers. Everything read so far is kept.' } });
      await endCheck();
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

  async function readSellers() {
    if (reading || run?.active) return;
    reading = true; notice = ''; manual = null; redraw();
    try {
      notice = await readTopSellers(wantsListId);
      if (!notice) announce(model().more?.text || 'Sellers read');
    } catch (error) { notice = error.message; }
    finally { reading = false; redraw(); }
  }

  const actions = {
    'check-stock': () => check(), 'check-more': () => check(true), 'read-sellers': readSellers, 'cancel-stock': cancel,
    'capture-full': () => capture('full'), 'capture-page': () => capture('page'),
    'finish-sync': () => dispatchFlow({ type: 'finish-sync' }), 'skip-sync': () => dispatchFlow({ type: 'skip-sync' })
  };

  return {
    model, refresh, checkFound: found => check(false, found),
    run: action => actions[action]?.(),
    pageChanged() { if (notice || manual?.message) { notice = ''; manual = manual?.busy ? manual : null; } },
    async init() {
      await followLock(); // before listening, so a reopened panel recognizes its run's messages
      onProgress(message => {
        if (message?.type !== SELLER_STOCK_SYNC_PROGRESS_MESSAGE || !run?.active || message.runId !== run.runId) return false;
        apply({ type: 'progress', progress: message.progress });
        if (message.progress?.phase === 'finished' && run.adopted) void endCheck();
        else if (['seller-complete', 'finished'].includes(message.progress?.phase)) void refresh();
        redraw();
        return false;
      });
      host.onSellerStockSyncLockChanged?.(() => { void followLock(); });
      await refresh();
    }
  };
}
