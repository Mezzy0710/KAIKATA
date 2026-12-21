// The per-seller card: add/cut lists, plan card, offer row.
import { escapeHtml, escapeAttribute } from "./utils.mjs";
import { formatMoney } from "./parser.mjs?v=20260924c";
import { wantsPageUrl } from "./candidates.mjs?v=20260926b";
import { sellerCartCuts } from "./plan-cuts.mjs?v=20260926a";
import { offerSubtotal, roundMoney, countryFlag, formatEstimatedMoney } from "./format.mjs?v=20261221a";
import { estimateShipmentWeight, SHIPPING_DATA_INCLUDES_CARDMARKET_FEE } from "./shipping.mjs?v=20261218a";
import { normalizeOfferKey } from "./offer-groups.mjs?v=20261221a";
import { tooltipChip } from "./view-helpers.mjs?v=20261218a";
import {
  enrichOfferWithReference,
  referenceDeltaTitle,
  getReferenceData,
  formatReferenceMoney
} from "./reference-prices.mjs?v=20261218a";
import { state } from "./app-context.mjs?v=20261218a";

// Chosen wants-page offers for this seller: what to add to the Cardmarket cart.
export function sellerAddTemplate(seller, offers) {
  const adds = offers.filter((offer) => offer.source === "candidate");
  if (!adds.length) return "";
  const wantsListId = adds.find((offer) => offer.wantsListId)?.wantsListId || seller.candidate?.wantsListId || "";
  return `
    <div class="seller-add-block">
      <p class="seller-add-heading">Add to cart</p>
      <ul class="seller-add-list">
        ${adds.map((offer) => `
          <li>${escapeHtml(offer.requiredQuantity || 1)}× ${escapeHtml(offer.cardName)}${offer.expansion ? ` · ${escapeHtml(offer.expansion)}` : ""} · ${escapeHtml(offer.condition || "")}${offer.foil ? " · Foil" : ""} · ${escapeHtml(formatMoney(offer.unitPrice))}${offer.stale ? ` <span class="candidate-badge">captured over 24 h ago</span>` : ""}</li>
        `).join("")}
      </ul>
      <a class="seller-add-link" href="${escapeAttribute(wantsPageUrl(seller.sellerName, wantsListId))}" target="_blank" rel="noopener noreferrer">Open ${escapeHtml(seller.sellerName)}'s wants page →</a>
    </div>
  `;
}

// Muted cut list under a kept seller: rows the plan does not use, plus quantity reductions.
export function sellerCutsTemplate(seller, offers) {
  const { removeRows, reduceRows } = sellerCartCuts(seller, offers);
  if (!removeRows.length && !reduceRows.length) return "";
  const parts = [
    ...removeRows.map((row) => `${escapeHtml(row.quantity)}× ${escapeHtml(row.cardName)}`),
    ...reduceRows.map((row) => `${escapeHtml(row.cardName)}: keep ${escapeHtml(row.keepQty)} of ${escapeHtml(row.cartQty)}`)
  ];
  return `<p class="seller-cut-list"><span>Remove from this seller:</span> ${parts.join(", ")}</p>`;
}

