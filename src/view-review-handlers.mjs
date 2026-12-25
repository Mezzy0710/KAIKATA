// Review area: render, click/change handlers, and the seller breakdown it renders.
import { elements, state, ui } from "./app-context.mjs?v=20261225z1";
import { escapeHtml } from "./utils.mjs";
import {
  candidateStatusTemplate,
  referenceStatusTemplate,
  desiredCardsTableTemplate,
  cardVariantHint,
  variantBodyTemplate
} from "./view-review.mjs?v=20261225z1";
import { runOptimizationPlaceholder, updateOptimizationPreview } from "./optimize-run.mjs?v=20261225z1";
import { coerceItemField, coerceSellerField } from "./format.mjs?v=20261225z1";
import { buildOfferGroups } from "./offer-groups.mjs?v=20261225z1";
import { offerContext } from "./candidates-flow.mjs?v=20261225z1";

export function renderDesiredCards(offerGroups) {
  elements.desiredCardsReview.innerHTML = "";

  if (!offerGroups.length) {
    return;
  }
  elements.desiredCardsSection?.setAttribute("open", "true");

  const detectedTotal = Object.values(state.desiredQuantityByCard).reduce((sum, qty) => sum + qty, 0);
  const selectedTotal = Object.values(state.desiredQuantityByCard).filter(qty => qty > 0).length;
  const actionLabel = state.optimizationStale || !state.optimizationResult ? "Optimize your cart" : "Re-optimize your cart";

  elements.desiredCardsReview.insertAdjacentHTML("beforeend", `
    <div class="review-action-bar">
      <div class="review-action-copy review-action-pills">
        <span class="status-pill info">${escapeHtml(`${selectedTotal} Cards`)}</span>
        <span class="status-pill muted">${escapeHtml(`${detectedTotal} Total Copies`)}</span>
        <span class="status-pill muted">Best cart total beats best single-card prices</span>
      </div>
      <div class="review-cta-group">
        <button id="runOptimizationButton" class="primary-button run-button" type="button">${escapeHtml(actionLabel)}</button>
      </div>
    </div>
    ${candidateStatusTemplate()}
    ${referenceStatusTemplate()}
    ${desiredCardsTableTemplate(offerGroups)}
  `);

  elements.runOptimizationButton = document.querySelector("#runOptimizationButton");
  elements.runOptimizationButton?.addEventListener("click", runOptimizationPlaceholder);

  const cardSearchInput = document.querySelector("#cardSearchInput");
  const cardCountBadge = document.querySelector("#cardCountBadge");
  if (cardSearchInput) {
    cardSearchInput.addEventListener("input", (e) => {
      const query = e.target.value.toLowerCase();
      const cards = document.querySelectorAll(".card-accordion");
      let visibleCount = 0;

      cards.forEach((card) => {
        const name = (card.dataset.cardName || "").toLowerCase();
        const isMatch = name.includes(query);
        card.style.display = isMatch ? "" : "none";
        if (isMatch) visibleCount += 1;
      });

      if (cardCountBadge) {
        cardCountBadge.textContent = `${visibleCount}/${offerGroups.length} cards`;
      }
    });
  }
}

export function handleReviewChange(event) {
  const sellerScope = event.target.closest("[data-seller-index]");
  if (!sellerScope) {
    return;
  }

  const sellerIndex = Number.parseInt(sellerScope.dataset.sellerIndex, 10);
  const seller = state.parsed.sellers[sellerIndex];
  const itemRow = event.target.closest("[data-item-index]");

  if (itemRow && event.target.dataset.itemField) {
    const itemIndex = Number.parseInt(itemRow.dataset.itemIndex, 10);
    const item = seller.items[itemIndex];
    const field = event.target.dataset.itemField;
    item[field] = coerceItemField(field, event.target.value);
    updateOptimizationPreview();
    return;
  }

  if (event.target.dataset.field) {
    const field = event.target.dataset.field;
    const value = coerceSellerField(field, event.target.value);
    seller[field] = value;

    if (field === "sellerCountry" && value && value !== "Unknown") {
      seller.countrySource = "manual";
      seller.countryInference = {
        ...seller.countryInference,
        ambiguous: false,
        country: value,
        source: "manual"
      };
    }

    if (field === "shippingMethod") {
      seller.shippingMethodSource = "manual";
    }

    if (field === "trackingStatus") {
      seller.trackingSource = "manual";
    }

    updateOptimizationPreview();
  }
}

