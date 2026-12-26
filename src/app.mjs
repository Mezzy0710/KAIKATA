import { host } from "./host.mjs?v=20261229p1";
import { state, hasDom, elements, ui } from "./app-context.mjs?v=20261229p1";
import {
  buildOfferGroups,
  makeVariantKey,
  buildDefaultDesiredQuantities,
  getTotalCopies,
  normalizeOfferKey
} from "./offer-groups.mjs?v=20261229p1";
import {
  buildInitialAssignment,
  scoreSelection,
  isBetterScore,
  groupSelectedOffersBySeller
} from "./optimizer-search.mjs?v=20261229p1";
import { optimizeCart } from "./cart-optimizer.mjs?v=20261229p1";
import { buildCurrentConfirmedPlan, sendCurrentConfirmedPlanToExtension } from "./plan-confirm.mjs?v=20261229p1";
import { loadCandidatesFromExtension } from "./candidates-flow.mjs?v=20261229p1";
import { loadShippingData, parseCurrentInput } from "./input-flow.mjs?v=20261229p1";
import { drawUnresolved, applyUnresolved } from "./plan-unresolved.mjs?v=20261229p1";
import { initPanel, renderPanelSteps, schedulePanelPersist } from "./panel-flow.mjs?v=20261229p1";

ui.render = render;

if (hasDom) {
  boot();
}

async function boot() {
  window.__cartforgeParse = parseCurrentInput;
  window.__cartforgeBuildConfirmedPlan = buildCurrentConfirmedPlan;
  window.__cartforgeSendConfirmedPlan = sendCurrentConfirmedPlanToExtension;

  // Stock captured on a Cardmarket page while the panel is open.
  host.onCandidatesChanged(() => loadCandidatesFromExtension({ onReturn: true }));
  elements.optimizationOutput.addEventListener("click", applyUnresolved);

  await loadShippingData();
  await initPanel();
  render();
}

function render() {
  drawUnresolved();
  renderPanelSteps();
  schedulePanelPersist();
}

export const __testing = {
  state,
  buildDefaultDesiredQuantities,
  buildInitialAssignment,
  buildOfferGroups,
  getTotalCopies,
  groupSelectedOffersBySeller,
  isBetterScore,
  makeVariantKey,
  normalizeOfferKey,
  optimizeCart,
  scoreSelection
};
