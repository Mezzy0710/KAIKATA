// Getting a cart in and resetting: incoming cart, sample, shipping data, parse, clear, Scryfall enrichment.
import { state, ui, elements } from "./app-context.mjs?v=20261218a";
import { host } from "./host.mjs?v=20261220b";
import { setMessage, updateWorkflowStatus } from "./view-helpers.mjs?v=20261218a";
import { parseExtractedCartPayload, decodeCartForgePayload } from "./importer.mjs?v=20261221a";
import { parseCart, buildShippingIndex, inferSellerCountry } from "./parser.mjs?v=20260924c";
import {
  buildOfferGroups,
  buildDefaultDesiredQuantities,
  getTotalCopies,
  unresolvedOfferRows
} from "./offer-groups.mjs?v=20261221a";
import { loadCandidatesFromExtension } from "./candidates-flow.mjs?v=20261218a";
import { enrichCardsWithReferencePrices } from "./scryfall.mjs?v=20260509m";
import { updateReferenceTooltips } from "./reference-prices.mjs?v=20261218a";

// Cart sent by the extension: chrome.storage on the extension page, URL hash on the website.
export async function loadIncomingCart() {
  const sourceParam = new URLSearchParams(window.location.search).get("source");
  state.extensionHintFromUrl = sourceParam === "cardmarket-extension";
  const payload = await host.loadIncomingCart();
  if (!payload) {
    if (state.extensionHintFromUrl) {
      state.inputSource = "extension";
      setMessage("Extension opened Kaikata, but no cart payload was found. Try importing again.");
      updateWorkflowStatus("Waiting for cart", "warning", "Use the extension import again, or paste your cart manually.");
      ui.render();
    }
    return;
  }

  importCartPayload(payload);
}

// A cart payload from the extension (storage hand-off or the panel reading the cart tab).
export function importCartPayload(payload) {
  elements.cartInput.value = JSON.stringify(payload, null, 2);
  if (payload?.url && typeof payload.url === "string") {
    state.cardmarketCartUrl = payload.url;
  }
  parseCurrentInput({ autoReveal: true });
}

