// Input step: copy, stepper, extension import section, input state, summary strip.
import { elements, state, ui } from "./app-context.mjs?v=20261225z2";
import { getTotalCopies } from "./offer-groups.mjs?v=20261225z2";
import { formatExtractedAtClock } from "./format.mjs?v=20261225z2";
import { escapeHtml } from "./utils.mjs";
import { formatMoney } from "./parser.mjs?v=20261225z2";
import { clearInput } from "./input-flow.mjs?v=20261225z2";
import { summaryCard } from "./view-helpers.mjs?v=20261225z2";

export function renderInputCopy() {
  if (!elements.inputHeading || !elements.inputDescription) {
    return;
  }
  if (elements.inputEyebrow) {
    elements.inputEyebrow.textContent = "STEP 1 — IMPORT";
  }
  elements.inputHeading.textContent = "Import Your Cart";
  elements.inputDescription.textContent = "Paste your Cardmarket cart text or import from the extension.";
}

export function renderStepper(sellers) {
  const stepper = document.querySelector("#appStepper");
  if (!stepper) return;

  const hasParsedData = sellers.length > 0;
  const hasResult = !!state.optimizationResult;

  let activeStep = 1;
  if (hasResult) {
    activeStep = 3;
  } else if (hasParsedData && state.reviewUnlocked) {
    activeStep = 2;
  }

  stepper.querySelectorAll(".stepper-item").forEach((item) => {
    const step = Number(item.dataset.step);
    item.classList.remove("active", "done");
    if (step < activeStep) {
      item.classList.add("done");
    } else if (step === activeStep) {
      item.classList.add("active");
    }
  });

  stepper.querySelectorAll(".stepper-line").forEach((line) => {
    const fromStep = Number(line.dataset.from);
    line.classList.toggle("done", fromStep < activeStep);
  });
}

export function renderExtensionImportSection(sellers, offerGroups) {
  const cardEl = elements.extensionImportCard;
  const wrap = elements.cartInputFieldWrap;
  const toggleSlot = elements.extensionManualFallbackToggle;
  if (!cardEl || !wrap) {
    return;
  }

  if (toggleSlot) {
    toggleSlot.classList.add("hidden");
    toggleSlot.innerHTML = "";
  }

  const isExtension = state.inputSource === "extension";
  const parseOk = sellers.length > 0;

  if (!isExtension) {
    cardEl.classList.add("hidden");
    cardEl.innerHTML = "";
    wrap.classList.remove("hidden");
    return;
  }

  const showSuccessCard = parseOk && !state.showManualFallback;
  const showFailCard = !parseOk;
  const showTextarea = showFailCard || state.showManualFallback;

  wrap.classList.toggle("hidden", !showTextarea);

  const sellerCount = sellers.length;
  const cardTypes = offerGroups.length;
  const totalCopies = getTotalCopies(offerGroups);
  const clock = formatExtractedAtClock(state.parsed.extractedAt || "");
  const summaryParts = [
    `${sellerCount} seller${sellerCount === 1 ? "" : "s"}`,
    `${cardTypes} card${cardTypes === 1 ? "" : "s"}`,
    `${totalCopies} total copies`
  ];
  if (clock) {
    summaryParts.push(`extracted at ${clock}`);
  }
  const summaryLine = summaryParts.join(" · ");

  if (showSuccessCard) {
    cardEl.classList.remove("hidden");
    cardEl.innerHTML = `
      <div class="input-summary-card panel" role="region" aria-label="Extension import status">
        <div class="input-summary-copy">
          <span class="status-pill good">${escapeHtml("Cart received")}</span>
          <h3>${escapeHtml("Import Your Cart")}</h3>
          <p>${escapeHtml(summaryLine)}</p>
          <button type="button" class="ghost-button extension-import-toggle" data-action="toggle-extension-manual">${escapeHtml("Paste manually instead ↓")}</button>
        </div>
      </div>
    `;
    const revealBtn = cardEl.querySelector("[data-action=\"toggle-extension-manual\"]");
    revealBtn?.addEventListener("click", () => {
      state.showManualFallback = true;
      ui.render();
    });
    return;
  }

  cardEl.classList.add("hidden");
  cardEl.innerHTML = "";

  if (showFailCard) {
    cardEl.classList.remove("hidden");
    cardEl.innerHTML = `
      <div class="input-summary-card panel" role="alert">
        <div class="input-summary-copy">
          <span class="status-pill warning">${escapeHtml("Import failed")}</span>
          <p>${escapeHtml("Kaikata couldn't read the cart data. Try importing again or paste manually below.")}</p>
        </div>
      </div>
    `;
    return;
  }

  if (parseOk && state.showManualFallback && toggleSlot) {
    toggleSlot.classList.remove("hidden");
    toggleSlot.innerHTML = `<button type="button" class="ghost-button extension-import-toggle" data-action="hide-extension-manual">${escapeHtml("Hide raw data ↑")}</button>`;
    toggleSlot.querySelector("[data-action=\"hide-extension-manual\"]")?.addEventListener("click", () => {
      state.showManualFallback = false;
      ui.render();
    });
  }
}

