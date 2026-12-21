// Result templates: summary, recommendations, warnings, assignment, assumptions, dropped sellers, advanced details.
import { escapeHtml, escapeAttribute } from "./utils.mjs";
import { formatMoney, COUNTRY_OPTIONS } from "./parser.mjs?v=20260924c";
import { formatEstimatedMoney, offerSubtotal, countryFlag, countryOptions } from "./format.mjs?v=20261221a";
import { SHIPPING_DATA_INCLUDES_CARDMARKET_FEE } from "./shipping.mjs?v=20261218a";
import { addOffersBySeller } from "./candidates.mjs?v=20260926b";
import { groupSelectedOffersBySeller } from "./optimizer-search.mjs?v=20261221a";
import { enrichOfferWithReference } from "./reference-prices.mjs?v=20261218a";
import { hasHighPricedCards, generateHighPriceNote } from "./price-verdict.mjs?v=20260509m";
import { sellerPlanTemplate } from "./view-seller-plan.mjs?v=20261218a";
import { normalizeOfferKey } from "./offer-groups.mjs?v=20261221a";
import {
  emptyStateBlockTemplate,
  ICON_CHART,
  ICON_CART,
  ICON_LIST,
  ICON_INFO,
  selectFieldTemplate
} from "./view-helpers.mjs?v=20261218a";
import { cartRow } from "./plan-cuts.mjs?v=20260926a";
import { state } from "./app-context.mjs?v=20261218a";
import { buildShippingIndex } from "./parser.mjs?v=20260924c";
import { buildSellerShippingRecords } from "./shipping-calibration.mjs?v=20261218a";
import { analyzeSellerHeadroom, rankSellerFlags } from "./shipping-headroom.mjs?v=20261221a";

