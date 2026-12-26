// One exact calculation (exact-plan.mjs) in a thread of its own: a call of the solver takes from a tenth of a
// second to its time limit and cannot be interrupted, so the page ends this worker instead (exact-runner.mjs).
// It has its own copy of the app's `state`; only the optimizer's inputs are set in it.
import { state } from "./app-context.mjs?v=20261226a1";
import { exactFigures, exactRows } from "./exact-plan.mjs?v=20261226a1";

self.addEventListener("message", async ({ data: { input, job } }) => {
  try {
    const { default: loadHighs } = await import("../vendor/highs/highs.mjs");
    const highs = await loadHighs();
    Object.assign(state, input.context);
    for (const row of (job.figures ? exactFigures : exactRows)({ highs, input, job })) self.postMessage({ type: "row", ...row });
    self.postMessage({ type: "end" });
  } catch (error) { self.postMessage({ type: "failed", error: String(error?.message || error) }); }
});
