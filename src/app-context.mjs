// Shared UI state: the one `state` object, the DOM `elements` map and the `ui` bus (ui.render is set by app.mjs, so modules never import the render function and the import graph stays acyclic).
import { parseCart } from "./parser.mjs?v=20261225m5";

export const state = {
  shippingData: null,
  shippingDataState: "loading", // "loading" | "loaded" | "error"
  parsed: parseCart(""),
  optimizationResult: null,
  desiredQuantityByCard: {},
  optimizationStale: false,
  variantPreferences: {},
  inputSource: "manual", // "manual" | "extension"
  showManualFallback: false,
  lastImportedFingerprint: "",
  cardmarketCartUrl: null,
  // Offers captured by the extension from sellers' wants-list pages (see src/candidates.mjs).
  candidateSellers: [],
  cardPages: [], // offers read on the pages of single cards (card-offers.mjs)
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
  cartInput: document.querySelector("#cartInput"),
  optimizationOutput: document.querySelector("#optimizationOutput")
} : {};

export const ui = { render: null };
