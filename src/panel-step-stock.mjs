// The sellers part of the search on the Plan screen: which sellers were read, for this cart or Wizard result, and
// the run itself. Pure model + run control. Its words and its place in the search: panel-plan-search.mjs. What the
// stock does to the plan is panel-step-plan.mjs. Requests stay in the content script (extension/stock-sync-content.js).
import { normalizeSellerName } from './candidates.mjs?v=20261230a1';
import { buildSellerStockPlan, deriveSellerStockSource, readToTheEnd, reusableCapture, SELLER_STOCK_CAPTURE_TTL_MS } from './seller-stock-sync.mjs?v=20261230a1';
import { SELLER_STOCK_SYNC_PROGRESS_MESSAGE, sellerStockChannelError } from './host.mjs?v=20261230a1';
import { CAPTURES_KEY, captureAge } from './page-captures.mjs?v=20261230a1';
import { announce } from './panel-a11y.mjs';
import { cardmarketUrl, count, refusedLink } from './panel-view.mjs?v=20261230a1';

const nameKey = normalizeSellerName;
const LOCK_POLL_MS = 10_000;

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
    ended: { cancelled, reason: String(result.stoppedReason || ''), error: String(result.error || ''), refused: result.refused || null, started: run.reached || !result.error,
      limit: result.pagesFetched > 0 && result.pagesFetched >= result.pageBudget && !result.refused }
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

  const pageOk = isCardmarketUrl(activePage.url), remaining = plan.targets.length;
  const read = rows.filter(row => row.status === 'checked' || row.stays), used = rows.filter(row => row.age).map(row => byName.get(row.key));
  const oldest = used.length ? used.reduce((old, capture) => (capture.capturedAt < old.capturedAt ? capture : old)) : null;
  // The order's own sellers and the others are counted apart, so nobody has to wonder which ones are meant.
  const part = list => ({ total: list.length, read: list.filter(row => read.includes(row)).length, names: list.filter(row => read.includes(row)).map(row => row.name),
    stays: list.filter(row => row.stays).map(({ name, detail }) => ({ name, detail })), failed: list.filter(row => row.status === 'failed').map(({ name, detail }) => ({ name, detail })) });
  const more = editable && listId && readable.size ? moreSellers({ topSellers, source, listId, captures, remaining, activePage, reading, now }) : null;
  const actions = [];
  if (editable && !running) {
    if (phase === 'before' && !listId && planNames?.size) actions.push({ action: 'finish-sync', label: 'Use the offers already read', disabled: false });
    if (activePage.type === 'seller-offers' && /[?&]idWantslist=\d+/i.test(activePage.url || '')) {
      for (const [action, label] of [['capture-full', "Load this seller's stock"], ['capture-page', 'Capture this page only']]) actions.push({ action, label, disabled: manual?.busy === true });
    }
  }

  const hints = [manual?.message].filter(Boolean);
  const otherList = planNames ? captures.filter(capture => !planNames.has(nameKey(capture.sellerName))).length : 0;
  if (otherList) hints.push(`Offers of ${count(otherList, 'seller')} were read for another wants list and are not used.`);
  if (excludedNote) hints.push(excludedNote);
  return {
    phase, running, ending, total: rows.length, checked: rows.filter(row => row.status === 'checked').length, compared: read.length, remaining, sellers: rows,
    own: part(rows.filter(row => !row.outside)), extra: part(rows.filter(row => row.outside)),
    current: running ? shownRun.current?.name || '' : '', cancelling: shownRun?.cancelling === true, adopted: running && shownRun.adopted,
    // Why nothing can be compared at all; reading also needs a Cardmarket tab.
    blocked: !listId ? 'Read your wants list in Cart first' : !readable.size ? 'No seller names to compare' : '', pageOk,
    oldest: oldest ? agoText(oldest.capturedAt, now).replace(/^Read /, '') : '', until: oldest ? Date.parse(oldest.capturedAt) + SELLER_STOCK_CAPTURE_TTL_MS : null,
    more, trouble: storageError || notice ? { title: storageError ? 'Not saved' : 'The search did not start', text: storageError || notice } : troubleOf(ended), stopped: ended?.cancelled === true,
    hints, actions, editable, targets: plan.targets, plan
  };
}

