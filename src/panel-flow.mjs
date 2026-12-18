// The extension side panel: page type, "Read cart" from the active tab, and a state that
// survives navigation and reload (backlog S1.1, S1.3, S3.2). Does nothing on the website or
// in the app tab (host.surface !== "panel").
//
// Persistence hooks into render: app.mjs calls schedulePanelPersist() after every render, and
// the review area's change/click events call it too (quantity edits do not always re-render).
// What is saved is the cart text plus the user's choices; the parsed cart, the optimization
// and the reference prices are recomputed on restore, so a new app version never reads stale
// derived data.
import { state, elements } from "./app-context.mjs?v=20261218a";
import { host } from "./host.mjs?v=20261218c";
import { createStore } from "./store.mjs?v=20261218a";
import { detectPageType } from "./page-type.mjs?v=20261218a";
import { setMessage } from "./view-helpers.mjs?v=20261218a";
import { importCartPayload, parseCurrentInput } from "./input-flow.mjs?v=20261218a";
import { runOptimizationPlaceholder } from "./optimize-run.mjs?v=20261218a";

const PERSIST_DELAY_MS = 400;

let store = null;
let persistEnabled = false;
let persistTimer = null;
let lastSavedSignature = "";

export function isPanel() {
  return host.kind === "extension" && host.surface === "panel";
}

// Called by boot once the shipping data is loaded, before an incoming cart is read.
export async function initPanel() {
  if (!isPanel()) return false;
  store = createStore({ storage: host.storage });
  try {
    await store.init();
  } catch (error) {
    console.warn("[KAIKATA] Store migration failed.", error);
  }

  elements.panelBar?.classList.remove("hidden");
  document.body.classList.add("surface-panel");
  elements.panelReadCartButton?.addEventListener("click", readCartFromActivePage);
  elements.panelOpenTabButton?.addEventListener("click", () => host.openInTab());
  host.onActivePageChanged(refreshActivePage);
  // Quantity and variant edits change state without a full render.
  for (const type of ["change", "click"]) {
    elements.desiredCardsReview?.addEventListener(type, () => schedulePanelPersist());
  }

  await restorePanelState();
  persistEnabled = true;
  await refreshActivePage();
  return true;
}

export async function refreshActivePage() {
  if (!isPanel()) return;
  const page = await host.getActivePage();
  const info = detectPageType(page.url);
  if (elements.panelPageType) {
    elements.panelPageType.textContent = info.label;
    elements.panelPageType.className = `status-pill ${info.type === "other" ? "muted" : "info"}`;
  }
  if (elements.panelReadCartButton) {
    elements.panelReadCartButton.disabled = info.type !== "cart";
  }
  setPanelMessage(info.type === "cart"
    ? ""
    : info.type === "other"
      ? "Open your Cardmarket cart, then read it here."
      : `${info.label} pages are not read yet. Open your Cardmarket cart to continue.`);
  return info;
}

export async function readCartFromActivePage() {
  const button = elements.panelReadCartButton;
  if (button) button.disabled = true;
  setPanelMessage("Reading the cart…");
  const result = await host.readActiveCart();
  if (button) button.disabled = false;
  if (!result.ok) {
    // "Cardmarket page changed" must be loud: nothing was imported.
    setPanelMessage(result.error || "Could not read the cart.");
    if (result.code === "page-changed") setMessage(result.error);
    return result;
  }
  setPanelMessage("");
  importCartPayload(result.payload);
  return result;
}

function setPanelMessage(text) {
  if (elements.panelMessage) elements.panelMessage.textContent = text;
}

// ── persistence ──────────────────────────────────────────────────────────────────────────

export function buildPanelSnapshot() {
  return {
    cartText: String(elements.cartInput?.value || ""),
    desiredQuantityByCard: state.desiredQuantityByCard,
    variantPreferences: state.variantPreferences,
    inputSource: state.inputSource,
    lastImportedFingerprint: state.lastImportedFingerprint,
    cardmarketCartUrl: state.cardmarketCartUrl,
    showManualFallback: state.showManualFallback,
    wasOptimized: Boolean(state.optimizationResult)
  };
}

export function schedulePanelPersist() {
  if (!store || !persistEnabled) return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistPanelState, PERSIST_DELAY_MS);
}

async function persistPanelState() {
  if (!store || !persistEnabled) return;
  const snapshot = buildPanelSnapshot();
  const hasCart = Boolean(state.parsed?.sellerCount) && snapshot.cartText.trim();
  const signature = hasCart ? JSON.stringify(snapshot) : "";
  if (signature === lastSavedSignature) return;
  lastSavedSignature = signature;
  try {
    if (hasCart) await store.savePanelState(snapshot);
    else await store.clearPanelState();
  } catch (error) {
    console.warn("[KAIKATA] Could not save the panel state.", error);
  }
}

async function restorePanelState() {
  let saved = null;
  try {
    saved = await store.loadPanelState();
  } catch {
    saved = null;
  }
  if (!saved) return false;
  const data = saved.state;
  elements.cartInput.value = data.cartText;
  if (typeof data.cardmarketCartUrl === "string") state.cardmarketCartUrl = data.cardmarketCartUrl;
  // Re-parsing is what keeps the restored cart consistent with this version of the parser.
  parseCurrentInput({ autoReveal: true });
  if (data.desiredQuantityByCard && typeof data.desiredQuantityByCard === "object") {
    state.desiredQuantityByCard = { ...state.desiredQuantityByCard, ...data.desiredQuantityByCard };
  }
  if (data.variantPreferences && typeof data.variantPreferences === "object") {
    state.variantPreferences = data.variantPreferences;
  }
  if (typeof data.showManualFallback === "boolean") state.showManualFallback = data.showManualFallback;
  lastSavedSignature = JSON.stringify(buildPanelSnapshot());
  if (data.wasOptimized && state.parsed?.sellerCount && state.shippingData) {
    runOptimizationPlaceholder();
  } else {
    state.optimizationStale = true;
  }
  return true;
}
