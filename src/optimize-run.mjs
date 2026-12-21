// The Optimize action, preview refresh, result views, unresolved-seller handlers.
import { state, elements, ui } from "./app-context.mjs?v=20261218a";
import { candidateImpactTemplate } from "./view-review.mjs?v=20261221a";
import {
  optimizationSummaryTemplate,
  buildResultWarnings,
  warningBannerTemplate,
  recommendationsTemplate,
  advancedDetailsTemplate
} from "./view-results.mjs?v=20261221a";
import { handleConfirmPlan } from "./plan-confirm.mjs?v=20261221a";
import {
  offerContext,
  runPlanOptimization,
  candidateCaptureForSeller
} from "./candidates-flow.mjs?v=20261218a";
import { updateWorkflowStatus } from "./view-helpers.mjs?v=20261218a";
import { buildOfferGroups, unresolvedOfferRows } from "./offer-groups.mjs?v=20261221a";
import { renderSummary } from "./view-input.mjs?v=20261218a";
import { compareWizardBasket } from "./wizard-comparison.mjs?v=20261221a";
import { wizardComparisonTemplate } from "./view-wizard-comparison.mjs?v=20261221a";

export function renderOptimizationViews() {
  if (!state.optimizationResult) {
    elements.optimizationSummary.innerHTML = "";
    elements.optimizationNotes.innerHTML = "";
    elements.notesPanel.classList.add("hidden");
    elements.optimizationOutput.innerHTML = "";
    if (elements.advancedDetails?.parentElement) {
      const advancedSection = elements.advancedDetails.parentElement;
      advancedSection.classList.add("hidden");
    }
    return;
  }

  const { offerGroups } = offerContext();
  const comparison = state.parsed.source === "wizard-capture"
    ? compareWizardBasket({
      source: state.parsed.source,
      capturedAt: state.parsed.wizardCapturedAt,
      summary: state.parsed.wizardSummary,
      sellers: state.parsed.sellers,
      warnings: state.parsed.warnings,
      result: state.optimizationResult,
      demandGroups: offerGroups,
      variantPreferences: state.variantPreferences
    })
    : null;
  elements.optimizationSummary.innerHTML = candidateImpactTemplate() + optimizationSummaryTemplate(state.optimizationResult) + wizardComparisonTemplate(comparison);
  elements.optimizationSummary.querySelector("#confirmPlanButton")?.addEventListener("click", handleConfirmPlan);
  const warningEntries = buildResultWarnings(state.optimizationResult);

  let notesContent = "";
  if (warningEntries.length) {
    notesContent = warningBannerTemplate(state.optimizationResult, warningEntries);
  }
  elements.optimizationNotes.innerHTML = notesContent;
  elements.notesPanel.classList.toggle("hidden", notesContent.length === 0);

  elements.optimizationOutput.innerHTML = recommendationsTemplate(state.optimizationResult);

  const advancedContent = advancedDetailsTemplate(state.optimizationResult, offerGroups);
  if (elements.advancedDetails) {
    elements.advancedDetails.innerHTML = advancedContent;
    const advancedSection = elements.advancedDetails.parentElement;
    advancedSection.classList.toggle("hidden", !advancedContent.trim());
  }

  attachUnresolvedResolverHandlers();
}

let optimizationInProgress = false;