export function sellerPlanTemplate(seller, sellerIndex, displayNumber, offers, sellerCost, headroom = null) {
  const cardTotal = sellerCost?.articleValue ?? offerSubtotal(offers);
  const shippingTotal = sellerCost?.shippingValue ?? 0;
  const feeTotal = sellerCost?.cardmarketFeeValue ?? 0;
  const trusteeTotal = sellerCost?.trusteeFeeValue ?? 0;
  const fixedTotal = sellerCost?.totalCost ?? (shippingTotal + feeTotal + trusteeTotal);
  const displayTotal = Number.isFinite(fixedTotal) ? roundMoney(cardTotal + fixedTotal) : Number.POSITIVE_INFINITY;
  const shippingMethod = sellerCost?.shippingMethod || seller.shippingMethod || "Unknown shipping";
  const trackingLabel = sellerCost?.trackingStatus || seller.trackingStatus || "unknown";
  const itemCount = offers.reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1), 0);
  const estimatedWeight = sellerCost?.estimatedWeight ?? estimateShipmentWeight(itemCount);

  // Compute excluded cards (available from this seller but not selected)
  const selectedCardNames = new Set(offers.map(offer => normalizeOfferKey(offer.cardName)));
  const excludedCards = (seller.items || []).filter(item => {
    const normalizedName = normalizeOfferKey(item.cardName);
    return normalizedName && !selectedCardNames.has(normalizedName);
  });

  const excludedCardsSection = excludedCards.length ? `
    <details class="seller-excluded-section">
      <summary class="seller-excluded-button">
        <span class="seller-excluded-icon">▼</span>
        <span>${escapeHtml(excludedCards.length)} card(s) cheaper elsewhere</span>
      </summary>
      <div class="seller-excluded-list">
        ${excludedCards.map(item => `
          <div class="seller-excluded-item">
            <div class="excluded-card-details">
              <span class="excluded-card-name">${escapeHtml(item.cardName)}</span>
              <span class="excluded-card-qty">${escapeHtml(item.quantity || 1)}×</span>
              <span class="excluded-card-price">${escapeHtml(formatMoney(item.price || 0))}</span>
            </div>
            <span class="excluded-reason">Cheaper elsewhere</span>
          </div>
        `).join("")}
      </div>
    </details>
  ` : "";

  const isUnresolved = sellerCost?.source === "unresolved";

  const heroSubtitle = isUnresolved ? "" :
    displayNumber === 1 ? "Lowest cost option" :
    itemCount >= 10 ? "Completes your order" :
    "Fills gaps";

  return `
    <article class="recommendation-card premium-seller-card${isUnresolved ? " seller-card--unresolved" : " seller-resolved"}${displayNumber === 1 && !isUnresolved ? " seller-recommended" : ""}">
      <header class="seller-card-header">
        <div class="seller-number-badge">${escapeHtml(displayNumber)}</div>
        <div class="seller-info-primary">
          <h3>${escapeHtml(seller.sellerName)}</h3>
          <div class="seller-meta">
            ${escapeHtml(seller.sellerCountry || "Unknown")} ${countryFlag(seller.sellerCountry)}
          </div>
        </div>
        ${isUnresolved
          ? `<a class="fix-shipping-link ghost-button" href="#resolve-seller-${escapeAttribute(String(sellerIndex))}">Fix shipping →</a>`
          : ""}
      </header>

      <div class="seller-total-hero">
        <span class="seller-total-hero-label">${seller.trusteeUnknown ? "Known-cost subtotal" : "Total cost"}</span>
        <span class="seller-total-hero-amount">${escapeHtml(formatEstimatedMoney(displayTotal))}</span>
        ${heroSubtitle ? `<span class="seller-total-hero-sub">${escapeHtml(heroSubtitle)}</span>` : ""}
      </div>

      <div class="seller-data-grid">
        <div class="seller-data-item">
          <span class="seller-data-label">Cards</span>
          <span class="seller-data-value">${escapeHtml(String(itemCount))}</span>
        </div>
        <div class="seller-data-item">
          <span class="seller-data-label">Articles</span>
          <span class="seller-data-value">${escapeHtml(formatMoney(cardTotal))}</span>
        </div>
        <div class="seller-data-item">
          <span class="seller-data-label">Shipping</span>
          <span class="seller-data-value">${escapeHtml(formatMoney(shippingTotal))}</span>
        </div>
        <div class="seller-data-item">
          <span class="seller-data-label">Trustee fee</span>
          <span class="seller-data-value">${seller.trusteeUnknown ? "Unknown" : escapeHtml(formatMoney(trusteeTotal))}</span>
        </div>
      </div>

      <div class="seller-headroom" aria-label="Shipping headroom">
        <span class="seller-data-label">Before shipping increases</span>
        ${headroom?.ok
          ? `<strong>+${escapeHtml(String(headroom.additionalCards))} cards · ${escapeHtml(formatMoney(headroom.valueRoom))} value</strong><small>${headroom.estimated ? "Estimate · " : ""}${escapeHtml(headroom.reason)}</small>`
          : `<strong>Unknown</strong><small>${escapeHtml(headroom?.reason || "Missing shipping inputs")}</small>`}
      </div>

      <details class="seller-cards-toggle">
        <summary>View cards</summary>
        <div class="seller-cards-section">
          <table class="recommendation-table">
            <tbody>
              ${offers.map((offer) => recommendationOfferRowTemplate(offer)).join("")}
            </tbody>
          </table>
          ${excludedCardsSection}
        </div>
      </details>
      ${sellerAddTemplate(seller, offers)}
      ${sellerCutsTemplate(seller, offers)}

      <details class="cost-breakdown">
        <summary class="seller-section-label">Cost Breakdown</summary>
        <div class="breakdown-item">
          <span>Cards</span>
          <strong>${escapeHtml(formatMoney(cardTotal))}</strong>
        </div>
        <div class="breakdown-item">
          <span>Shipping ${tooltipChip(`${shippingMethod} · ${trackingLabel} · ~${estimatedWeight}g`)}</span>
          <strong>${escapeHtml(formatMoney(shippingTotal))}</strong>
        </div>
        <div class="breakdown-item">
          <span>Trustee</span>
          <strong>${seller.trusteeUnknown ? "Unknown" : escapeHtml(formatMoney(trusteeTotal))}</strong>
        </div>
        ${SHIPPING_DATA_INCLUDES_CARDMARKET_FEE ? "" : `
          <div class="breakdown-item">
            <span>Fees</span>
            <strong>${escapeHtml(formatMoney(feeTotal))}</strong>
          </div>
        `}
        <div class="breakdown-divider"></div>
        <div class="breakdown-item breakdown-total">
          <span>${seller.trusteeUnknown ? "Known-cost subtotal" : "Total"}</span>
          <strong>${escapeHtml(formatEstimatedMoney(displayTotal))}</strong>
        </div>
      </details>
    </article>
  `;
}

