// Desired-cards review templates: table, variants, reference and candidate status.
import { state } from "./app-context.mjs?v=20261225y2";
import { formatMoney } from "./parser.mjs?v=20261225y2";
import { escapeAttribute, escapeHtml } from "./utils.mjs";
import { hasAnyPreference, makeVariantKey } from "./offer-groups.mjs?v=20261225y2";
import { tooltipChip } from "./view-helpers.mjs?v=20261225y2";
import {
  getReferenceData,
  formatReferenceMoney,
  referenceErrorLabel,
  referenceDeltaTitle
} from "./reference-prices.mjs?v=20261225y2";
import { calculatePriceDelta, getDeltaColor, formatDeltaDisplay } from "./price-verdict.mjs?v=20261225y2";
import { captureNotes, describeCandidateImpact } from "./candidate-impact.mjs?v=20261225y2";

export function desiredCardsTableTemplate(offerGroups) {
  const cardCount = offerGroups.length;
  return `
    <section class="panel desired-cards-panel">
      <div class="desired-cards-toolbar">
        <input type="text" id="cardSearchInput" class="card-search-input" placeholder="Search cards" aria-label="Search cards">
        <div class="card-count-badge" id="cardCountBadge">${cardCount} cards</div>
      </div>
      <div class="card-accordion-list" role="list">
        ${offerGroups.map(desiredCardTemplate).join("")}
      </div>
    </section>
  `;
}

export function desiredCardTemplate(group) {
  const cardName = group.cardName;
  const displayName = group.displayCardName || cardName;
  const desiredQty = group.unresolvedQuantity ? "" : (state.desiredQuantityByCard[cardName] ?? 1);
  const isAvailable = group.requiredQuantity >= desiredQty;
  const statusLabel = group.unresolvedQuantity ? "Quantity needed" : desiredQty === 0 ? "Excluded" : isAvailable ? "Ready" : "Needs review";
  const statusClass = group.unresolvedQuantity ? "warning" : desiredQty === 0 ? "muted" : isAvailable ? "good" : "warning";
  const isExpanded = state.expandedCards.has(cardName);
  const variantHint = group.unresolvedQuantity ? "Wizard selected copies · quantity needs correction" : cardVariantHint(group, desiredQty);

  const hasRange = group.highestUnitPrice > group.lowestUnitPrice + 0.005;
  const priceHint = group.lowestUnitPrice === null
    ? "Price unknown"
    : hasRange
    ? `Lowest: ${formatMoney(group.lowestUnitPrice)} · Range: ${formatMoney(group.lowestUnitPrice)}–${formatMoney(group.highestUnitPrice)}`
    : `${formatMoney(group.lowestUnitPrice)}`;

  return `
    <div class="card-accordion ${isExpanded ? "is-expanded" : ""}" data-card-name="${escapeAttribute(cardName)}" role="listitem">
      <div class="card-accordion-header" data-action="toggle-card" role="button" tabindex="0" aria-expanded="${isExpanded}">
        <div class="card-accordion-info">
          <span class="card-name-label">${escapeHtml(displayName)}</span>
          <span class="card-variant-hint">${escapeHtml(group.wantRow ? `Want row ${group.wantRow} · ${variantHint}` : variantHint)}</span>
          <span class="card-price-hint">${escapeHtml(priceHint)}</span>
        </div>
        <div class="card-accordion-controls">
          <span class="status-pill ${statusClass}">${escapeHtml(statusLabel)}</span>
          <div class="card-qty-group">
            <button class="qty-button" data-action="decrement-qty" aria-label="Decrease ${escapeAttribute(cardName)} quantity">−</button>
            <input class="qty-input" type="number" data-card-qty data-action="noop" min="0" step="1" value="${desiredQty}" aria-label="Copies of ${escapeAttribute(cardName)}">
            <button class="qty-button" data-action="increment-qty" aria-label="Increase ${escapeAttribute(cardName)} quantity">+</button>
          </div>
        </div>
        <span class="card-chevron" aria-hidden="true">▾</span>
      </div>
      ${isExpanded ? variantBodyTemplate(group) : ""}
    </div>
  `;
}

