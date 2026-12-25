// Review area: render, click/change handlers, and the seller breakdown it renders.
import { elements, state, ui } from "./app-context.mjs?v=20261225z1";
import { escapeHtml, escapeAttribute } from "./utils.mjs";
import {
  candidateStatusTemplate,
  referenceStatusTemplate,
  desiredCardsTableTemplate,
  cardVariantHint,
  variantBodyTemplate
} from "./view-review.mjs?v=20261225z1";
import { runOptimizationPlaceholder, updateOptimizationPreview } from "./optimize-run.mjs?v=20261225z1";
import { moneyInputValue, coerceItemField, coerceSellerField } from "./format.mjs?v=20261225z1";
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

export function sellerSummaryTableTemplate(sellers) {
  return `
    <section class="panel review-table-panel">
      <div class="panel-heading">
        <h2>Seller Review Table</h2>
        <span class="status-pill muted">Editable</span>
      </div>
      <div class="seller-summary-wrap">
        <table class="seller-summary-table">
          <thead>
            <tr>
              <th>Seller name</th>
              <th>Inferred country</th>
              <th>Shipping method</th>
              <th>Tracked</th>
              <th>Article value</th>
              <th>Shipping cost</th>
              <th>Trustee cost</th>
              <th>Total</th>
              <th>Ambiguity warning</th>
            </tr>
          </thead>
          <tbody>
            ${sellers.map((seller, sellerIndex) => sellerSummaryRowTemplate(seller, sellerIndex)).join("")}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

export function sellerSummaryRowTemplate(seller, sellerIndex) {
  const inference = seller.countryInference || {};
  const inferenceLabel = seller.countrySource === "explicit"
    ? "Explicit country"
    : inference.ambiguous
      ? "Ambiguous shipping"
      : inference.country
        ? "Inferred country"
        : "Country review";
  const inferenceClass = inference.ambiguous || !seller.sellerCountry || seller.sellerCountry === "Unknown" ? "warning" : "good";
  const warning = inference.ambiguous
    ? "Multiple country matches"
    : !seller.sellerCountry || seller.sellerCountry === "Unknown"
      ? "Country unknown"
      : "";

  return `
    <tr data-seller-index="${sellerIndex}">
      <td>
        <input data-field="sellerName" value="${escapeAttribute(seller.sellerName)}" aria-label="Seller name">
        ${seller.sellerType ? `<span class="item-meta-badge">${escapeHtml(seller.sellerType)}</span>` : ""}
      </td>
      <td><span class="seller-field-label">${escapeHtml(seller.sellerCountry || "Unknown")}</span></td>
      <td><span class="seller-field-label">${escapeHtml(seller.shippingMethod || "—")}</span></td>
      <td><span class="seller-field-label">${escapeHtml(seller.trackingStatus || "unknown")}</span></td>
      <td><input data-field="articleValue" value="${escapeAttribute(moneyInputValue(seller.articleValue))}" aria-label="Article value"></td>
      <td><input data-field="shippingValue" value="${escapeAttribute(moneyInputValue(seller.shippingValue))}" aria-label="Shipping cost"></td>
      <td><input data-field="trusteeValue" value="${escapeAttribute(moneyInputValue(seller.trusteeValue))}" aria-label="Trustee cost"></td>
      <td><input data-field="total" value="${escapeAttribute(moneyInputValue(seller.total))}" aria-label="Total"></td>
      <td><span class="status-pill ${inferenceClass}">${escapeHtml(warning || inferenceLabel)}</span></td>
    </tr>
  `;
}

export function sellerItemBreakdownTemplate(seller, sellerIndex) {
  const inference = seller.countryInference || {};
  const inferenceLabel = seller.countrySource === "explicit"
    ? "Explicit country"
    : inference.ambiguous
      ? "Ambiguous shipping"
      : inference.country
        ? "Inferred country"
        : "Country review";
  const inferenceClass = inference.ambiguous || !seller.sellerCountry || seller.sellerCountry === "Unknown" ? "warning" : "good";

  return `
    <div class="seller-header">
      <div class="seller-title">
        <span class="eyebrow">Seller ${sellerIndex + 1}</span>
        <h3>${escapeHtml(seller.sellerName)}</h3>
      </div>
      <div class="seller-chips">
        <span class="status-pill ${inferenceClass}">${escapeHtml(inferenceLabel)}</span>
        <span class="status-pill info">${escapeHtml(seller.trackingStatus || "unknown")}</span>
        ${seller.sellerType ? `<span class="status-pill muted">${escapeHtml(seller.sellerType)}</span>` : ""}
        <span class="status-pill muted">${seller.items.length} item(s)</span>
      </div>
    </div>
    ${matchPanelTemplate(seller)}
    <div class="table-toolbar">
      <h3>Item Rows</h3>
      <button class="ghost-button" type="button" data-action="add-item">Add Row</button>
    </div>
    <div class="item-table-wrap">
      <table class="item-table">
        <thead>
          <tr>
            <th>Card</th>
            <th>Set</th>
            <th>Rarity</th>
            <th class="condition-cell">Condition</th>
            <th class="qty-cell">Qty</th>
            <th class="price-cell">Price</th>
            <th>Seller</th>
            <th>Raw</th>
            <th class="actions-cell"></th>
          </tr>
        </thead>
        <tbody>
          ${seller.items.map((item, itemIndex) => itemRowTemplate(item, itemIndex, seller.sellerName)).join("")}
        </tbody>
      </table>
    </div>
    <pre class="raw-block ${state.showDebug ? "" : "hidden"}">${escapeHtml(seller.rawText)}</pre>
  `;
}

export function matchPanelTemplate(seller) {
  const matches = seller.countryInference?.matches || [];
  if (!matches.length) {
    return "";
  }

  return `
    <div class="match-panel">
      <h3>Shipping Matches</h3>
      <div class="match-list">
        ${matches.map((match) => `
          <button class="match-button" type="button" data-action="apply-match" data-country="${escapeAttribute(match.country)}" data-method="${escapeAttribute(match.method)}">
            ${escapeHtml(match.country)} / ${escapeHtml(match.method || "Method")} (${Math.round(match.score * 100)}%)
          </button>
        `).join("")}
      </div>
    </div>
  `;
}

export function itemRowTemplate(item, itemIndex, sellerName) {
  return `
    <tr data-item-index="${itemIndex}">
      <td>
        <input data-item-field="cardName" value="${escapeAttribute(item.cardName)}" aria-label="Card name">
        ${item.language ? `<span class="item-meta-badge lang-badge">${escapeHtml(item.language)}</span>` : ""}
      </td>
      <td>
        <input data-item-field="setName" value="${escapeAttribute(item.setName || "")}" aria-label="Set">
        ${item.collectorNumber ? `<span class="item-meta-badge coll-badge">${escapeHtml(item.collectorNumber)}</span>` : ""}
      </td>
      <td><input data-item-field="rarity" value="${escapeAttribute(item.rarity || "")}" aria-label="Rarity"></td>
      <td class="condition-cell">
        <span class="condition-label">${escapeHtml(item.condition || "Unknown")}</span>
      </td>
      <td class="qty-cell"><input data-item-field="quantity" type="number" min="1" step="1" value="${escapeAttribute(item.quantity)}" aria-label="Quantity"></td>
      <td class="price-cell"><input data-item-field="price" value="${escapeAttribute(moneyInputValue(item.price))}" aria-label="Price"></td>
      <td><input value="${escapeAttribute(sellerName || "")}" aria-label="Seller" disabled></td>
      <td><input data-item-field="rawLine" value="${escapeAttribute(item.rawLine || "")}" aria-label="Raw row"></td>
      <td class="actions-cell"><button class="icon-button" type="button" data-action="delete-item" title="Delete Row" aria-label="Delete Row">x</button></td>
    </tr>
  `;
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