export function recommendationOfferRowTemplate(offer) {
  const referenceOffer = enrichOfferWithReference(offer);
  const unitLabel = formatMoney(offer.unitPrice);
  const shouldShowReferenceDelta = referenceOffer.hasReference
    && referenceOffer.deltaDisplay
    && referenceOffer.deltaDisplay !== "—";
  const referenceDelta = shouldShowReferenceDelta
    ? `<span class="reference-delta-inline delta-${escapeAttribute(referenceOffer.deltaColor)}" data-card-name="${escapeAttribute(offer.cardName)}" data-price="${escapeAttribute(String(offer.unitPrice))}" title="${escapeAttribute(referenceDeltaTitle(referenceOffer, getReferenceData(offer.cardName)))}">${escapeHtml(referenceOffer.deltaDisplay)}</span>`
    : "";
  const referenceHint = referenceOffer.hasReference
    ? `<div class="reference-inline-note">Scryfall ref ${escapeHtml(formatReferenceMoney(referenceOffer.referencePrice, referenceOffer.referenceCurrency))}</div>`
    : state.scryallLookupInProgress
      ? `<div class="reference-inline-note">Scryfall loading...</div>`
      : "";

  return `
    <tr>
      <td>${escapeHtml(offer.requiredQuantity || offer.quantity)}×</td>
      <td>
        ${escapeHtml(offer.cardName)}
        ${referenceHint}
      </td>
      <td class="condition-cell">${escapeHtml(offer.condition)}</td>
      <td class="price-cell">
        <span class="price-with-reference">${escapeHtml(unitLabel)}${referenceDelta}</span>
      </td>
    </tr>
  `;
}
