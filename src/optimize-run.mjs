// One optimizer run for the panel's Plan step.
import { state, ui } from "./app-context.mjs?v=20261225m5";
import { offerContext, runPlanOptimization } from "./candidates-flow.mjs?v=20261225m5";
import { unresolvedOfferRows } from "./offer-groups.mjs?v=20261225m5";

let inProgress = false;

// Resolves when the run has ended.
export async function runPlan() {
  const { sellers, offerGroups } = offerContext();
  if (!sellers.length || !offerGroups.length) {
    state.optimizationResult = null;
    ui.render();
    return;
  }
  // A quantity or price that could not be read blocks the plan; the Plan step says which.
  if (unresolvedOfferRows(sellers).length) {
    state.optimizationResult = null;
    state.optimizationStale = true;
    ui.render();
    return;
  }
  if (inProgress) return;
  inProgress = true;
  // optimizeCart is synchronous; yield a frame first so the busy button paints.
  // Hidden pages never run animation frames, so there it only yields to the event loop.
  const afterPaint = (callback) => (document.hidden ? setTimeout(callback, 0) : requestAnimationFrame(() => setTimeout(callback, 0)));
  await new Promise((resolve) => afterPaint(() => {
    try {
      state.optimizationStale = false;
      state.optimizationResult = runPlanOptimization();
      ui.render();
    } finally {
      inProgress = false;
      resolve();
    }
  }));
}