export function handleReviewClick(event) {
  const sellerScope = event.target.closest("[data-seller-index]");
  if (!sellerScope) {
    return;
  }

  const sellerIndex = Number.parseInt(sellerScope.dataset.sellerIndex, 10);
  const seller = state.parsed.sellers[sellerIndex];
  const action = event.target.dataset.action;

  if (action === "add-item") {
    seller.items.push({
      id: `manual-${Date.now()}`,
      cardName: "New card",
      setName: "",
      rarity: "",
      condition: "Unknown",
      quantity: 1,
      price: 0,
      rawLine: "",
      warnings: ["Manual row"]
    });
    ui.render();
    return;
  }

  if (action === "delete-item") {
    const row = event.target.closest("[data-item-index]");
    const itemIndex = Number.parseInt(row.dataset.itemIndex, 10);
    seller.items.splice(itemIndex, 1);
    ui.render();
    return;
  }

  if (action === "apply-match") {
    seller.sellerCountry = event.target.dataset.country || "Unknown";
    seller.shippingMethod = event.target.dataset.method || seller.shippingMethod;
    seller.countrySource = "manual";
    seller.shippingMethodSource = "manual";
    ui.render();
  }
}

export function handleDesiredQuantityChange(event) {
  if (event.target.dataset.variantPref !== undefined) {
    const accordion = event.target.closest(".card-accordion");
    if (!accordion) return;
    const cardName = accordion.dataset.cardName;
    const variantKey = event.target.dataset.variantKey;
    const value = event.target.value;
    if (!state.variantPreferences[cardName]) {
      state.variantPreferences[cardName] = {};
    }
    if (value === "any") {
      delete state.variantPreferences[cardName][variantKey];
    } else {
      state.variantPreferences[cardName][variantKey] = value;
    }
    // Update row highlight
    const variantRow = event.target.closest("tr");
    if (variantRow) {
      variantRow.className = value === "require" ? "pref-require" : value === "prefer" ? "pref-prefer" : value === "exclude" ? "pref-exclude" : "";
    }
    // Update the collapsed-row variant hint
    refreshCardVariantHint(accordion, cardName);
    state.optimizationStale = true;
    updateOptimizationPreview();
    return;
  }

  if (event.target.dataset.cardQty !== undefined) {
    const row = event.target.closest("[data-card-name]");
    if (!row) return;
    const cardName = row.dataset.cardName;
    const value = Math.max(0, Number.parseInt(event.target.value, 10) || 0);
    state.desiredQuantityByCard[cardName] = value;
    refreshCardVariantHint(row, cardName);
    state.optimizationStale = true;
    updateOptimizationPreview();
  }
}

export function refreshCardVariantHint(row, cardName) {
  const hintEl = row.querySelector(".card-variant-hint");
  const group = hintEl && buildOfferGroups(state.parsed.sellers).find((g) => g.cardName === cardName);
  if (group) {
    hintEl.textContent = cardVariantHint(group, state.desiredQuantityByCard[cardName] ?? 1);
  }
}

export function handleDesiredQuantityClick(event) {
  const actionEl = event.target.closest("[data-action]");
  const action = actionEl?.dataset.action;
  if (!action || action === "noop") return;

  if (action === "toggle-card") {
    const accordion = event.target.closest(".card-accordion");
    if (!accordion) return;
    const cardName = accordion.dataset.cardName;
    const isExpanded = state.expandedCards.has(cardName);
    if (isExpanded) {
      state.expandedCards.delete(cardName);
      accordion.classList.remove("is-expanded");
      accordion.querySelector(".card-accordion-body")?.remove();
      accordion.querySelector(".card-accordion-header")?.setAttribute("aria-expanded", "false");
    } else {
      state.expandedCards.add(cardName);
      accordion.classList.add("is-expanded");
      accordion.querySelector(".card-accordion-header")?.setAttribute("aria-expanded", "true");
      const { offerGroups } = offerContext();
      const group = offerGroups.find((g) => g.cardName === cardName);
      if (group) {
        accordion.querySelector(".card-accordion-header").insertAdjacentHTML("afterend", variantBodyTemplate(group));
      }
    }
    return;
  }

  const row = event.target.closest("[data-card-name]");
  if (!row) return;
  const cardName = row.dataset.cardName;
  const input = row.querySelector("[data-card-qty]");

  if (action === "increment-qty") {
    const current = state.desiredQuantityByCard[cardName] || 0;
    state.desiredQuantityByCard[cardName] = current + 1;
    state.optimizationStale = true;
    input.value = state.desiredQuantityByCard[cardName];
    refreshCardVariantHint(row, cardName);
    updateOptimizationPreview();
  } else if (action === "decrement-qty") {
    const current = state.desiredQuantityByCard[cardName] || 0;
    state.desiredQuantityByCard[cardName] = Math.max(0, current - 1);
    state.optimizationStale = true;
    input.value = state.desiredQuantityByCard[cardName];
    refreshCardVariantHint(row, cardName);
    updateOptimizationPreview();
  }
}
