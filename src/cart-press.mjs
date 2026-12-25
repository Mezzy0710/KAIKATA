// KAIKATA adds the plan's cards to the real cart, or removes the ones the plan drops: one card at a time, with
// a pause, and only after the user confirmed exactly that (panel-press-confirm.mjs). Rules:
// docs/ux/three-step-panel/spec.md, section 7.
//
// This is the order of the work. Whether a button may be pressed is decided again on the page itself
// (extension/cartforge-cart-press.js), from what is stored, not from what is asked for here.
//   - The cart page is read before the first press and after the last one.
//   - A press the page did not prove is looked up in the cart. It is never repeated.
//   - Anything unexpected ends the run with its reason; the cards that are in stay in.
export const PAUSE_MS = [2_000, 4_000];
const FOLLOW_MS = 3_000;

// The cards one press of the panel's button is about.
export function pressRows(plan, progress, kind) {
  if (!plan || !progress) return [];
  return progress.rows.filter(row => (kind === 'remove' ? row.remove > 0
    : row.missing > 0 && row.state !== 'review' && Boolean(plan.rows[row.index].articleId))).map(row => row.index);
}

// Rounded up to whole minutes: a page, the answer and the pause for each card, and the cart twice.
export const pressMinutes = cards => Math.max(1, Math.ceil((cards * 8 + 15) / 60));

