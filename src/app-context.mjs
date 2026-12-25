// Shared UI state: the one `state` object, the DOM `elements` map and the `ui` bus (ui.render is set by app.mjs, so modules never import the render function and the import graph stays acyclic).
import { parseCart } from "./parser.mjs?v=20261225z2";

export const state = {
  shippingData: null,
  shippingDataState: "loading", // "loading" | "loaded" | "error"
  parsed: parseCart(""),
  optimizationResult: null,
  inputCollapsed: false,
  desiredQuantityByCard: {},
  optimizationStale: false,
  expandedCards: new Set(),
  variantPreferences: {},
  // Reference price check feature
  priceReferences: {}, // Map<normalizedCardName, referencePriceData>
  scryallLookupInProgress: false, // Show loading state while fetching
  referenceCheckEnabled: true, // Can be disabled in settings (v2)
  activeReferenceLookupToken: 0,
  inputSource: "manual", // "manual" | "extension"
  showManualFallback: false,
  extensionHintFromUrl: false,
  lastImportedFingerprint: "",
  reviewUnlocked: false,
  cardmarketCartUrl: null,
  // Offers captured by the extension from sellers' wants-list pages (see src/candidates.mjs).
  candidateSellers: [],
  // Every Shopping Wizard result read in the last 24 hours (panel only, src/wizard-results.mjs).
  wizardResults: [],
  wantsLists: {}, // the stored wants lists, id → { capture } (panel only)
  candidateStats: null,
  // "idle" | "checking" | "unavailable" (no extension answer) | "none" | "loaded"
  candidateStatus: "idle",
  candidateSignature: "",
  // Captures the extension did not send: older than 24 h / from another wants list.
  candidateExcluded: { stale: 0, otherWantsList: 0 },
  // The cart has no wants-list ids (older extension or pasted cart): age rule only.
  candidateFallback: false,
  // Cart-only vs cart + wants stock, from the last optimization (src/candidate-impact.mjs).
  candidateImpact: null,
  activeDemandGroups: null,
  demandAmbiguities: [],
  demandWarnings: [],
  unknownWizardCosts: false
};

export const hasDom = typeof document !== "undefined";

export const elements = hasDom ? {
  panelBar: document.querySelector("#panelBar"),
  panelPageType: document.querySelector("#panelPageType"),
  panelMessage: document.querySelector("#panelMessage"),
  panelReadCartButton: document.querySelector("#panelReadCartButton"),
  cartInput: document.querySelector("#cartInput"),
  parseButton: document.querySelector("#parseButton"),
  loadSampleButton: document.querySelector("#loadSampleButton"),
  clearButton: document.querySelector("#clearButton"),
  editCartButton: document.querySelector("#editCartButton"),
  runOptimizationButton: document.querySelector("#runOptimizationButton"),
  desiredCardsReview: document.querySelector("#desiredCardsReview"),
  desiredCardsSection: document.querySelector("#desiredCardsSection"),
  summaryStrip: document.querySelector("#summaryStrip"),
  summarySection: document.querySelector("#summarySection"),
  optimizationSummary: document.querySelector("#optimizationSummary"),
  parseMessage: document.querySelector("#parseMessage"),
  inputEyebrow: document.querySelector("#inputEyebrow"),
  inputHeading: document.querySelector("#inputHeading"),
  inputDescription: document.querySelector("#inputDescription"),
  workflowHint: document.querySelector("#workflowHint"),
  inputEditor: document.querySelector("#inputEditor"),
  extensionImportCard: document.querySelector("#extensionImportCard"),
  cartInputFieldWrap: document.querySelector("#cartInputFieldWrap"),
  extensionManualFallbackToggle: document.querySelector("#extensionManualFallbackToggle"),
  inputSummary: document.querySelector("#inputSummary"),
  optimizationState: document.querySelector("#optimizationState"),
  optimizationNotes: document.querySelector("#optimizationNotes"),
  optimizationOutput: document.querySelector("#optimizationOutput"),
  recommendationSection: document.querySelector("#recommendationSection"),
  advancedDetails: document.querySelector("#advancedDetails"),
  notesPanel: document.querySelector("#notesPanel"),
  emptyStateTemplate: document.querySelector("#emptyStateTemplate")
} : {};

export const ui = { render: null };