export function runOptimizationPlaceholder() {
  const { sellers, offerGroups } = offerContext();

  if (!sellers.length || !offerGroups.length) {
    state.optimizationResult = null;
    updateWorkflowStatus("No cart data", "warning", "Paste or import a Cardmarket cart to continue.");
    renderOptimizationViews();
    return;
  }

  const unresolved = unresolvedOfferRows(sellers);
  if (unresolved.length) {
    state.optimizationResult = null;
    state.optimizationStale = true;
    updateWorkflowStatus("Resolve missing values", "warning", `Enter a valid quantity and price for ${unresolved.map(row => `${row.context} (${row.field})`).join("; ")} before optimizing.`);
    renderOptimizationViews();
    return;
  }

  if (optimizationInProgress) return;
  optimizationInProgress = true;
  updateWorkflowStatus("Optimizing", "muted", "Checking sellers, shipping, and the usual Cardmarket chaos…");
  const button = elements.runOptimizationButton;
  if (button) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
  }

  // optimizeCart is synchronous; yield a frame first so the status and disabled button paint.
  // Hidden tabs never run animation frames, so there it only yields to the event loop.
  const afterPaint = (callback) => (document.hidden ? setTimeout(callback, 0) : requestAnimationFrame(() => setTimeout(callback, 0)));
  afterPaint(() => {
    try {
      state.optimizationStale = false;
      state.optimizationResult = runPlanOptimization();
      state.inputCollapsed = true;
      updateWorkflowStatus(
        state.optimizationResult.warnings.length ? "Plan needs review" : "Ready to buy",
        state.optimizationResult.warnings.length ? "warning" : "good",
        state.optimizationResult.warnings.length
          ? "Check the notes before buying."
          : "Your buy list is ready."
      );
      ui.render();
      elements.optimizationSummary.scrollIntoView({ behavior: "smooth", block: "start" });
    } finally {
      optimizationInProgress = false;
      if (button?.isConnected) {
        button.disabled = false;
        button.removeAttribute("aria-busy");
      }
    }
  });
}

export function updateOptimizationPreview() {
  state.optimizationResult = null;
  updateWorkflowStatus("Needs review", "warning", "Quantities changed. Re-optimize to update your plan.");
  elements.optimizationOutput.innerHTML = "";
  const sellers = state.parsed.sellers;
  const offerGroups = buildOfferGroups(sellers);
  if (state.parsed.source === "wizard-capture" && !state.activeDemandGroups) {
    state.desiredQuantityByCard = Object.fromEntries(offerGroups.map(group => [group.cardName, group.requiredQuantity]));
  }
  renderSummary(sellers, state.parsed.itemCount, offerGroups, sellers.reduce((sum, seller) => sum + Number(seller.total || 0), 0));
  elements.notesPanel.classList.add("hidden");
}

let _unresolvedHandlerRef = null;

export function attachUnresolvedResolverHandlers() {
  if (!elements.optimizationOutput) return;

  if (_unresolvedHandlerRef) {
    elements.optimizationOutput.removeEventListener("click", _unresolvedHandlerRef);
  }

  _unresolvedHandlerRef = (event) => {
    const btn = event.target.closest("[data-action='apply-unresolved']");
    if (!btn) return;

    const sellerIndex = Number(btn.dataset.sellerIndex);
    const form = btn.closest(".unresolved-fix-form");
    if (!form) return;

    const countrySelect = form.querySelector(".unresolved-country-select");
    const costInput = form.querySelector(".unresolved-cost-input");

    // Candidate-only sellers are rebuilt from their capture on every run, so fixes go there.
    const seller = state.parsed.sellers[sellerIndex] || candidateCaptureForSeller(sellerIndex);
    if (!seller) return;

    if (countrySelect && countrySelect.value) {
      seller.sellerCountry = countrySelect.value;
      seller.countrySource = "manual";
    }

    const overrideRaw = costInput ? costInput.value.trim() : "";
    if (overrideRaw !== "") {
      const parsed = parseFloat(overrideRaw);
      seller.shippingCostOverride = Number.isFinite(parsed) ? parsed : null;
    } else {
      seller.shippingCostOverride = null;
    }

    state.optimizationResult = runPlanOptimization();
    updateWorkflowStatus("Plan updated", "good", "Shipping resolved. Review the updated plan.");
    ui.render();

    // After render, scroll to the seller's form if it still exists (still unresolved), else to the summary
    const resolveAnchor = document.getElementById(`resolve-seller-${sellerIndex}`);
    if (resolveAnchor) {
      resolveAnchor.scrollIntoView({ behavior: "smooth", block: "center" });
    } else {
      elements.optimizationSummary?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  elements.optimizationOutput.addEventListener("click", _unresolvedHandlerRef);
}