// Why a run ended before its end, in words for the user; null when it was the user or the page limit.
export function troubleOf(ended) {
  if (!ended || ended.cancelled || ended.limit || (!ended.error && !ended.reason)) return null;
  const link = refusedLink(ended.refused);
  return {
    title: ended.refused ? 'Cardmarket refused a page' : ended.error && !ended.started ? 'The search did not start' : 'The search stopped early',
    text: [ended.error || ended.reason, ended.started && !ended.refused && 'What was read so far counts.'].filter(Boolean).join(' '), ...(link ? { link: link.href } : {})
  };
}

// The sellers with the most cards of the list. state: "ready" (their pages can be read), "read" (nothing left),
// "missing" or "old" (the table on the wants list page has to be loaded first). The table has no prices, so it never promises a saving.
function moreSellers({ topSellers, source, listId, captures, remaining, activePage, reading, now }) {
  const plan = buildSellerStockPlan({ sellers: [...source.sellers, ...(topSellers?.sellers || [])], source: source.source, wantsListId: listId, captures, now });
  const open = plan.targets.length - remaining, here = activePage.type === 'wants-list' && new RegExp(`/Wants/${listId}(?:[/?#]|$)`, 'i').test(activePage.url || '');
  return {
    state: open > 0 ? 'ready' : topSellers?.state === 'loaded' ? 'read' : topSellers?.state === 'old' ? 'old' : 'missing',
    open: Math.max(0, open), found: topSellers?.found || 0, plan, here, reading, href: cardmarketUrl(`Wants/${listId}`, activePage.url)
  };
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

  // more: also the sellers with the most cards of the list (moreSellers). found: only these sellers from the card
  // pages (panel-step-cards.mjs). pageBudget: how many pages are left. Resolves to { pages, ended }: ended is null when all went well.
  async function check({ more = false, found = null, pageBudget = 100 } = {}) {
    const nothing = { pages: 0, ended: null };
    if (starting || run?.active) return nothing;
    let answer = nothing;
    starting = true; notice = ''; manual = null;
    try {
      await refresh();
      const page = await host.getActivePage();
      const now = model(), before = read().phase;
      const plan = found ? buildSellerStockPlan({ sellers: found, wantsListId, captures: listCaptures }) : more && now.more ? now.more.plan : now.plan, { targets } = plan;
      if (found && !targets.length) return nothing;
      if (plan.wantsListId && plan.sellerCount && !targets.length) { if (before !== 'done') dispatchFlow({ type: 'finish-sync' }); return nothing; }
      notice = !isCardmarketUrl(page?.url) ? 'Open any Cardmarket tab, then press again.' : plan.canRun ? '' : plan.wantsListId ? 'No seller names to compare.' : 'Read your wants list in Cart first.';
      if (notice) return { pages: 0, ended: { error: notice } };
      const runId = `stock-${Date.now()}-${++sequence}`;
      runParsed = read().parsed;
      apply({ type: 'start', runId, tabId: page.tabId, wantsListId: plan.wantsListId, targets });
      dispatchFlow({ type: 'restart-sync' });
      redraw();
      const lost = () => ({ ok: false, error: sellerStockChannelError({ reached: run.reached, savedSellerCount: run.savedCount, url: page.url }) });
      let result;
      try {
        result = await host.runSellerStockSync({ page, runId, targets, maxPages: Math.min(plan.pageBudget, pageBudget) });
        if (!result || result.code === 'no-script') result = lost();
      } catch { result = lost(); }
      if (run?.runId === runId) {
        apply({ type: 'finish', result });
        // Nothing was read: back to where the user was.
        if (!run.ended.started && before !== 'before') dispatchFlow({ type: before === 'done' ? 'finish-sync' : 'skip-sync' });
        else if (run.ended.started) await endCheck();
      }
      const { ended } = run || {};
      answer = { pages: Number(result.pagesFetched) || 0, ended: ended?.cancelled || ended?.limit || ended?.error || ended?.reason ? ended : null };
    } finally {
      starting = false;
      redraw();
    }
    await refresh();
    await followLock();
    return answer;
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
      if (!notice) announce(`${count(model().more?.open || 0, 'seller')} with many of your cards found`);
    } catch (error) { notice = error.message; }
    finally { reading = false; redraw(); }
  }

  const actions = {
    'read-sellers': readSellers,
    'capture-full': () => capture('full'), 'capture-page': () => capture('page'),
    'finish-sync': () => dispatchFlow({ type: 'finish-sync' }), 'skip-sync': () => dispatchFlow({ type: 'skip-sync' })
  };

  return {
    model, refresh, check, cancel,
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
