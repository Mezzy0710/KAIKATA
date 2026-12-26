// Getting a cart in and resetting: the cart payload, shipping data, parse, clear.
import { state, ui, elements } from "./app-context.mjs?v=20261226p1";
import { parseExtractedCartPayload } from "./importer.mjs?v=20261226p1";
import { parseCart, buildShippingIndex, inferSellerCountry } from "./parser.mjs?v=20261226p1";
import { buildOfferGroups, buildDefaultDesiredQuantities } from "./offer-groups.mjs?v=20261226p1";
import { loadCandidatesFromExtension } from "./candidates-flow.mjs?v=20261226p1";

// A cart payload from the extension (handed over by the cart page, or read by the panel).
export function importCartPayload(payload) {
  elements.cartInput.value = JSON.stringify(payload, null, 2);
  if (payload?.url && typeof payload.url === "string") {
    state.cardmarketCartUrl = payload.url;
  }
  parseCurrentInput();
}

export async function loadShippingData() {
  state.shippingDataState = "loading";
  try {
    const response = await fetch("./shipping_data.json", { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    state.shippingData = await response.json();
    state.shippingDataState = "loaded";
  } catch (error) {
    state.shippingData = null;
    state.shippingDataState = "error";
  }
  ui.render();
}

function resetCartState() {
  state.optimizationResult = null;
  state.variantPreferences = {};
  state.activeDemandGroups = null;
  state.demandAmbiguities = [];
  state.demandWarnings = [];
  state.unknownWizardCosts = false;
}

// Reads the stored cart text (the payload as JSON; an older save may hold plain cart text).
export function parseCurrentInput() {
  resetCartState();
  const imported = parseExtractedCartPayload(elements.cartInput.value, state.shippingData);
  state.parsed = imported.ok ? imported.parsed : parseCart(elements.cartInput.value, state.shippingData);
  state.unknownWizardCosts = imported.ok && imported.parsed.source === "wizard-capture";
  inferSellerCountryFromShippingMethod(state.parsed.sellers);
  state.optimizationStale = true;
  const offerGroups = buildOfferGroups(state.parsed.sellers);
  // A Wizard selection itself defines the required copy counts.
  state.desiredQuantityByCard = state.unknownWizardCosts
    ? Object.fromEntries(offerGroups.map(group => [group.cardName, group.requiredQuantity]))
    : buildDefaultDesiredQuantities(offerGroups);
  if (!state.parsed.sellerCount || !offerGroups.length) {
    ui.render();
    return;
  }
  state.candidateSellers = [];
  state.candidateStats = null;
  state.candidateStatus = "checking";
  state.candidateSignature = "";
  state.candidateExcluded = { stale: 0, otherWantsList: 0 };
  state.candidateFallback = false;
  state.candidateImpact = null;
  ui.render();
  loadCandidatesFromExtension();
}

export function inferSellerCountryFromShippingMethod(sellers) {
  if (!state.shippingData) {
    return;
  }
  const shippingIndex = buildShippingIndex(state.shippingData);
  if (!shippingIndex.length) {
    return;
  }
  sellers.forEach(seller => {
    if (seller.sellerCountry && seller.sellerCountry !== "Unknown") {
      return;
    }
    if (!seller.shippingMethod) {
      return;
    }
    const shippingVal = (seller.shippingValue !== undefined && seller.shippingValue !== null)
      ? Number(seller.shippingValue)
      : null;
    const inference = inferSellerCountry(
      seller.shippingMethod,
      shippingVal,
      seller.trackingStatus || "unknown",
      shippingIndex
    );
    if (inference.confidence >= 0.9 && !inference.ambiguous && inference.country) {
      console.info(`[Kaikata] Inferred country "${inference.country}" for seller "${seller.sellerName}" from shipping method`);
      seller.sellerCountry = inference.country;
      seller.countrySource = "inferred";
      seller.countryInference = inference;
    } else {
      console.info(`[Kaikata] Could not confidently infer country for seller "${seller.sellerName}" (confidence: ${inference.confidence}, ambiguous: ${inference.ambiguous})`);
    }
  });
}

export function clearInput() {
  elements.cartInput.value = "";
  state.parsed = parseCart("");
  resetCartState();
  state.desiredQuantityByCard = {};
  state.optimizationStale = false;
  state.cardmarketCartUrl = null;
  ui.render();
}
