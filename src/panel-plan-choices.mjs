// The user's own choices on the Plan screen: how many shipments, and which offer for a card. State
// only, no DOM. The calculations are those of plan-choices.mjs, done by plan-choice-engine.mjs beside
// the panel; the chosen plan is a full optimizer result and takes the place of the plan on screen.
//
// Every plan of the optimizer starts anew here (sync): the saved choices are looked up again by card,
// seller and article, so a reload or newly read stock keeps them, and one whose offer is gone is
// dropped and named. The plan on screen always keeps the choices: until a search has ended it is the
// one from before, a plan of the very same offers, or the result of the swap itself.
import { listingKey, withExactPlans } from './plan-choices.mjs?v=20261225z4';
import { normalizeSellerName } from './candidates.mjs?v=20261225z4';
import { panelMoney } from './panel-view.mjs?v=20261225z4';

const EPSILON = 0.005;
export const MAX_ROWS = 4;
const FIGURES_MS = 60000; // how long the exact calculation works on figures of closed sellers
const DRAW_MS = 200; // its answers are drawn together
const same = (a, b) => Math.abs(a - b) < EPSILON;
const parcelsOf = result => result.usedSellers.length;
const shipments = number => `${number} ${number === 1 ? 'shipment' : 'shipments'}`;
export const signedMoney = value => same(value, 0) ? '€0.00' : `${value > 0 ? '+' : '−'}${panelMoney(Math.abs(value))}`;
// An offer by what stays the same when the stock is read again.
export const offerId = ({ sellerName, articleId, itemIndex }) => `${normalizeSellerName(sellerName)}|${articleId || `row ${itemIndex}`}`;

export function changeText(before, after) {
  const change = after.selectedTotal - before.selectedTotal, now = parcelsOf(after), was = parcelsOf(before);
  return `Total ${same(change, 0) ? 'unchanged' : signedMoney(change)}, ${now === was ? `still ${shipments(now)}` : `${shipments(now)} instead of ${was}`}`;
}