export async function loadShippingData() {
  state.shippingDataState = "loading";
  updateOptimizeButton();
  try {
    const response = await fetch("./shipping_data.json", { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    state.shippingData = await response.json();
    state.shippingDataState = "loaded";
    updateOptimizeButton();
    ui.render();
  } catch (error) {
    state.shippingData = null;
    state.shippingDataState = "error";
    updateOptimizeButton();
    ui.render();
  }
}

export function updateOptimizeButton() {
  const { shippingDataState } = state;
  elements.parseButton.disabled = false;
  elements.parseButton.textContent = "Review cart";

  if (shippingDataState === "error" && !state.parsed.sellers?.length && !state.optimizationResult) {
    updateWorkflowStatus("Ready to parse", "warning", "Shipping data is unavailable here. Review still works.");
  }
}

export async function loadSampleCart() {
  try {
    const response = await fetch("./sample-cart-mobile.txt", { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    elements.cartInput.value = await response.text();
    parseCurrentInput();
  } catch (error) {
    setMessage("Could not load sample-cart-mobile.txt from this static directory.");
  }
}

export function parseCurrentInput(options = {}) {
  const { autoReveal = true } = options;
  if (elements.parseButton) {
    elements.parseButton.textContent = "Parsing…";
  }

  state.activeReferenceLookupToken += 1;
  state.priceReferences = {};
  state.scryallLookupInProgress = false;
  state.expandedCards = new Set();
  state.variantPreferences = {};
  state.activeDemandGroups = null;
  state.demandAmbiguities = [];
  state.demandWarnings = [];
  state.unknownWizardCosts = false;
  const imported = parseExtractedCartPayload(elements.cartInput.value, state.shippingData);
  const extensionDecoded = decodeCartForgePayload(elements.cartInput.value);
  state.inputSource = imported.ok || extensionDecoded.ok ? "extension" : "manual";

  if (imported.ok) {
    const fingerprint = JSON.stringify(imported.parsed.rawText || "");
    if (fingerprint && fingerprint === state.lastImportedFingerprint && state.parsed.sellerCount) {
      setMessage("Same extension payload received again. Existing review data was refreshed.");
    }
    state.lastImportedFingerprint = fingerprint;
  }

  state.parsed = imported.ok ? imported.parsed : parseCart(elements.cartInput.value, state.shippingData);
  state.unknownWizardCosts = imported.ok && imported.parsed.source === "wizard-capture";
  inferSellerCountryFromShippingMethod(state.parsed.sellers);
  state.reviewUnlocked = autoReveal;
  state.optimizationResult = null;
  state.optimizationStale = true;
  const warningText = state.parsed.warnings.length ? ` ${state.parsed.warnings.join(" ")}` : "";
  const offerGroups = buildOfferGroups(state.parsed.sellers);

  state.desiredQuantityByCard = buildDefaultDesiredQuantities(offerGroups);
  if (state.unknownWizardCosts) {
    // The Wizard selection itself defines the required copy counts; preserve those
    // quantities when its seller rows enter the existing optimizer.
    state.desiredQuantityByCard = Object.fromEntries(offerGroups.map(group => [group.cardName, group.requiredQuantity]));
  }

  const totalCopies = getTotalCopies(offerGroups);
  const unresolvedQuantityCount = unresolvedOfferRows(state.parsed.sellers).filter(row => row.field === "quantity").length;
  if (!state.parsed.sellerCount || !offerGroups.length) {
    if (!imported.ok && /CARTFORGE_CART=|^\s*\{/.test(String(elements.cartInput.value || "").trim())) {
      setMessage("Cart payload could not be read. Please re-import from the extension or paste plain cart text.");
    } else {
      setMessage("No cards or sellers detected. Paste the full Cardmarket cart or import from the extension.");
    }
    updateWorkflowStatus("Parse failed", "warning", "Try again with the complete cart.");
    updateOptimizeButton();
    ui.render();
    return;
  }
  const sourceText = imported.ok
    ? "Cart received from Cardmarket. No copy-paste required."
    : "Cart detected. No spreadsheet required.";
  const shippingDetected = state.parsed.sellers.some((seller) => seller.shippingMethod || Number.isFinite(Number(seller.shippingValue)));
  const copySummary = unresolvedQuantityCount
    ? `${totalCopies} known copies; ${unresolvedQuantityCount} row(s) need a quantity`
    : `${totalCopies} total copies`;
  setMessage(`${sourceText} We found ${state.parsed.sellerCount} seller(s), ${offerGroups.length} card(s), ${copySummary}. Shipping data ${shippingDetected ? "was" : "was not"} detected.${warningText}`);
  if (!autoReveal && imported.ok) {
    updateWorkflowStatus("Ready to review", state.parsed.warnings.length ? "warning" : "good", "Click Review cart to open Step 2.");
  } else {
    updateWorkflowStatus("Ready", state.parsed.warnings.length ? "warning" : "good", "Review cards and quantities, then optimize your buy plan.");
  }
  updateOptimizeButton();
  state.candidateSellers = [];
  state.candidateStats = null;
  state.candidateStatus = "checking";
  state.candidateSignature = "";
  state.candidateExcluded = { stale: 0, otherWantsList: 0 };
  state.candidateFallback = false;
  state.candidateImpact = null;
  ui.render();
  loadCandidatesFromExtension();

  // Trigger async Scryfall enrichment (non-blocking)
  if (state.parsed.source !== "wizard-capture" && state.referenceCheckEnabled && state.parsed.sellers.length > 0) {
    const lookupToken = state.activeReferenceLookupToken;
    enrichParserResultsWithScryfall(state.parsed.sellers, lookupToken).catch(error => {
      console.error('Scryfall enrichment failed:', error);
    });
  }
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

/**
 * Asynchronously enrich parsed cards with Scryfall reference prices
 *
 * @param {array} sellers - Array of seller objects from parsed cart
 * @param {number} lookupToken - Parse-scoped token to ignore stale async responses
 */
export async function enrichParserResultsWithScryfall(sellers, lookupToken) {
  state.scryallLookupInProgress = true;
  ui.render(); // Show loading state

  try {
    // Extract unique card names from all sellers
    const cardNames = new Set();
    sellers.forEach(seller => {
      seller.items.forEach(item => {
        if (item.cardName) {
          cardNames.add(item.cardName);
        }
      });
    });

    if (cardNames.size === 0) {
      return; // No cards to look up
    }

    // Bulk lookup with Scryfall
    const references = await enrichCardsWithReferencePrices([...cardNames]);

    if (lookupToken !== state.activeReferenceLookupToken) {
      return;
    }

    // Store in state, keyed by normalized name
    references.forEach((refData, normalizedKey) => {
      state.priceReferences[normalizedKey] = refData;
    });

  } catch (error) {
    console.error('Scryfall lookup failed:', error);
    // Don't break the app - just skip reference prices
  } finally {
    if (lookupToken !== state.activeReferenceLookupToken) {
      return;
    }
    state.scryallLookupInProgress = false;
    ui.render(); // Update UI with reference prices

    // Ensure all reference tooltips are updated with loaded data
    updateReferenceTooltips();
  }
}

export function clearInput() {
  elements.cartInput.value = "";
  state.parsed = parseCart("");
  state.optimizationResult = null;
  state.inputCollapsed = false;
  state.desiredQuantityByCard = {};
  state.optimizationStale = false;
  state.expandedCards = new Set();
  state.variantPreferences = {};
  state.activeDemandGroups = null;
  state.demandAmbiguities = [];
  state.demandWarnings = [];
  state.unknownWizardCosts = false;
  state.priceReferences = {}; // Clear reference prices
  state.scryallLookupInProgress = false;
  state.activeReferenceLookupToken += 1;
  state.inputSource = "manual";
  state.showManualFallback = false;
  state.lastImportedFingerprint = "";
  state.reviewUnlocked = false;
  state.cardmarketCartUrl = null;
  if (elements.parseButton) elements.parseButton.classList.remove("hidden");
  elements.desiredCardsSection?.removeAttribute("open");
  setMessage("Paste your Cardmarket cart. We'll handle the seller math.");
  updateWorkflowStatus("Ready to parse", "muted", "Next: review the detected cards and quantities.");
  ui.render();
}