export function offerMatrixTemplate(offerGroups) {
  return `
    <section class="panel offer-matrix-panel">
      <div class="panel-heading">
        <h2>Card Offer Matrix</h2>
        <span class="status-pill muted">Optimizer input</span>
      </div>
      <div class="offer-matrix-wrap">
        <table class="offer-matrix-table">
          <thead>
            <tr>
              <th>Required card</th>
              <th>Review qty</th>
              <th>Seller options</th>
              <th>Lowest unit</th>
              <th>Offers</th>
            </tr>
          </thead>
          <tbody>
            ${offerGroups.map(offerGroupRowTemplate).join("")}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

export function offerGroupRowTemplate(group) {
  return `
    <tr>
      <td>${escapeHtml(group.cardName)}</td>
      <td>${escapeHtml(group.requiredQuantity)}</td>
      <td>${escapeHtml(group.sellerCount)}</td>
      <td>${escapeHtml(formatMoney(group.lowestUnitPrice))}</td>
      <td>
        <div class="offer-chip-list">
          ${group.offers.map((offer) => `
            <span class="offer-chip">${escapeHtml(offer.sellerName)}: ${escapeHtml(offer.quantity)}x ${escapeHtml(offer.condition)} @ ${escapeHtml(formatMoney(offer.unitPrice))}</span>
          `).join("")}
        </div>
      </td>
    </tr>
  `;
}

export function optimizationSummaryTemplate(result) {
  const cardValue = result.cardTotal;
  const shippingTotal = result.shippingTotal;
  const trusteeTotal = result.trusteeTotal;
  const feeTotal = result.sellerCosts.reduce((sum, sellerCost) => sum + Number(sellerCost.cardmarketFeeValue || 0), 0);
  const selectedCardGroups = result.selectedOffers.length;
  const totalCopies = result.selectedOffers.reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1), 0);
  const hasUnknownTrustee = result.sellerCosts.some((sellerCost) => sellerCost.trusteeSource === "unknown");
  const hasEstimatedTrustee = result.sellerCosts.some((sellerCost) => sellerCost.trusteeSource === "estimated_rule");
  const trusteeLabel = "Fees / trustee";
  const trusteeText = hasUnknownTrustee ? "Unknown" : `${hasEstimatedTrustee ? "Estimated " : ""}${formatEstimatedMoney(trusteeTotal)}`;
  const trusteeNote = hasUnknownTrustee ? "Not reported by Wizard; excluded from subtotal" : hasEstimatedTrustee ? "Estimated · verify at Cardmarket checkout" : "Verify at Cardmarket checkout";
  const incompleteNotes = [
    result.shippingIncomplete ? "shipping is unknown for at least one selected seller" : "",
    result.trusteeIncomplete ? "trustee fees are unknown for at least one selected seller" : "",
    result.insufficientGroups?.length ? "some requested copies are unavailable" : ""
  ].filter(Boolean);
  const totalNote = result.totalIncomplete
    ? `Known-cost subtotal only; ${incompleteNotes.join("; ") || "some costs need review"}. Savings are not calculated.`
    : "Buy the cards below from the selected sellers. Verify final totals at Cardmarket checkout.";
  return `
    <div class="summary-hero-card summary-hero-forge">
      <div class="summary-hero-main">
        <div class="summary-hero-copy">
          <span class="eyebrow">STEP 3 — OPTIMIZE</span>
          <h3>${escapeHtml(formatEstimatedMoney(result.selectedTotal))}</h3>
          <p>${escapeHtml(totalNote)}</p>
        </div>
        <div class="plan-pill-row" aria-label="Buying plan summary">
          <span class="plan-pill">${escapeHtml(`Sellers to use: ${result.usedSellers.length}`)}</span>
          <span class="plan-pill">${escapeHtml(`Different cards: ${selectedCardGroups}`)}</span>
          <span class="plan-pill">${escapeHtml(`Total copies: ${totalCopies}`)}</span>
        </div>
      </div>
      <div class="summary-breakdown-card">
        <div class="summary-breakdown-row">
          <span>Cards / article value</span>
          <strong>${escapeHtml(formatMoney(cardValue))}</strong>
        </div>
        <div class="summary-breakdown-row">
          <span>Shipping</span>
          <strong>${escapeHtml(formatEstimatedMoney(shippingTotal))}</strong>
        </div>
        <div class="summary-breakdown-row summary-breakdown-row-note">
          <span>${escapeHtml(trusteeLabel)}</span>
          <strong>${escapeHtml(trusteeText)}</strong>
          <small>${escapeHtml(trusteeNote)}</small>
        </div>
        ${SHIPPING_DATA_INCLUDES_CARDMARKET_FEE ? "" : `
          <div class="summary-breakdown-row">
            <span>Cardmarket fees</span>
            <strong>${escapeHtml(formatEstimatedMoney(feeTotal))}</strong>
          </div>
        `}
      </div>
      <div class="button-row" style="grid-column:1/-1;margin-top:8px;">
        <button id="confirmPlanButton" class="primary-button" type="button">Send to Cardmarket</button>
        <p id="confirmPlanStatus" style="margin:6px 0 0;font-size:12px;color:var(--text-muted);min-height:1em;"></p>
      </div>
    </div>
  `;
}

export function resultSummaryTemplate(result) {
  const totalItems = result.selectedOffers.reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1), 0);
  const addsBySeller = addOffersBySeller(result.selectedOffers);
  const addCount = [...addsBySeller.values()].flat().reduce((sum, offer) => sum + Number(offer.requiredQuantity || 1), 0);
  const addLine = addCount
    ? `<p class="result-add-summary">${escapeHtml(`${addCount} article${addCount === 1 ? "" : "s"} to add from ${addsBySeller.size} seller${addsBySeller.size === 1 ? "" : "s"}`)}</p>`
    : "";

  return `
    <div class="result-summary-strip">
      <div class="summary-metric summary-metric--total">
        <div class="summary-metric-label">${result.partialPlan ? "Partial plan subtotal" : result.totalIncomplete ? "Known-cost subtotal" : "Total cost"}</div>
        <div class="summary-metric-value">${escapeHtml(formatEstimatedMoney(result.selectedTotal))}</div>
      </div>
      <div class="summary-metric">
        <div class="summary-metric-label">Cards</div>
        <div class="summary-metric-value">${escapeHtml(String(totalItems))}</div>
      </div>
      <div class="summary-metric">
        <div class="summary-metric-label">Sellers</div>
        <div class="summary-metric-value">${escapeHtml(String(result.usedSellers.length))}</div>
      </div>
      <div class="summary-metric">
        <div class="summary-metric-label">Shipping</div>
        <div class="summary-metric-value">${escapeHtml(formatEstimatedMoney(result.shippingTotal))}</div>
      </div>
    </div>
    ${addLine}
  `;
}

export function recommendationsTemplate(result) {
  const planBySeller = groupSelectedOffersBySeller(result.selectedOffers);
  const costBySeller = new Map(result.sellerCosts.map((cost) => [cost.sellerIndex, cost]));
  const enrichedSelectedOffers = result.selectedOffers.map((offer) => enrichOfferWithReference(offer));
  const highPriceNote = hasHighPricedCards(enrichedSelectedOffers) ? generateHighPriceNote(enrichedSelectedOffers) : "";
  const unresolvedSellers = result.usedSellers.filter(({ sellerIndex }) => costBySeller.get(sellerIndex)?.source === "unresolved");
  const resolvedSellers = result.usedSellers.filter(({ sellerIndex }) => costBySeller.get(sellerIndex)?.source !== "unresolved");

  const baseShipping = buildShippingIndex(state.shippingData || {});
  const calibration = buildSellerShippingRecords({
    shippingRecords: baseShipping,
    sellers: result.usedSellers.map(({ seller }) => seller),
    cartCardCountBySeller: new Map(result.usedSellers.map(({ seller }, index) => [index, (seller.items || []).reduce((sum, item) => sum + Number(item.quantity || 1), 0)]))
  });
  const sellerEntries = result.usedSellers.map(({ seller, sellerIndex }, localIndex) => {
    const offers = planBySeller.get(sellerIndex) || [];
    const shippingRecords = calibration.recordsBySellerIndex.get(localIndex) || baseShipping;
    const headroom = analyzeSellerHeadroom({ seller, sellerIndex, offers, sellerCost: costBySeller.get(sellerIndex), shippingRecords });
    return { seller, sellerIndex, offers, sellerCost: costBySeller.get(sellerIndex), shippingRecords, headroom };
  });
  const headroomBySeller = new Map(sellerEntries.map((entry) => [entry.sellerIndex, entry.headroom]));
  const rankedFlags = rankSellerFlags(sellerEntries);
  const renderSeller = ({ seller, sellerIndex }, displayIndex) =>
    sellerPlanTemplate(seller, sellerIndex, displayIndex + 1, planBySeller.get(sellerIndex) || [], costBySeller.get(sellerIndex), headroomBySeller.get(sellerIndex));

  const unresolvedGroup = unresolvedSellers.length ? `
    <div class="seller-group seller-group--unresolved">
      <h3 class="seller-group-heading">Needs attention before buying</h3>
      ${unresolvedSellers.map(renderSeller).join("")}
    </div>
  ` : "";

  const resolvedGroup = resolvedSellers.length ? `
    <div class="seller-group seller-group--resolved">
      ${resolvedSellers.map(renderSeller).join("")}
    </div>
  ` : "";

  return `
    ${droppedSellersTemplate(result)}
    ${resultSummaryTemplate(result)}
    ${highPriceNote}
    ${unresolvedSellersTemplate(result, planBySeller, costBySeller)}
    ${rankedFlagsTemplate(rankedFlags)}
    <h2 class="recommendation-grid-heading">Recommended sellers</h2>
    <div class="recommendation-grid">
      ${unresolvedGroup}
      ${resolvedGroup}
    </div>
  `;
}

export function rankedFlagsTemplate(flags) {
  if (!flags.length) return "";
  return `
    <section class="shipping-flags" aria-labelledby="shipping-flags-heading">
      <div class="panel-heading">
        <h2 id="shipping-flags-heading">Worth checking</h2>
        <span class="status-pill muted">Hypothetical amounts</span>
      </div>
      <p class="section-description">Potential shipping exposure or recalculated consolidation differences; these are not realized savings.</p>
      <ol class="shipping-flags-list">
        ${flags.map((flag) => `
          <li class="shipping-flag">
            <div><strong>${escapeHtml(flag.sellerName)}${flag.targetSellerName ? ` → ${escapeHtml(flag.targetSellerName)}` : ""}</strong><span>${escapeHtml(flag.reason)}</span></div>
            <strong class="shipping-flag-amount">${flag.amountAtStake === null ? "Amount unknown" : `${escapeHtml(formatMoney(flag.amountAtStake))} · ${escapeHtml(flag.amountLabel)}`}</strong>
            <button type="button" class="ghost-button" disabled aria-disabled="true">Check offers</button>
          </li>
        `).join("")}
      </ol>
    </section>
  `;
}

export function unresolvedSellersTemplate(result, planBySeller, costBySeller) {
  if (!planBySeller) {
    planBySeller = groupSelectedOffersBySeller(result.selectedOffers);
  }
  if (!costBySeller) {
    costBySeller = new Map(result.sellerCosts.map(c => [c.sellerIndex, c]));
  }
  const unresolvedEntries = result.usedSellers.filter(({ sellerIndex }) =>
    costBySeller.get(sellerIndex)?.source === "unresolved"
  );

  if (!unresolvedEntries.length) {
    return "";
  }

  const count = unresolvedEntries.length;

  return `
    <section class="panel unresolved-sellers-panel" aria-label="Sellers needing shipping resolution">
      <div class="panel-heading">
        <h2>Action required — shipping costs unresolved</h2>
        <span class="status-pill warning">${escapeHtml(`${count} seller${count === 1 ? "" : "s"}`)}</span>
      </div>
      <p class="panel-description">Fill in the form for each seller below, then apply to recalculate.</p>
      ${unresolvedEntries.map(({ seller, sellerIndex }) => {
        const sellerCost = costBySeller.get(sellerIndex);
        const offers = planBySeller.get(sellerIndex) || [];
        const cardCount = offers.reduce((sum, o) => sum + Number(o.requiredQuantity || o.quantity || 1), 0);
        const articleValue = sellerCost?.articleValue ?? offerSubtotal(offers);
        const reason = sellerCost?.shippingDebug?.reason || "Shipping cost could not be determined";
        return `
          <div class="unresolved-seller-row" id="resolve-seller-${escapeAttribute(String(sellerIndex))}">
            <div class="unresolved-seller-info">
              <strong class="unresolved-seller-name">${escapeHtml(seller.sellerName)}</strong>
              <span class="unresolved-seller-meta">${escapeHtml(`${cardCount} card${cardCount === 1 ? "" : "s"} · ${formatMoney(articleValue)}`)}</span>
              <span class="unresolved-reason note-text">${escapeHtml(reason)}</span>
            </div>
            <form class="unresolved-fix-form" data-seller-index="${escapeAttribute(String(sellerIndex))}">
              <label class="field">
                <span>Country</span>
                <select class="unresolved-country-select" name="sellerCountry">
                  <option value="">-- Select country --</option>
                  ${COUNTRY_OPTIONS.map(country => `<option value="${escapeAttribute(country)}" ${seller.sellerCountry === country ? "selected" : ""}>${escapeHtml(country)}</option>`).join("")}
                </select>
              </label>
              <label class="field">
                <span>Shipping cost override (EUR, optional)</span>
                <input type="number" class="unresolved-cost-input" name="shippingCostOverride" step="0.01" min="0" placeholder="Leave blank to auto-calculate" value="${seller.shippingCostOverride !== null && seller.shippingCostOverride !== undefined ? escapeAttribute(String(seller.shippingCostOverride)) : ""}">
              </label>
              <button type="button" class="primary-button unresolved-apply-btn" data-action="apply-unresolved" data-seller-index="${escapeAttribute(String(sellerIndex))}">Apply &amp; Recalculate</button>
            </form>
            <a class="fix-below-link" href="#resolve-seller-${escapeAttribute(String(sellerIndex))}">Fix below ↓</a>
          </div>
        `;
      }).join("")}
    </section>
  `;
}

export function warningBannerTemplate(result, warningEntries) {
  const criticalCount = warningEntries.filter((entry) => entry.severity === "critical").length;
  const warningCount = warningEntries.filter((entry) => entry.severity === "warning").length;
  const highestSeverity = criticalCount ? "critical" : warningCount ? "warning" : "info";

  const sectionTitle = criticalCount ? "⚠️ Must fix before buying" : warningCount ? "ℹ️ Verify at checkout" : "ℹ️ Quick note";
  const sectionBody = criticalCount
    ? "These issues must be fixed before you buy. Review them below."
    : warningCount
      ? "These are estimates. Double-check them on Cardmarket before confirming."
      : "Final costs will be verified when you checkout on Cardmarket.";
  const quickActions = warningEntries.slice(0, 3).map((entry) => entry.whatToDo);

  return `
    <div class="result-warning severity-${escapeAttribute(highestSeverity)}">
      <div class="result-warning-header">
        <div class="result-warning-title-row">
          <h3 class="result-warning-title">${escapeHtml(sectionTitle)}</h3>
        </div>
        <p class="result-warning-body">${escapeHtml(sectionBody)}</p>
      </div>
      <div class="warning-quick-actions">
        ${quickActions.map((action) => `<p>${escapeHtml(action)}</p>`).join("")}
      </div>
      <details class="warning-details" ${criticalCount ? "open" : ""}>
        <summary>Show all warning details</summary>
        <div class="warning-list">
          ${warningEntries.map((entry) => warningEntryTemplate(entry)).join("")}
        </div>
      </details>
    </div>
  `;
}

export function warningEntryTemplate(entry) {
  const pillClass = entry.severity === "critical" ? "warning" : entry.severity === "warning" ? "warning" : "info";
  return `
    <article class="warning-item severity-${escapeAttribute(entry.severity)}">
      <div class="warning-item-header">
        <strong>${escapeHtml(entry.title)}</strong>
        <span class="status-pill ${pillClass}">${escapeHtml(entry.severity)}</span>
      </div>
      <p class="warning-detail"><strong>What happened:</strong> ${escapeHtml(entry.whatHappened || "See warning details.")}</p>
      <p class="warning-detail"><strong>Why it matters:</strong> ${escapeHtml(entry.whyItMatters || "It may affect total cost or data accuracy.")}</p>
      <p class="warning-action"><strong>What to do:</strong> ${escapeHtml(entry.whatToDo || "Review and correct this entry.")}</p>
      ${entry.affected ? `<p class="warning-detail"><strong>Affects:</strong> ${escapeHtml(entry.affected)}</p>` : ""}
    </article>
  `;
}

export function buildResultWarnings(result) {
  const entries = [];

  if (result.insufficientGroups?.length) {
    const shortageLabel = (group) => {
      const cardName = group.displayCardName || group.cardName;
      return group.wantRow ? `Wants row ${group.wantRow} (${cardName})` : cardName;
    };
    entries.push({
      severity: "critical",
      title: "Desired quantities remain unfilled — partial plan",
      affected: result.insufficientGroups.map((group) => group.missingQuantity === undefined
        ? shortageLabel(group)
        : `${shortageLabel(group)}: ${group.allocatedQuantity ?? 0}/${group.desiredQuantity} allocated`).join(", "),
      whatHappened: "The plan includes only copies that were allocated within each listing's available stock.",
      whyItMatters: "The selected subtotal does not cover every requested copy, so it is not a complete buying plan.",
      whatToDo: "Lower requested quantities or add more eligible offers, then optimize again."
    });
  }

  const unresolvedCosts = (result.sellerCosts || []).filter(c => c.source === "unresolved");
  if (unresolvedCosts.length) {
    const affectedNames = unresolvedCosts.map(c => {
      const entry = result.usedSellers?.find(({ sellerIndex }) => sellerIndex === c.sellerIndex);
      return entry?.seller?.sellerName || `Seller ${c.sellerIndex + 1}`;
    }).join(", ");
    entries.push({
      severity: "critical",
      title: "Shipping costs unresolved — action required",
      affected: affectedNames,
      whatHappened: "Shipping costs could not be calculated for these sellers.",
      whyItMatters: "The buying plan total is incomplete until shipping is resolved.",
      whatToDo: "Use the fix form in the sellers section to set country or override shipping cost."
    });
  }

  const hasEstimatedTrustee = result.sellerCosts?.some((sellerCost) => sellerCost.trusteeSource !== "parsed_exact");
  if (!entries.length && hasEstimatedTrustee) {
    entries.push({
      severity: "info",
      title: "Trustee and fee values are estimated",
      affected: "",
      whatHappened: "At least one seller uses a rule-based trustee estimate.",
      whyItMatters: "Final checkout fees may differ slightly on Cardmarket.",
      whatToDo: "Verify final fees during checkout before placing orders."
    });
  }

  return entries;
}

export function sellerNameForCost(result, sellerCost) {
  return result.usedSellers.find((entry) => entry.sellerIndex === sellerCost.sellerIndex)?.seller?.sellerName || `Seller ${sellerCost.sellerIndex + 1}`;
}

export function assignmentTableTemplate(result) {
  if (!result.selectedOffers.length) {
    return assignmentEmptyState();
  }

  return `
    <div class="assignment-table-wrap">
      <table class="assignment-table">
        <thead>
          <tr>
            <th>Card</th>
            <th>Qty</th>
            <th>Condition</th>
            <th>Selected seller</th>
            <th>Price</th>
            <th>Notes / reason</th>
          </tr>
        </thead>
        <tbody>
          ${result.selectedOffers.map((offer) => assignmentRowTemplate(offer, result)).join("")}
        </tbody>
      </table>
    </div>
  `;
}

export function assignmentRowTemplate(offer, result) {
  const alternativeCount = result.selectedOffers.filter((candidate) => normalizeOfferKey(candidate.cardName) === normalizeOfferKey(offer.cardName)).length;
  const note = alternativeCount > 1
    ? "Selected for lowest combined seller cost."
    : "Selected seller is the active recommendation.";

  return `
    <tr>
      <td>${escapeHtml(offer.cardName)}</td>
      <td>${escapeHtml(offer.requiredQuantity || offer.quantity)}</td>
      <td>${escapeHtml(offer.condition || "Unknown")}</td>
      <td>${escapeHtml(offer.sellerName)}</td>
      <td>${escapeHtml(formatMoney(offer.unitPrice))}</td>
      <td>${escapeHtml(note)}</td>
    </tr>
  `;
}

export function assumptionsTemplate(result) {
  return `
    <div class="assumptions-list">
      ${result.sellerCosts.map((sellerCost) => assumptionsCardTemplate(result, sellerCost)).join("")}
    </div>
  `;
}

export function assumptionsCardTemplate(result, sellerCost) {
  const seller = result.usedSellers.find((entry) => entry.sellerIndex === sellerCost.sellerIndex)?.seller;
  const shippingDebug = sellerCost.shippingDebug;
  const trusteeDebug = sellerCost.trusteeDebug;

  return `
    <article class="assumption-card">
      <div class="assumption-card-header">
        <strong>${escapeHtml(seller?.sellerName || `Seller ${sellerCost.sellerIndex + 1}`)}</strong>
        <span class="status-pill ${sellerCost.source === "unresolved" ? "warning" : "good"}">${escapeHtml(sellerCost.source === "unresolved" ? "Estimated / review" : "Exact from table")}</span>
      </div>
      <p>${escapeHtml(shippingDebug?.reason || "Shipping method selected from the available country rows.")}</p>
      <ul class="assumption-points">
        <li>Weight estimate: ${escapeHtml(`${sellerCost.estimatedWeight}g`)}</li>
        <li>Tracking: ${escapeHtml(sellerCost.trackingStatus)}</li>
        <li>Method: ${escapeHtml(sellerCost.shippingMethod || "Unknown")}</li>
        <li>Trustee: ${escapeHtml(trusteeDebug?.applies ? `${formatMoney(sellerCost.trusteeFeeValue)} at ${(trusteeDebug.rate * 100).toFixed(2)}%` : "Not applied")}</li>
        <li>Trustee source: ${escapeHtml(sellerCost.trusteeSourceLabel || "Estimated from trustee rule")}</li>
        <li>Trustee trigger: ${escapeHtml(trusteeDebug?.reason || "Not evaluated")}</li>
        <li>Cardmarket fee handling: ${escapeHtml(SHIPPING_DATA_INCLUDES_CARDMARKET_FEE ? "Included in shipping data" : "Added separately")}</li>
      </ul>
    </article>
  `;
}

export function summaryEmptyState() {
  return emptyStateBlockTemplate({
    icon: ICON_CHART,
    title: "No buying plan yet",
    body: "Paste your Cardmarket cart and build a buying plan to see the cleanest seller split."
  });
}

export function recommendationsEmptyState() {
  return emptyStateBlockTemplate({
    icon: ICON_CART,
    title: "No buying plan yet",
    body: "Buy-from-these-sellers instructions will appear here after optimization."
  });
}

export function assignmentEmptyState() {
  return emptyStateBlockTemplate({
    icon: ICON_LIST,
    title: "No assignments yet",
    body: "The chosen seller for each card will be listed here after optimization."
  });
}

export function assumptionsEmptyState() {
  return emptyStateBlockTemplate({
    icon: ICON_INFO,
    title: "No advanced details yet",
    body: "Validation, shipping traces, and calculation notes will appear here after optimization."
  });
}

export function droppedSellersTemplate(result) {
  if (!result.droppedSellers || !result.droppedSellers.length) {
    return "";
  }

  return `
    <section class="panel notes-panel dropped-sellers-section">
      <div class="panel-heading panel-heading-soft">
        <div>
          <p class="eyebrow">Remove from cart</p>
          <h2>Sellers not in plan</h2>
          <p class="panel-description panel-description-tight">Remove items from these sellers in your Cardmarket cart first.</p>
        </div>
      </div>
      <div class="dropped-sellers-list">
        ${result.droppedSellers.map(({ seller }) => `
          <div class="dropped-seller-item">
            <strong>${escapeHtml(seller.sellerName)}</strong>
            <span class="dropped-seller-country">${escapeHtml(seller.sellerCountry || "Unknown")} ${countryFlag(seller.sellerCountry)}</span>
            <ul class="dropped-seller-cards">
              ${(seller.items || []).map(cartRow).map((row) => `
                <li>${escapeHtml(row.quantity)}× ${escapeHtml(row.cardName)}${row.condition ? ` · ${escapeHtml(row.condition)}` : ""} · ${escapeHtml(formatMoney(row.price))}</li>
              `).join("")}
            </ul>
          </div>
        `).join("")}
      </div>
    </section>
  `;
}

export function advancedDetailsTemplate(result, offerGroups) {
  const hasDroppedSellers = result.droppedSellers && result.droppedSellers.length > 0;
  const sections = [];

  sections.push(`
    <div class="advanced-section">
      <h3>Offer matrix</h3>
      <p class="section-description">All available offers grouped by card:</p>
      ${offerMatrixTemplate(offerGroups)}
    </div>
  `);

  sections.push(`
    <div class="advanced-section">
      <h3>Your assignments</h3>
      <p class="section-description">Which seller was chosen for each card:</p>
      ${assignmentTableTemplate(result)}
    </div>
  `);

  sections.push(`
    <div class="advanced-section">
      <h3>Calculation details</h3>
      <p class="section-description">Shipping, trustee, and cost assumptions:</p>
      ${shippingRatesDateTemplate(result)}
      ${assumptionsTemplate(result)}
    </div>
  `);

  return sections.join("");
}

export function shippingRatesDateTemplate(result) {
  const updatedAt = state.shippingData?._meta?.updatedAt;
  const dateLine = updatedAt ? `<p class="section-description">Shipping rates from ${escapeHtml(updatedAt)}</p>` : "";
  return dateLine + shippingCorrectionsTemplate(result?.shippingCorrections || [], result?.ignoredShippingObservations || []);
}

export function shippingCorrectionsTemplate(corrections, ignored) {
  if (!corrections.length && !ignored.length) return "";
  const applied = corrections.filter((correction) => correction.applied !== false);
  const weight = (grams) => (Number.isFinite(grams) ? ` (up to ${escapeHtml(Math.round(grams * 10) / 10)} g)` : "");
  const correctionItems = corrections.map((correction) => `
    <li>${escapeHtml(correction.country)} · ${escapeHtml(correction.sellerName || "all sellers")} · ${escapeHtml(correction.method)}${weight(correction.maxWeightG)}:
      ${correction.tablePrice === null ? "not in table" : escapeHtml(formatMoney(correction.tablePrice))} → ${escapeHtml(formatMoney(correction.observedPrice))}${correction.applied === false ? " (not used: another seller shows a higher price)" : ""}</li>`);
  const ignoredItems = ignored.map((entry) => `
    <li>${escapeHtml(entry.country)} · ${escapeHtml(entry.sellerName)} · ${escapeHtml(entry.method)} ${escapeHtml(formatMoney(entry.observedPrice))}: ignored, only offered above a minimum order value</li>`);
  return `
    <details class="warning-details">
      <summary>${applied.length} shipping price${applied.length === 1 ? "" : "s"} adjusted from your cart</summary>
      <ul class="section-description">${[...correctionItems, ...ignoredItems].join("")}</ul>
    </details>
  `;
}

export function countryReviewTemplate(countryWarnings) {
  return `
    <div class="country-review-list">
      ${countryWarnings.map(({ seller, sellerIndex }) => countryReviewRowTemplate(seller, sellerIndex)).join("")}
    </div>
  `;
}

export function countryReviewRowTemplate(seller, sellerIndex) {
  const reason = seller.countryInference?.ambiguous ? "Ambiguous match" : "No confident match";

  return `
    <div class="country-review-row" data-seller-index="${sellerIndex}">
      <div>
        <strong>${escapeHtml(seller.sellerName)}</strong>
        <span>${escapeHtml(reason)}</span>
      </div>
      <label>
        <span>Country</span>
        ${selectFieldTemplate("", "sellerCountry", seller.sellerCountry || "Unknown", countryOptions())}
      </label>
      <label>
        <span>Shipping method</span>
        <input data-field="shippingMethod" value="${escapeAttribute(seller.shippingMethod || "")}" aria-label="Shipping method for ${escapeAttribute(seller.sellerName)}">
      </label>
      <label>
        <span>Tracked</span>
        ${selectFieldTemplate("", "trackingStatus", seller.trackingStatus || "unknown", ["unknown", "tracked", "untracked"])}
      </label>
    </div>
  `;
}
