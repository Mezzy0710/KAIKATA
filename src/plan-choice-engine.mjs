// Works off the calculations behind the choices of the Plan screen, one small step at a time. Pure:
// it runs inside plan-choice-worker.mjs, so that no step can block the panel, or without a worker
// (tests, a worker that does not start) in the page.
//
// receive(message): every message replaces the ones of its type before it.
//   { type: "run", run, input }                                      a new plan; ends everything else
//   { type: "swap", id, card, other, from, locks, maxParcels }       the user pressed Swap
//   { type: "search", searches: [{ id, locks, known }] }             fewer parcels, one after the other
//   { type: "figures", id, urgent, list: [{ key, card, other }], from, locks, maxParcels }
//                                                                    the first `urgent` come before the search
//   { type: "stop" }
// post(message): { type: "swap" | "search" | "figures", run, id, … }.
const FLUSH_MS = 200; // figures are sent together, so the screen is not drawn for each of them

const later = (run) => setTimeout(run, 0);
const clock = () => globalThis.performance?.now?.() ?? Date.now();

export function createChoiceEngine({ createChoices, post, schedule = later, now = clock, slice = 8 }) {
  let choices = null, run = 0, swap = null, searches = [], active = null, figures = null, waiting = false;

  function receive(message) {
    if (message.type === "run") {
      run = message.run;
      choices = createChoices(message.input);
    }
    if (message.type === "run" || message.type === "stop") { swap = null; searches = []; active = null; figures = null; }
    if (message.type === "swap") swap = message;
    if (message.type === "search") { searches = [...message.searches]; active = null; }
    if (message.type === "figures") figures = { ...message, at: 0, done: [], sentAt: now() };
    wake();
  }

  function wake() {
    if (waiting || !choices) return;
    waiting = true;
    schedule(() => {
      waiting = false;
      const until = now() + slice;
      let more = step();
      while (more && now() < until) more = step();
      if (more) wake();
    });
  }

  // One optimizer run or a few. Returns whether anything is left to do.
  function step() {
    if (swap) {
      const { id, card, other, from, locks, maxParcels } = swap;
      swap = null;
      post({ type: "swap", run, id, effect: choices.swapCard(card, other, { from, locks, maxParcels }) });
    } else if (figures && figures.at < figures.urgent) nextFigure();
    else if (active || searches.length) nextSearch();
    else if (figures) nextFigure();
    return Boolean(swap || active || searches.length || figures);
  }

  function nextSearch() {
    if (!active) {
      const { id, locks, known } = searches.shift();
      active = { id, search: choices.parcelSearch({ locks, known }) };
    } else if (!active.search.next()) {
      post({ type: "search", run, id: active.id, outcome: active.search.outcome() });
      active = null;
    }
  }

  function nextFigure() {
    const { list, from, locks, maxParcels, id, urgent } = figures;
    if (figures.at < list.length) {
      const { key, card, other } = list[figures.at++];
      const { state, extra, parcels, parcelChange, available, wanted } = choices.swapCard(card, other, { from, locks, maxParcels });
      figures.done.push([key, { state, extra, parcels, parcelChange, available, wanted }]);
    }
    const ended = figures.at >= list.length;
    if (figures.done.length && (ended || figures.at === urgent || now() - figures.sentAt >= FLUSH_MS)) {
      post({ type: "figures", run, id, figures: figures.done });
      figures.done = [];
      figures.sentAt = now();
    }
    if (ended) figures = null;
  }

  return { receive };
}

// The engine in a worker, or in the page when there is no worker or it does not start. The page then
// passes its own choices in `input` instead of the data to build them from.
let workerFailed = false;
export function createChoiceRunner(onMessage, onError = () => {}, { Worker = globalThis.Worker } = {}) {
  if (Worker && !workerFailed) {
    try {
      const worker = new Worker(new URL("./plan-choice-worker.mjs?v=20261225m8", import.meta.url), { type: "module" });
      worker.addEventListener("message", ({ data }) => onMessage(data));
      worker.addEventListener("error", (event) => {
        console.warn("[KAIKATA] The plan choices run without a worker.", event.message);
        workerFailed = true;
        worker.terminate();
        onError();
      });
      return { local: false, send: (message) => worker.postMessage(message) };
    } catch (error) { console.warn("[KAIKATA] The plan choices run without a worker.", error); workerFailed = true; }
  }
  return { local: true, send: createChoiceEngine({ createChoices: ({ choices }) => choices, post: onMessage }).receive };
}