export function renderInputState(sellers, parsedTotal, offerGroups) {
  const canCollapse = state.inputCollapsed && state.optimizationResult && sellers.length;
  elements.inputEditor.classList.toggle("hidden", Boolean(canCollapse));
  elements.inputSummary.classList.toggle("hidden", !canCollapse);

  if (!canCollapse) {
    elements.inputSummary.innerHTML = "";
    renderExtensionImportSection(sellers, offerGroups);
    // Hide "Review cart" when extension import succeeded — Step 2 is already revealed
    const isExtensionSuccess = state.inputSource === "extension"
      && sellers.length > 0
      && !state.showManualFallback;
    if (elements.parseButton) {
      elements.parseButton.classList.toggle("hidden", isExtensionSuccess);
    }
    return;
  }

  if (elements.extensionImportCard) {
    elements.extensionImportCard.innerHTML = "";
    elements.extensionImportCard.classList.add("hidden");
  }
  if (elements.cartInputFieldWrap) {
    elements.cartInputFieldWrap.classList.remove("hidden");
  }
  if (elements.extensionManualFallbackToggle) {
    elements.extensionManualFallbackToggle.classList.add("hidden");
    elements.extensionManualFallbackToggle.innerHTML = "";
  }

  elements.inputSummary.innerHTML = `
    <div class="input-summary-card">
      <div class="input-summary-copy">
        <span class="status-pill good">Cart parsed</span>
        <h3>Shopping list ready</h3>
        <p>${escapeHtml(`${sellers.length} seller${sellers.length === 1 ? "" : "s"} detected, ${state.parsed.itemCount} offer${state.parsed.itemCount === 1 ? "" : "s"} parsed, original total ${formatMoney(parsedTotal)}.`)}</p>
      </div>
      <div class="button-row input-summary-actions">
        <button id="editCartButton" class="ghost-button" type="button">${state.inputSource === "extension" ? "Replace Imported Cart" : "Edit Pasted Cart"}</button>
        <button id="clearButtonCompact" class="ghost-button" type="button">Clear</button>
      </div>
    </div>
  `;

  elements.editCartButton = document.querySelector("#editCartButton");
  if (elements.editCartButton) {
    elements.editCartButton.addEventListener("click", () => {
      state.inputCollapsed = false;
      ui.render();
    });
  }

  const compactClear = document.querySelector("#clearButtonCompact");
  if (compactClear) {
    compactClear.addEventListener("click", clearInput);
  }
}

export function renderSummary(sellers, itemCount, offerGroups, parsedTotal) {
  const ambiguousCount = sellers.filter((seller) => seller.countryInference?.ambiguous).length;
  const unknownCountryCount = sellers.filter((seller) => !seller.sellerCountry || seller.sellerCountry === "Unknown").length;
  const pricedOfferCount = sellers.reduce((sum, seller) => sum + seller.items.filter((item) => Number.isFinite(Number(item.price))).length, 0);
  const warningCount = ambiguousCount + unknownCountryCount + state.parsed.warnings.length;

  const inputSourceLabel = state.inputSource === "extension" ? "Extension import" : "Manual paste";
  const shippingDetected = sellers.some((seller) => seller.shippingMethod || Number.isFinite(Number(seller.shippingValue)));
  if (elements.summaryStrip) {
    elements.summaryStrip.innerHTML = [
      summaryCard(sellers.length ? "Parsed successfully" : "Waiting for cart", sellers.length ? "Ready" : "Idle", sellers.length ? "good" : "muted"),
      summaryCard("Input source", inputSourceLabel, state.inputSource === "extension" ? "good" : "muted"),
      summaryCard("Sellers", sellers.length, sellers.length ? "good" : "muted"),
      summaryCard("Offers", itemCount, itemCount ? "good" : "muted"),
      summaryCard("Total copies", getTotalCopies(offerGroups), itemCount ? "good" : "muted"),
      summaryCard("Shipping detected", shippingDetected ? "Yes" : "No", shippingDetected ? "good" : "warning"),
      summaryCard("Prices found", pricedOfferCount, pricedOfferCount ? "good" : "muted"),
      summaryCard("Shipping data", state.shippingData ? "Ready" : "Missing", state.shippingData ? "good" : "warning"),
      summaryCard("Warnings", warningCount ? `${warningCount} to review` : "Clear", warningCount ? "warning" : "good")
    ].join("");
  }
}
