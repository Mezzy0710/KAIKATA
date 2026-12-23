// Wants-stock candidates: build the optimizer context, run, load from the extension.
import { state, ui } from "./app-context.mjs?v=20261218a";
import { buildOfferGroups, normalizeOfferKey, makeVariantKey } from "./offer-groups.mjs?v=20261221a";
import { mergeCandidateOffers, normalizeSellerName } from "./candidates.mjs?v=20260926b";
import { optimizeWithCandidates } from "./candidate-impact.mjs?v=20261221a";
import { optimizeCart } from "./cart-optimizer.mjs?v=20261221a";
import { host } from "./host.mjs?v=20261221b";
import { updateWorkflowStatus } from "./view-helpers.mjs?v=20261218a";
import { adaptSelectedWants, candidateOfferEligible } from "./offer-demand-adapter.mjs?v=20261222a";

// "Skip, plan with the cart only" in the side panel: saved captures stay out of the plan.
// Always false on the website and in the app tab. Returns whether it changed.
let cartOnly = false;
export function setPlanCartOnly(value) {
  const changed = cartOnly !== Boolean(value);
  cartOnly = Boolean(value);
  return changed;
}
const planCaptures = () => cartOnly ? [] : state.candidateSellers;

// The one merge of captures into the cart's offers, with the user's demand and preferences.
export function mergeStock(sellers, offerGroups, captures) {
  return mergeCandidateOffers({
    cartSellers: sellers,
    offerGroups,
    candidateSellers: captures,
    cardKey: (name) => normalizeOfferKey(name),
    variantKey: makeVariantKey,
    variantPreferences: state.variantPreferences,
    candidateEligible: ({ group, offer }) => candidateOfferEligible({
      want: group.selectedWant,
      offer,
      allowedUnknownReasons: group.allowedUnknownWantReasons || []
    })
  });
}

// Cart offers plus wants-page candidates captured by the extension (if any).
export function offerContext() {
  const sellers = state.parsed.sellers || [];
  const offerGroups = state.activeDemandGroups || buildOfferGroups(sellers);
  const captures = planCaptures();
  if (!captures.length) {
    return { sellers, offerGroups, stats: null };
  }
  const context = mergeStock(sellers, offerGroups, captures);
  state.candidateStats = context.stats;
  return context;
}

// Optimizes the cart alone and, with wants stock, cart + stock; shows the stock plan
// only when it beats the cart (src/candidate-impact.mjs). Returns the plan to show.
export function runPlanOptimization() {
  const sellers = state.parsed.sellers || [];
  const cart = { sellers, offerGroups: state.activeDemandGroups || buildOfferGroups(sellers) };
  const captures = planCaptures();
  const merged = captures.length ? offerContext() : null;
  const { result, impact } = optimizeWithCandidates({
    cart,
    merged,
    optimize: optimizeCart,
    captures,
    excluded: state.candidateExcluded,
    fallback: state.candidateFallback
  });
  state.candidateImpact = impact;
  if (state.demandAmbiguities.length) {
    result.warnings.push(`${state.demandAmbiguities.length} want row(s) need review; unresolved restrictions were not relaxed.`);
  }
  if (impact.timings?.candidateMs !== null) {
    console.info("[KAIKATA] cart-only vs cart + wants stock", impact.state, impact.timings);
  }
  return result;
}

export function applyWantsCapture(capture, overrides = {}) {
  const base = buildOfferGroups(state.parsed.sellers || []);
  const adapted = adaptSelectedWants({ capture, offerGroups: base, overrides });
  state.activeDemandGroups = adapted.groups;
  state.desiredQuantityByCard = adapted.desiredQuantityByCard;
  state.demandAmbiguities = adapted.ambiguities;
  state.demandWarnings = adapted.warnings;
  state.optimizationResult = null;
  state.optimizationStale = true;
  state.candidateImpact = null;
  ui.render();
  return adapted;
}

// Asks the extension for wants-page captures: after every cart import, and again when
// captures change (extension page) or the user comes back to this tab (website).

export async function loadCandidatesFromExtension({ onReturn = false } = {}) {
  if (!state.parsed.sellers?.length) return;
  const parsedAtRequest = state.parsed;
  // The extension only sends captures < 24 h old from the cart's wants list(s).
  const response = await host.getCandidates({ wantsListIds: state.parsed.wantsListIds || [] });
  if (state.parsed !== parsedAtRequest) return;
  const received = response.ok ? response.sellers || [] : [];
  // Extension 1.1.x flags stale captures instead of filtering them.
  const staleFlagged = received.filter((capture) => capture.stale).length;
  const sellers = received.filter((capture) => !capture.stale);
  const excluded = {
    stale: (Number(response.excluded?.stale) || 0) + staleFlagged,
    otherWantsList: Number(response.excluded?.otherWantsList) || 0
  };
  const signature = `${sellers.map((capture) => `${capture.sellerName}|${capture.capturedAt}|${capture.offers?.length}`).join(";")}#${excluded.stale}/${excluded.otherWantsList}`;
  if (onReturn && (!response.ok || signature === state.candidateSignature)) return;
  state.candidateSignature = signature;
  state.candidateExcluded = excluded;
  state.candidateFallback = Boolean(response.ok && (response.fallback ?? !(state.parsed.wantsListIds || []).length));
  if (onReturn && state.optimizationResult && !cartOnly) {
    state.optimizationStale = true;
    updateWorkflowStatus("Needs review", "warning", "Captured offers changed. Re-optimize to use them.");
  }
  if (!sellers.length) {
    state.candidateSellers = [];
    state.candidateStats = null;
    state.candidateStatus = response.ok ? "none" : "unavailable";
    ui.render();
    return;
  }
  state.candidateStatus = "loaded";
  state.candidateSellers = sellers;
  const { stats } = offerContext();
  console.info("[KAIKATA] wants-page candidates", stats);
  if (!cartOnly) state.optimizationStale = true;
  ui.render();
}

export function candidateCaptureForSeller(sellerIndex) {
  const seller = state.optimizationResult?.usedSellers.find((entry) => entry.sellerIndex === sellerIndex)?.seller;
  return seller ? state.candidateSellers.find((capture) => normalizeSellerName(capture.sellerName) === normalizeSellerName(seller.sellerName)) : null;
}
