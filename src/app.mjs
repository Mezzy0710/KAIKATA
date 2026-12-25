import { initScryallCache } from "./scryfall.mjs?v=20261225z1";
import { host } from "./host.mjs?v=20261225z1";
import { state, hasDom, elements, ui } from "./app-context.mjs?v=20261225z1";
import { initWatchlistUi } from "./watchlist-ui.mjs?v=20261225z1";
import {
  buildOfferGroups,
  makeVariantKey,
  buildDefaultDesiredQuantities,
  getTotalCopies,
  normalizeOfferKey
} from "./offer-groups.mjs?v=20261225z1";
import { normalizeReferenceKey } from "./reference-prices.mjs?v=20261225z1";
import {
  buildInitialAssignment,
  scoreSelection,
  isBetterScore,
  groupSelectedOffersBySeller
} from "./optimizer-search.mjs?v=20261225z1";
import { optimizeCart } from "./cart-optimizer.mjs?v=20261225z1";
import { sellerPlanTemplate, recommendationOfferRowTemplate } from "./view-seller-plan.mjs?v=20261225z1";
import {
  optimizationSummaryTemplate,
  resultSummaryTemplate,
  warningBannerTemplate,
  buildResultWarnings,
  droppedSellersTemplate,
  advancedDetailsTemplate
} from "./view-results.mjs?v=20261225z1";
import {
  buildCurrentConfirmedPlan,
  sendCurrentConfirmedPlanToExtension,
  buildBuyingPlanText
} from "./plan-confirm.mjs?v=20261225z1";
import { offerContext, loadCandidatesFromExtension } from "./candidates-flow.mjs?v=20261225z1";
import {
  loadIncomingCart,
  loadShippingData,
  loadSampleCart,
  parseCurrentInput,
  clearInput
} from "./input-flow.mjs?v=20261225z1";
import {
  renderInputCopy,
  renderStepper,
  renderInputState,
  renderSummary
} from "./view-input.mjs?v=20261225z1";
import { desiredCardsTableTemplate } from "./view-review.mjs?v=20261225z1";
import { renderOptimizationViews } from "./optimize-run.mjs?v=20261225z1";
import { initPanel, renderPanelSteps, schedulePanelPersist } from "./panel-flow.mjs?v=20261225z1";
import {
  renderDesiredCards,
  handleReviewChange,
  handleReviewClick,
  handleDesiredQuantityChange,
  handleDesiredQuantityClick
} from "./view-review-handlers.mjs?v=20261225z1";

ui.render = render;

if (hasDom) {
  boot();
}

async function boot() {
  window.__cartforgeParse = parseCurrentInput;
  window.__cartforgeBuildConfirmedPlan = buildCurrentConfirmedPlan;
  window.__cartforgeSendConfirmedPlan = sendCurrentConfirmedPlanToExtension;

  // Initialize Scryfall cache for reference price lookups
  if (state.referenceCheckEnabled) {
    initScryallCache().catch(error => {
      console.error('Failed to initialize Scryfall cache:', error);
    });
  }

  elements.parseButton.addEventListener("click", () => parseCurrentInput({ autoReveal: true }));
  // Extension page: storage change events. Website: coming back to this tab.
  host.onCandidatesChanged(() => loadCandidatesFromExtension({ onReturn: true }));
  host.onIncomingCart(() => loadIncomingCart());
  if (elements.loadSampleButton) {
    elements.loadSampleButton.addEventListener("click", loadSampleCart);
  }
  elements.clearButton.addEventListener("click", clearInput);
  elements.desiredCardsReview.addEventListener("change", handleDesiredQuantityChange);
  elements.desiredCardsReview.addEventListener("click", handleDesiredQuantityClick);
  elements.desiredCardsReview.addEventListener("change", handleReviewChange);
  elements.desiredCardsReview.addEventListener("click", handleReviewClick);

  await loadShippingData();
  await initPanel();
  await initWatchlistUi();
  await loadIncomingCart();
  render();
}

function render() {
  const sellers = state.parsed.sellers || [];
  const itemCount = sellers.reduce((sum, seller) => sum + seller.items.length, 0);
  const { offerGroups } = offerContext();
  const parsedTotal = sellers.reduce((sum, seller) => sum + Number(seller.total || 0), 0);
  const hasParsedData = sellers.length > 0;
  const hasOptimization = Boolean(state.optimizationResult);

  const showReviewStep = hasParsedData && state.reviewUnlocked;
  elements.desiredCardsSection?.classList.toggle("hidden", !showReviewStep);
  if (showReviewStep && elements.desiredCardsSection) {
    elements.desiredCardsSection.classList.add("step-active");
    // Remove accent on first click
    const removeAccent = () => {
      elements.desiredCardsSection?.classList.remove("step-active");
      elements.desiredCardsSection?.removeEventListener("click", removeAccent);
    };
    elements.desiredCardsSection.addEventListener("click", removeAccent);
  }
  elements.summarySection?.classList.toggle("hidden", !hasOptimization);
  elements.recommendationSection?.classList.toggle("hidden", !hasOptimization);

  renderStepper(sellers);
  renderInputCopy();
  renderInputState(sellers, parsedTotal, offerGroups);
  renderSummary(sellers, itemCount, offerGroups, parsedTotal);
  renderDesiredCards(offerGroups);
  renderOptimizationViews();
  renderPanelSteps();
  schedulePanelPersist();
}

export const __testing = {
  state,
  advancedDetailsTemplate,
  buildDefaultDesiredQuantities,
  buildInitialAssignment,
  buildOfferGroups,
  buildBuyingPlanText,
  buildResultWarnings,
  desiredCardsTableTemplate,
  droppedSellersTemplate,
  getTotalCopies,
  resultSummaryTemplate,
  groupSelectedOffersBySeller,
  isBetterScore,
  makeVariantKey,
  normalizeOfferKey,
  normalizeReferenceKey,
  optimizeCart,
  optimizationSummaryTemplate,
  recommendationOfferRowTemplate,
  scoreSelection,
  sellerPlanTemplate,
  warningBannerTemplate
};