export function cardVariantHint(group, desiredQty) {
  const copiesWord = desiredQty === 1 ? "copy" : "copies";
  const variantCount = group.variantCount || 1;
  const prefLabel = hasAnyPreference(group.cardName) ? "Preferences set" : "Any version";
  const parts = [`${desiredQty} ${copiesWord}`];
  if (variantCount > 1) {
    parts.push(`${variantCount} variants detected`);
  }
  parts.push(prefLabel);
  if (group.requiredQuantity > desiredQty) {
    parts.push(`${group.requiredQuantity} in cart`);
  }
  return parts.join(" · ");
}

export function variantBodyTemplate(group) {
  const variantMap = new Map();
  group.offers.forEach((offer) => {
    const vk = makeVariantKey(offer);
    if (!variantMap.has(vk)) {
      variantMap.set(vk, { ...offer, allSellers: [], candidateSellers: [] });
    }
    variantMap.get(vk)[offer.source === "candidate" ? "candidateSellers" : "allSellers"].push(offer.sellerName);
  });

  const variants = [...variantMap.entries()];
  const hasEnriched = variants.some(([, v]) => v.setName || v.collectorNumber || v.language);
  const showRef = state.referenceCheckEnabled;

  return `
    <div class="card-accordion-body">
      <p class="variant-section-title">Detected Variants ${tooltipChip("Unless you set Prefer, Require, or Exclude, Kaikata optimizes by lowest total cart cost.")}</p>
      <div class="variant-table-wrap">
        <table class="variant-table">
          ${variantColumnGroupTemplate(hasEnriched, showRef)}
          <thead>
            <tr>
              ${hasEnriched ? `<th class="variant-col-set">Set</th><th class="variant-col-number">#</th><th class="variant-col-lang">Lang</th>` : ""}
              <th>Condition</th>
              <th>Qty</th>
              <th>Price</th>
              ${showRef ? `<th>Ref.</th><th>Δ</th>` : ""}
              <th>Seller</th>
              <th>Preference</th>
            </tr>
          </thead>
          <tbody>
            ${variants.map(([vk, v]) => variantRowTemplate(group.cardName, vk, v, hasEnriched, showRef)).join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

export function variantColumnGroupTemplate(hasEnriched, showRef) {
  return `
    <colgroup>
      ${hasEnriched ? `<col class="variant-col-set"><col class="variant-col-number"><col class="variant-col-lang">` : ""}
      <col class="variant-col-condition">
      <col class="variant-col-qty">
      <col class="variant-col-price">
      ${showRef ? `<col class="variant-col-ref"><col class="variant-col-delta">` : ""}
      <col class="variant-col-seller">
      <col class="variant-col-preference">
    </colgroup>
  `;
}

export function variantRowTemplate(cardName, variantKey, offer, hasEnriched, showRef) {
  const pref = (state.variantPreferences[cardName] || {})[variantKey] || "any";
  const prefClass = pref === "require" ? "pref-require" : pref === "prefer" ? "pref-prefer" : pref === "exclude" ? "pref-exclude" : "";
  const sellers = offer.allSellers ? [...new Set(offer.allSellers)].join(", ") : offer.sellerName || "";
  const candidateSellers = [...new Set(offer.candidateSellers || [])];
  const candidateCell = candidateSellers.length
    ? `${sellers ? " · " : ""}${escapeHtml(candidateSellers.join(", "))} <span class="candidate-badge">not in cart</span>`
    : "";

  let refCells = "";
  if (showRef) {
    const refData = getReferenceData(offer.cardName);
    const selectedPrice = Number(offer.unitPrice);
    const referencePrice = Number(refData?.price);
    const delta = Number.isFinite(selectedPrice) && Number.isFinite(referencePrice)
      ? calculatePriceDelta(selectedPrice, referencePrice)
      : null;
    const deltaColor = getDeltaColor(delta?.percentage);
    const deltaDisplay = formatDeltaDisplay(delta?.percentage);
    const refPrice = state.scryallLookupInProgress && !refData
      ? `<span class="reference-muted">Loading…</span>`
      : refData && !refData.error
        ? escapeHtml(formatReferenceMoney(refData.price, refData.currency))
        : `<span class="reference-muted">—</span>`;
    const refDelta = refData && !refData.error && delta
      ? `<span class="reference-delta-badge delta-${escapeAttribute(deltaColor)}" title="${escapeAttribute(`${formatMoney(selectedPrice)} vs ${formatReferenceMoney(referencePrice, refData.currency)} from ${refData.source || "Scryfall"}`)}">${escapeHtml(deltaDisplay)}</span>`
      : `<span class="reference-muted">—</span>`;
    refCells = `<td class="price-cell">${refPrice}</td><td class="price-cell">${refDelta}</td>`;
  }

  return `
    <tr class="${prefClass}" data-variant-key="${escapeAttribute(variantKey)}">
      ${hasEnriched ? `
        <td>${escapeHtml(offer.setName || "—")}</td>
        <td>${escapeHtml(offer.collectorNumber || "—")}</td>
        <td>${escapeHtml(offer.language || "—")}</td>
      ` : ""}
      <td>${escapeHtml(offer.condition || "Unknown")}</td>
      <td>${escapeHtml(offer.unresolvedQuantity ? "Unknown" : String(offer.quantity))}</td>
      <td class="price-cell">${escapeHtml(offer.unresolvedPrice ? "Unknown" : formatMoney(offer.unitPrice))}</td>
      ${refCells}
      <td class="variant-seller-cell">${escapeHtml(sellers)}${candidateCell}</td>
      <td>
        <select class="variant-pref-select" data-variant-pref data-variant-key="${escapeAttribute(variantKey)}" aria-label="Preference for this version">
          <option value="any" ${pref === "any" ? "selected" : ""}>Any version</option>
          <option value="prefer" ${pref === "prefer" ? "selected" : ""}>Prefer this</option>
          <option value="require" ${pref === "require" ? "selected" : ""}>Require this</option>
          <option value="exclude" ${pref === "exclude" ? "selected" : ""}>Exclude</option>
        </select>
      </td>
    </tr>
  `;
}

// Review step: is wants stock from the extension in play, and (after optimizing) did it help?
export function candidateStatusTemplate() {
  const status = state.candidateStatus;
  if (status === "checking") {
    return `<p class="candidate-status">Checking the extension for wants stock…</p>`;
  }
  if (status === "unavailable") {
    return `<p class="candidate-status">Wants stock: extension not connected on this page, so only your cart is used.</p>`;
  }
  const notes = candidateNotes();
  if (status === "none") {
    return `
      <p class="candidate-status">
        No wants stock loaded. Tip: load sellers' wants stock from your Cardmarket cart page to compare offers outside your cart.${notes}
      </p>
    `;
  }
  if (status === "loaded" && state.candidateStats) {
    const stats = state.candidateStats;
    const sellers = state.candidateSellers.length;
    const checked = `${stats.received} offer${stats.received === 1 ? "" : "s"} from ${sellers} seller${sellers === 1 ? "" : "s"}`;
    const impact = state.optimizationResult && !state.optimizationStale ? state.candidateImpact : null;
    let lead = `Wants stock loaded: ${checked}`;
    let rest = ` (${stats.beforeFilter} for cards in your cart). Optimize to see whether it beats your cart.`;
    if (impact?.state === "improved") {
      lead = `Wants stock: ${checked} — ${impact.savings === null ? "better plan" : `saves ${formatMoney(impact.savings)}${impact.estimate ? " (estimate)" : ""}`}`;
      rest = ".";
    } else if (impact?.state === "nothing-better") {
      lead = `Wants stock: ${checked} — nothing beats your cart`;
      rest = ".";
    }
    return `
      <p class="candidate-status candidate-status--active">
        <strong>${escapeHtml(lead)}</strong>${escapeHtml(rest)}
        Offers not in your cart are marked <span class="candidate-badge">not in cart</span> when you open a card.${notes}
      </p>
    `;
  }
  return "";
}

// Muted notes on captures that were not used, and on the no-wants-list fallback.
export function candidateNotes() {
  const lines = captureNotes({ excluded: state.candidateExcluded, fallback: state.candidateStatus === "loaded" && state.candidateFallback });
  const notes = [lines.excludedLine, lines.fallbackLine].filter(Boolean);
  return notes.map((line) => ` <span class="candidate-status-note">${escapeHtml(line)}</span>`).join("");
}

// Above the result: what the wants stock changed (or that it changed nothing).
export function candidateImpactTemplate() {
  const impact = state.candidateImpact;
  if (!impact) return "";
  const text = describeCandidateImpact(impact, formatMoney);
  const muted = [text.excludedLine, text.fallbackLine, text.slowLine]
    .filter(Boolean)
    .map((line) => `<p class="candidate-impact-muted">${escapeHtml(line)}</p>`)
    .join("");
  if (impact.state === "none") {
    if (state.candidateStatus === "unavailable") return "";
    return `
      <div class="candidate-impact candidate-impact--none">
        <p class="candidate-impact-tip">${escapeHtml(text.tip)}</p>
        ${muted}
      </div>
    `;
  }
  const { headline } = text;
  return `
    <section class="candidate-impact candidate-impact--${escapeAttribute(impact.state)}" aria-label="Wants stock comparison">
      <p class="candidate-impact-eyebrow">Wants stock</p>
      <p class="candidate-impact-headline">${escapeHtml(headline.lead)}<strong>${escapeHtml(headline.strong)}</strong>${escapeHtml(headline.tail)}</p>
      <p class="candidate-impact-detail">${escapeHtml(text.detail)}</p>
      ${muted}
    </section>
  `;
}

export function referenceStatusTemplate() {
  if (!state.referenceCheckEnabled) {
    return "";
  }

  if (state.scryallLookupInProgress) {
    return `<p class="note-text reference-status-text">Checking sellers, shipping, and stack-sized cart math…</p>`;
  }

  const referenceCount = Object.values(state.priceReferences).filter((entry) => entry && !entry.error).length;
  if (referenceCount > 0) {
    return `<p class="note-text reference-status-text">Reference prices are for context only; optimization still follows Cardmarket costs.</p>`;
  }

  return "";
}

export function referencePriceDisplay(referenceData) {
  if (state.scryallLookupInProgress && !referenceData) {
    return `<span class="reference-muted">Loading...</span>`;
  }

  if (!referenceData) {
    return `<span class="reference-muted">Pending</span>`;
  }

  if (referenceData.error) {
    return `<span class="reference-muted">Unavailable</span>`;
  }

  return `<span class="price-with-reference">${escapeHtml(formatReferenceMoney(referenceData.price, referenceData.currency))}</span>`;
}

export function referenceDeltaDisplay(referenceCard, referenceData) {
  if (state.scryallLookupInProgress && !referenceData) {
    return `<span class="reference-muted">Loading...</span>`;
  }

  if (!referenceData) {
    return `<span class="reference-muted">-</span>`;
  }

  if (referenceData.error || !referenceCard.hasReference) {
    return `<span class="price-with-reference"><span class="reference-muted">-</span>${tooltipChip(referenceErrorLabel(referenceData.reason || "unknown"))}</span>`;
  }

  return `<span class="price-with-reference"><span class="reference-delta-badge delta-${escapeAttribute(referenceCard.deltaColor)}" data-card-name="${escapeAttribute(referenceCard.cardName)}" data-price="${escapeAttribute(String(referenceCard.price))}">${escapeHtml(referenceCard.deltaDisplay)}</span>${tooltipChip(referenceDeltaTitle(referenceCard, referenceData))}</span>`;
}
