// Starts one worker per exact calculation and ends it when its answer is no longer wanted: the solver
// itself cannot be interrupted, and a new worker is ready in about a tenth of a second.
// Without workers, or if the solver does not load, there is no exact calculation: the plan of the search stays.
let broken = false;

export function createExactRunner({ Worker = globalThis.Worker } = {}) {
  let worker = null;
  function stop() { worker?.terminate(); worker = null; }
  return {
    available: () => Boolean(Worker) && !broken,
    stop,
    // onRow for each row of exactRows, or of exactFigures if the job has `figures`; then onEnd() once.
    start({ input, job, onRow, onEnd }) {
      stop();
      const failed = (error) => {
        console.warn("[KAIKATA] The exact calculation is not available.", error);
        broken = true;
        stop();
        onEnd();
      };
      try { worker = new Worker(new URL("./exact-worker.mjs?v=20261227c2", import.meta.url), { type: "module" }); }
      catch (error) { return failed(error); }
      const own = worker;
      own.addEventListener("message", ({ data: { type, error, ...row } }) => {
        if (own !== worker) return;
        if (type === "row") return onRow(row);
        if (type === "failed") return failed(error);
        stop();
        onEnd();
      });
      own.addEventListener("error", (event) => { if (own === worker) failed(event.message); });
      own.postMessage({ input, job });
    }
  };
}