// host: openPage, checkCartIn, pressCart, claim-, beat- and releaseCartPress.
// read(): { plan, progress } as the panel knows them now. show(index): opens the seller's page for that card
// and resolves to the search's { state, tabId, error }. cartUrl(): the cart page's address.
// tookCheck(progress): the cart was read. redraw: after every change of `current`.
export function createCartPress({ host, read, show, cartUrl, tookCheck, redraw, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), random = Math.random, newId = () => crypto.randomUUID() }) {
  const press = { current: null, start, stop };
  const set = changes => { press.current = changes && { ...press.current, ...changes }; redraw(); };

  function stop() { if (press.current) set({ stopping: true }); }

  // rows: what the user confirmed. Resolves to { ended: 'done' | 'stopped' | 'failed' | 'offer', error }.
  // 'offer': the search names what is wrong with the card (sold, dearer …).
  async function start({ kind, sessionId, rows }) {
    if (press.current) return { ended: 'failed', error: 'KAIKATA is already working on your cart.' };
    const runId = newId();
    let claimed = false;
    set({ kind, sessionId, total: rows.length, at: 0, row: null, step: 'cart', stopping: false });
    try {
      claimed = await host.claimCartPress({ runId, sessionId, kind, rows });
      if (!claimed) return { ended: 'failed', error: 'KAIKATA is already working on your cart in another window.' };
      return await work({ kind, sessionId, rows, runId });
    } catch (error) {
      return { ended: 'failed', error: `KAIKATA stopped: ${error?.message || 'unknown error'}. Check your cart.` };
    } finally {
      if (claimed) await Promise.resolve(host.releaseCartPress(runId)).catch(() => {});
      set(null);
    }
  }

  async function work({ kind, sessionId, rows, runId }) {
    const failed = error => ({ ended: 'failed', error }), stopped = { ended: 'stopped', error: '' };
    // The plan this run is for, or null once it was changed or cleared.
    const now = () => { const seen = read(); return seen.plan?.optimizationSessionId === sessionId && seen.progress ? seen : null; };
    const open = index => { const row = now()?.progress.rows[index]; return kind === 'remove' ? row?.remove || 0 : row?.missing || 0; };
    const nameOf = index => String(now()?.plan.rows[index].cardName || 'This card');
    // The cart holds this card from its seller, but the cart page could not assign that copy to the plan (a
    // lower price, another condition or printing). Then it is not "gone", and one more must not follow.
    const key = text => String(text || '').trim().toLowerCase().replace(/\s*\(v\.\s*\d+\)\s*$/, '');
    const stray = index => { const seen = now(), row = seen?.plan.rows[index]; return Boolean(row) && seen.progress.unknown.some(one => one.cart > 0 && key(one.sellerName) === key(row.sellerDisplayName) && key(one.cardName) === key(row.cardName)); };
    const strayText = index => `${nameOf(index)} is in your cart, but not as planned (another price, condition or printing), so KAIKATA cannot tick it off. Do not add it again: look at your cart.`;
    let cartTab = null;

    async function readCart() {
      set({ step: 'cart' });
      if (!await host.beatCartPress(runId)) return 'The plan was changed, so KAIKATA stopped.';
      const page = await host.openPage(cartUrl());
      if (!page.ok) return page.error;
      const answer = await host.checkCartIn(page.tabId, now()?.plan);
      if (!answer.ok) return answer.error;
      const { progress } = answer;
      if (progress.status !== 'ok') return progress.message || 'The cart page could not be read.';
      // A login or security page shows no articles either.
      if (!progress.rows.length && progress.cartCount !== 0) return 'KAIKATA could not see whether your cart is empty. Look at that tab, then press again.';
      cartTab = page.tabId;
      tookCheck(progress);
      return now() ? '' : 'The plan was changed, so KAIKATA stopped.';
    }
    // The page proved the press; the panel hears it through storage a moment later.
    async function follows(index) {
      for (let waited = 0; waited < FOLLOW_MS && open(index); waited += 100) await wait(100);
      return !open(index);
    }
    const pause = () => wait(PAUSE_MS[0] + Math.round(random() * (PAUSE_MS[1] - PAUSE_MS[0])));

    let error = await readCart();
    if (error) return failed(error);

    for (const [at, index] of rows.entries()) {
      // One planned row can be several articles in the cart, so removing may take more than one press.
      for (let tries = 0; open(index) && tries < (kind === 'remove' ? 8 : 1); tries += 1) {
        if (press.current.stopping) return stopped;
        set({ row: index, at, step: 'pause' });
        await pause();
        if (press.current.stopping) return stopped;
        if (!now()) return failed('The plan was changed, so KAIKATA stopped.');
        let tabId = cartTab;
        if (kind === 'add') {
          set({ step: 'opening' });
          let found = await show(index);
          if (found.state === 'in-cart?') {
            // The page's header counts a copy KAIKATA does not know of: maybe this very card.
            error = await readCart();
            if (error) return failed(error);
            if (!open(index)) break;
            set({ step: 'opening' });
            found = await show(index);
          }
          if (found.error) return failed(found.error);
          if (found.state !== 'found') return { ended: 'offer', error: '' };
          tabId = found.tabId;
        }
        if (press.current.stopping) return stopped;
        if (!await host.beatCartPress(runId)) return failed('The plan was changed, so KAIKATA stopped.');
        const before = open(index);
        set({ step: 'pressing' });
        const answer = await host.pressCart(tabId, { action: kind, runId, row: index, ...(kind === 'add' ? { quantity: before } : {}) });
        if (!answer.ok) return failed(answer.error || 'KAIKATA could not press the button.');
        // The cart is read again after every removal, and after an add the page did not prove.
        if (kind === 'add' && answer.proven && await follows(index)) break;
        error = await readCart();
        if (error) return failed(`${error} KAIKATA pressed the button for ${nameOf(index)}, so check your cart first.`);
        if (open(index) >= before) return failed(stray(index) ? strayText(index) : `KAIKATA pressed the button for ${nameOf(index)}, but your cart did not change. It does not try again by itself.`);
        if (kind === 'add' && open(index)) return failed(`Only some copies of ${nameOf(index)} reached your cart.`);
      }
      if (open(index)) return failed(`${nameOf(index)} could not be finished. Check your cart.`);
    }
    if (kind === 'add') {
      error = await readCart();
      if (error) return failed(error);
      const gone = rows.find(index => open(index));
      if (gone !== undefined) return failed(stray(gone) ? strayText(gone) : `${nameOf(gone)} was added, but your cart does not show it any more.`);
    }
    return { ended: 'done', error: '' };
  }

  return press;
}