// read(): { choices, base, result, fixed, ready, open }: currentPlanChoices(), the plan of that run, the plan on
// screen, whether it is confirmed (then nothing replaces it by itself), whether the stock is loaded, whether Plan is on screen.
// adopt(result): shows a plan and returns it. release(): asks before a confirmed plan is changed.
// createRunner(onMessage, onError): { send, local }; input(): what a worker needs for a run.
// exact: createExactRunner() of exact-runner.mjs, which looks for cheaper plans than the search found and proves the cheapest.
export function createPlanChoicesPanel({ read, adopt, release = async () => true, createRunner, input, changed, toast, exact = null }) {
  let level = null; // at most this many shipments, null = the cheapest plan
  let swaps = new Map(); // demand → { card, seller, article, parcels, lock }. parcels: shipments the swap needs above `level`
  let listings = null; // the offers of a plan that is not the optimizer's own, to show it again after a new run
  let choices = null, run = 0, runner = null, base = null, shown = null;
  let outcomes = new Map(), figures = new Map(), asked = '', askedFigures = '', pressed = null, notice = null, opened = new Set();
  let solved = new Map(); // choices → { rows: [{ result, proven, atMost }], tried: Set of limits } of the exact calculation
  let solving = null; // the choices and limit it works on now
  let refining = null; // the figures it works on, once there is no plan left to look for
  let cardsOf = { result: null, cards: [] }, held = false;

  const locks = () => [...swaps.values()].map(swap => swap.lock);
  const keyNow = () => [...swaps.values()].map(({ card, seller, article }) => JSON.stringify([card, seller, article])).sort().join();
  const limit = (but = null) => level === null ? null : Math.max(level, ...[...swaps.values()].filter(({ card }) => card !== but).map(swap => swap.parcels || 0));
  // The limit after a swap of this card to a plan with that many shipments.
  const limitAfter = (demand, parcels) => level === null ? null : Math.max(limit(demand), parcels);
  // A plan of the exact calculation counts for a limit between its own number of shipments and the one it was looked for with.
  const covers = ({ result, atMost }, most) => Boolean(result) && parcelsOf(result) <= (most ?? Infinity) && (most ?? Infinity) <= (atMost ?? Infinity);
  // What the search found, with the plans of the exact calculation. Before the search has ended only a proven plan counts.
  function outcomeOf(key) {
    const rows = solved.get(key)?.rows || [], outcome = outcomes.get(key);
    if (!outcome && !rows.some(row => row.proven && covers(row, limit()))) return undefined;
    return withExactPlans(outcome, rows.flatMap(({ result }) => result || []));
  }
  const fits = () => shown.key === keyNow() && (limit() === null || parcelsOf(shown.result) <= limit());
  const cards = () => {
    if (cardsOf.result !== shown.result) cardsOf = { result: shown.result, cards: choices.cards(shown.result) };
    return cardsOf.cards;
  };
  const snapshot = () => ({ level, swaps: new Map(swaps), result: shown.result, run });

  function show(result) {
    shown = { result, view: adopt(result), key: keyNow() };
    listings = result === base ? null : choices.cards(result, { held: true }).flatMap(card => card.current.map(({ offer }) => offerId(offer)));
  }
  const send = message => runner.send(message);

  // ── a new run of the optimizer ────────────────────────────────────────────────────────
  function begin(now) {
    ({ choices, base } = now);
    runner ??= createRunner(receive, () => { runner = null; choices = null; changed(); });
    run += 1;
    stopExact(); solved = new Map();
    outcomes = new Map(); asked = askedFigures = ''; pressed = notice = null;
    cardsOf = { result: null, cards: [] };
    const known = new Map(), rows = new Map();
    for (const card of choices.cards(undefined, { held: true })) {
      if (!rows.has(card.demand)) rows.set(card.demand, card);
      for (const { offer } of [...card.current, ...card.others]) known.set(offerId(offer), [...(known.get(offerId(offer)) || []), listingKey(offer)]);
    }
    const lost = [];
    for (const [demand, swap] of [...swaps]) {
      if (choices.settled.includes(demand)) { swaps.delete(demand); continue; } // in the user's cart: nothing left to choose
      const card = rows.get(demand), id = `${swap.seller}|${swap.article}`;
      const found = card && [...card.current, ...card.others].find(({ offer }) => offerId(offer) === id && offer.quantity >= card.wanted);
      if (found) swap.lock = { card: { demandIndex: card.demandIndex, wanted: card.wanted }, other: { offer: found.offer } };
      else { swaps.delete(demand); lost.push(demand); }
    }
    if (lost.length) toast(`Your choice for ${lost.join(', ')} was dropped: the offer is sold, changed or was read more than 24 hours ago.`);
    const kept = listings?.every(id => known.has(id)) ? choices.planFrom(new Set(listings.flatMap(id => known.get(id)))) : null;
    const plain = !swaps.size && level === null;
    shown = { result: base, view: adopt(base), key: '' };
    if (kept && !lost.length && !(plain && base.selectedTotal <= kept.selectedTotal + EPSILON)) show(kept);
    else if (plain) listings = null;
    send({ type: 'run', run, input: runner.local ? { choices } : input() });
  }

  // Called before every drawing: follows the optimizer, shows what a finished search found, asks for the rest.
  function sync() {
    const now = read();
    held = false;
    if (!now.choices || !now.base) {
      if (choices) { choices = null; stopExact(); runner?.send({ type: 'stop' }); }
      return;
    }
    held = !now.ready && Boolean(swaps.size || level !== null || listings);
    if (held) return;
    if (now.choices !== choices || now.result !== shown.view) begin(now);
    const outcome = outcomeOf(keyNow());
    if (outcome?.state === 'unavailable' && swaps.size && !fits()) { // choices that exclude each other
      const [demand] = [...swaps].at(-1);
      swaps.delete(demand);
      toast(`Your choice for ${demand} was dropped: it no longer fits your other choices.`);
      return sync();
    }
    // The chosen number of shipments is out of reach with these choices or this stock: go to the fewest that are possible.
    const reach = outcome?.plans.length ? Math.min(...outcome.plans.map(plan => plan.parcels)) : null;
    if (reach !== null && limit() !== null && reach > limit() && !now.fixed) {
      toast(`${shipments(level)} ${level === 1 ? 'is' : 'are'} no longer possible: ${reach === outcome.plans[0].parcels ? 'this is the cheapest plan' : `the plan has ${reach}`}.`);
      level = reach === outcome.plans[0].parcels ? null : reach;
      for (const [demand, one] of swaps) swaps.set(demand, { ...one, parcels: 0 });
      if (level === null && !swaps.size && shown.result === base) listings = null;
    }
    if (outcome?.plans.length && !now.fixed) {
      const { result } = pick(outcome.plans);
      if (!fits() || result.selectedTotal < shown.result.selectedTotal - EPSILON) show(result);
    } else if (outcome && !outcome.plans.length && !fits() && !swaps.size && !now.fixed) { level = null; show(base); }
    if (notice && fits()) {
      const text = changeText(notice.before.result, shown.result), { before } = notice;
      if (text !== notice.said) { notice.said = text; toast(text, () => act(() => restore(before))); }
      if (outcome) notice = null;
    }
    if (now.open || !fits()) ask(now);
  }
  const pick = plans => (limit() === null ? plans[0] : plans.find(plan => plan.parcels <= limit()) || plans.at(-1));

  function ask({ open }) {
    const key = keyNow();
    const searches = [...new Set([key, ''])].filter(id => !outcomes.has(id));
    if (searches.length && asked !== `${key} ${searches.length}`) {
      asked = `${key} ${searches.length}`;
      // The plan on screen keeps these choices or more of them: a bound for the search.
      send({ type: 'search', searches: searches.map(id => ({ id, locks: id ? locks() : [], known: [shown.result] })) });
    }
    prove();
    if (!open || !fits()) return;
    const about = aboutNow();
    if (figures.about !== about) { figures = new Map(); figures.about = about; figures.until = performance.now() + FIGURES_MS; askedFigures = ''; }
    refine();
    const list = offers().filter(({ id }) => !figures.has(id)), first = list.filter(({ seller }) => opened.has(seller));
    const order = `${about} ${[...opened].sort()}`;
    if (!list.length || askedFigures === order) return;
    askedFigures = order;
    // The cost of keeping a seller and saved shipments elsewhere stand on closed rows, so they come next.
    const used = new Set(shown.result.usedSellers.map(({ sellerIndex }) => sellerIndex));
    const rest = list.filter(({ seller }) => !opened.has(seller)).sort((a, b) => used.has(a.offer.sellerIndex) - used.has(b.offer.sellerIndex));
    send({ type: 'figures', id: about, from: shown.result, locks: locks(), maxParcels: limit() ?? Infinity, urgent: first.length,
      list: [...first, ...rest].map(({ id, card, offer }) => ({ key: id, card: { demandIndex: card.demandIndex, wanted: card.wanted }, other: { offer } })) });
  }

  // The first figure beside an offer is what the quick search found: never too low, often too high. Where the
  // exact calculation has an answer, the figure is what the press does. Opened sellers come first.
  const aboutNow = () => `${keyNow()} ${limit()} ${shown.result.selectedTotal} ${listings}`;
  function refine() {
    if (solving || !exact?.available() || base.partialPlan || base.totalIncomplete) return;
    const about = figures.about, open = [...opened].sort().join('|');
    if (refining?.about === about && refining.open === open) return;
    const list = offers().filter(({ id }) => figures.get(id)?.state === 'ready' && figures.get(id).exact === undefined);
    const urgent = list.filter(({ seller }) => opened.has(seller)), left = figures.until - performance.now();
    const rest = left > 0 ? list.filter(({ seller }) => !opened.has(seller)) : [];
    if (!urgent.length && !rest.length) return;
    const job = refining = { about, open, answers: 0, drawnAt: performance.now() };
    exact.start({
      input: input(), job: { locks: locks(), urgent: urgent.length, seconds: left / 1000, figures: [...urgent, ...rest].map(({ id, card, offer }) => ({
        key: id, card: { demandIndex: card.demandIndex, wanted: card.wanted }, other: { offer }, atMost: limitAfter(card.demand, figures.get(id).parcels) })) },
      onRow: ({ key, exact: found }) => {
        if (refining !== job || figures.about !== about) return;
        const figure = figures.get(key);
        if (!figure) return;
        job.answers += 1;
        figures.set(key, found ? { ...figure, exact: true, picks: found.picks, parcels: found.parcels,
          extra: Math.round((found.total - shown.result.selectedTotal) * 100) / 100, parcelChange: found.parcels - parcelsOf(shown.result) } : { ...figure, exact: false });
        if (performance.now() - job.drawnAt < DRAW_MS) return;
        job.drawnAt = performance.now();
        changed();
      },
      // Without any answer it is not tried again.
      onEnd: () => { if (refining !== job) return; if (job.answers) refining = null; changed(); }
    });
  }

  // The exact calculation, one at a time: for the choices on screen, then for the plan without them, which they are compared with.
  function prove() {
    if (!exact?.available() || base.partialPlan || base.totalIncomplete) return;
    const most = limit(), open = key => !solved.get(key)?.tried.has(most);
    const key = [keyNow(), ''].find(open);
    if (key === undefined || (solving && solving.key === key && solving.most === most)) return;
    const job = solving = { key, most }, own = key === keyNow();
    refining = null;
    if (!solved.has(key)) solved.set(key, { rows: [], tried: new Set() });
    const entry = solved.get(key);
    exact.start({
      input: input(), job: { locks: key ? locks() : [], start: own && fits() ? shown.result.allocations : null, atMost: most, rows: MAX_ROWS },
      onRow: row => { if (solving !== job) return; entry.rows.push(row); changed(); },
      onEnd: () => { if (solving !== job) return; solving = null; entry.tried.add(most); changed(); }
    });
  }
  function stopExact() { solving = refining = null; exact?.stop(); }
  // 'proven': no plan with these offers, choices and at most this many shipments is cheaper. 'checking': being looked at.
  function proof() {
    const own = solved.get(keyNow());
    if (own?.rows.some(row => row.proven && covers(row, limit()) && shown.result.selectedTotal <= row.result.selectedTotal + EPSILON)) return 'proven';
    return solving?.key === keyNow() ? 'checking' : null;
  }

  const offers = () => cards().flatMap(card => card.others.map(({ offer }) => ({ id: `${card.demandIndex}|${listingKey(offer)}`, card, offer, seller: normalizeSellerName(offer.sellerName) })));

  function receive(message) {
    if (message.run !== run || !choices) return;
    if (message.type === 'figures') {
      if (message.id !== figures.about) return;
      for (const [key, figure] of message.figures) figures.set(key, figure);
    } else if (message.type === 'search') outcomes.set(message.id, message.outcome);
    else if (message.type === 'swap' && message.id === pressed?.id) finishSwap(message.effect);
    changed();
  }

  // ── the user's presses ────────────────────────────────────────────────────────────────
  // Every one changes the plan, so a confirmed plan is given up first, after a question.
  async function act(change) {
    if (pressed) return;
    if (read().fixed && !await release()) return;
    sync();
    if (!choices) return;
    change();
    changed();
  }
  const noteChange = () => { notice = { before: snapshot(), said: '' }; };

  function swap(id) {
    const offer = offers().find(entry => entry.id === id);
    if (!offer) return toast('This offer cannot be used in your plan.');
    pressed = { id: `${run} ${id}`, card: offer.card, offer: offer.offer, before: snapshot() };
    const figure = figures.about === aboutNow() ? figures.get(id) : null, result = figure?.picks && choices.planOf(figure.picks);
    if (result) return finishSwap({ state: 'ready', result, total: result.selectedTotal, parcels: parcelsOf(result) });
    send({ type: 'swap', id: pressed.id, card: { demandIndex: offer.card.demandIndex, wanted: offer.card.wanted }, other: { offer: offer.offer },
      from: shown.result, locks: locks(), maxParcels: limit() ?? Infinity });
  }
  function finishSwap(effect) {
    const { card, offer, before } = pressed;
    pressed = null;
    if (read().fixed) return;
    if (effect.state !== 'ready') return toast('This offer cannot be used in your plan.');
    notice = { before, said: '' };
    const [seller, article] = offerId(offer).split(/\|(?=[^|]*$)/);
    swaps.delete(card.demand);
    const most = limit(); // without the card's earlier swap, which may have raised it
    swaps.set(card.demand, { card: card.demand, seller, article, parcels: most !== null && effect.parcels > most ? effect.parcels : 0,
      lock: { card: { demandIndex: card.demandIndex, wanted: card.wanted }, other: { offer } } });
    show(effect.result);
    // An earlier search with the same choices counts only if it found something as cheap.
    const plans = outcomeOf(keyNow())?.plans;
    if (plans && !(plans.length && pick(plans).total <= effect.total + EPSILON)) outcomes.delete(keyNow());
  }
  function restore(before) {
    // A plan of an earlier run may hold offers that are sold by now.
    if (before.run !== run) return toast('The offers were read again since then, so there is nothing to undo.');
    level = before.level; swaps = new Map(before.swaps); notice = null;
    show(before.result);
  }

  // ── what the screen shows ─────────────────────────────────────────────────────────────
  function view() {
    if (held) return { waiting: true, searching: false, rows: [], own: null, offers: [], chosen: [] };
    if (!choices || !shown) return null;
    const outcome = outcomeOf(keyNow()), plain = outcomeOf('');
    const at = plans => pick(plans), found = fits() && outcome?.plans.length ? outcome.plans : [];
    const mine = found.findIndex(plan => plan.parcels === parcelsOf(shown.result) && same(plan.total, shown.result.selectedTotal));
    const lowest = Math.min(base.selectedTotal, ...(plain?.plans.slice(0, 1) || []).map(plan => plan.total), ...found.slice(0, 1).map(plan => plan.total));
    const rows = mine < 0 ? [] : found.filter((_, index) => index < MAX_ROWS - (mine >= MAX_ROWS ? 1 : 0) || index === mine)
      .map(plan => ({ parcels: plan.parcels, extra: same(plan.total, lowest) || plan.total < lowest ? 0 : plan.total - lowest, selected: plan === found[mine] }));
    const compared = level === null ? lowest : plain?.plans.length ? at(plain.plans).total : null;
    const above = compared === null ? 0 : shown.result.selectedTotal - compared;
    return {
      waiting: !fits(), searching: !outcome && parcelsOf(shown.result) > 1, proof: fits() ? proof() : null, limit: limit(),
      rows: rows.length > 1 ? rows.map(({ parcels, extra, selected }) => ({ parcels, selected, text: extra ? signedMoney(extra) : 'cheapest' })) : [],
      own: swaps.size ? { count: swaps.size, above: above > EPSILON ? `${panelMoney(above)} above the cheapest${level === null ? '' : ` with ${shipments(parcelsOf(shown.result))}`}` : '' } : null,
      // Offers beside the plan, and the chosen ones in it.
      offers: fits() && outcome?.state !== 'unavailable' ? offers().map(({ id, card, offer, seller }) => ({
        id, seller, demand: card.demand, wanted: card.wanted, offer, figure: figures.get(id) || null, chosen: `${swaps.get(card.demand)?.seller}|${swaps.get(card.demand)?.article}` === offerId(offer) })) : [],
      chosen: [...swaps.values()].map(({ card, seller, article }) => ({ demand: card, id: `${seller}|${article}` }))
    };
  }

  return {
    sync, view,
    swap: id => act(() => swap(id)),
    choose: parcels => act(() => {
      const plans = outcomeOf(keyNow())?.plans || [];
      if (!plans.some(plan => plan.parcels === parcels)) return;
      noteChange();
      level = plans[0].parcels === parcels ? null : parcels;
      for (const [demand, one] of swaps) swaps.set(demand, { ...one, parcels: 0 });
      show(pick(plans).result);
    }),
    undo: demand => act(() => { noteChange(); swaps.delete(demand); }),
    undoAll: () => act(() => { noteChange(); swaps.clear(); }),
    // The sellers that are opened on the screen: their figures come first.
    setOpened(names) { opened = new Set(names.map(normalizeSellerName)); if (choices) sync(); },
    // A plan with these choices is still being looked for, or the stock is not back yet.
    pending: () => held || Boolean(choices && shown && !fits()),
    clear() { level = null; swaps = new Map(); listings = null; choices = null; notice = pressed = null; stopExact(); runner?.send({ type: 'stop' }); },
    saved: () => (swaps.size || level !== null || listings
      ? { parcels: level, swaps: [...swaps.values()].map(({ card, seller, article, parcels }) => ({ card, seller, article, parcels: parcels || 0 })), plan: listings } : null),
    restore(data) {
      const text = value => typeof value === 'string' && value !== '';
      level = Number.isInteger(data?.parcels) && data.parcels > 0 ? data.parcels : null;
      swaps = new Map((Array.isArray(data?.swaps) ? data.swaps : []).filter(one => text(one?.card) && text(one.seller) && text(one.article))
        .map(({ card, seller, article, parcels }) => [card, { card, seller, article, parcels: Number.isInteger(parcels) ? parcels : 0 }]));
      listings = Array.isArray(data?.plan) && data.plan.length && data.plan.every(text) ? data.plan : null;
    }
  };
}
