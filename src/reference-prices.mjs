// Scryfall reference price lookups and formatting.
import { state } from "./app-context.mjs?v=20261225y4";
import { getComparableDisplayName } from "./offer-groups.mjs?v=20261225y4";
import { formatMoney } from "./parser.mjs?v=20261225y4";
import { enrichCardWithReference } from "./price-verdict.mjs?v=20261225y4";

export function getReferenceData(cardName) {
  return state.priceReferences[normalizeReferenceKey(cardName)] || null;
}

export function normalizeReferenceKey(cardName) {
  return getComparableDisplayName(cardName)
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function formatReferenceMoney(price, currency = "EUR") {
  if (!Number.isFinite(Number(price))) {
    return "Unavailable";
  }

  return currency === "EUR"
    ? formatMoney(price)
    : `${currency} ${Number(price).toFixed(2)}`;
}

export function referenceSourceIcon(referenceData) {
  if (!referenceData || referenceData.error) {
    return "";
  }

  return "";
}

export function referenceErrorLabel(reason) {
  switch (reason) {
    case "no_price_available":
      return "Scryfall found the card but returned no market price.";
    case "not_found":
      return "Scryfall could not find this card name.";
    case "timeout":
      return "Scryfall lookup timed out.";
    case "network_error":
      return "Scryfall lookup failed because the network request did not complete.";
    default:
      return "Scryfall reference price is unavailable.";
  }
}

export function enrichOfferWithReference(offer) {
  return enrichCardWithReference(offer, getReferenceData(offer.cardName));
}

export function referenceDeltaTitle(referenceCard, referenceData) {
  if (!referenceCard?.hasReference || !referenceData || referenceData.error) {
    return "Scryfall reference unavailable";
  }

  return `${formatMoney(referenceCard.price)} vs ${formatReferenceMoney(referenceData.price, referenceData.currency)} from ${referenceData.source}`;
}

/**
 * Update reference price tooltips after Scryfall data loads
 *
 * This ensures that even if rows are re-rendered before Scryfall data arrives,
 * tooltips will be updated with correct reference prices when data becomes available.
 */
export function updateReferenceTooltips() {
  // Find all reference delta badges (both in desired cards and recommendations)
  const badges = document.querySelectorAll(".reference-delta-badge");

  badges.forEach((badge) => {
    // Find the card name from nearby table row's data attribute or text content
    const row = badge.closest("tr");
    if (!row) return;

    const cardNameAttr = row.getAttribute("data-card-name");
    const cardNameFromBadge = badge.getAttribute("data-card-name");
    const cardNameFromText = row.querySelector("td")?.textContent?.trim();
    const cardName = cardNameAttr || cardNameFromBadge || cardNameFromText;

    if (!cardName) return;

    // Get the current reference data for this card
    const referenceData = getReferenceData(cardName);
    const priceFromBadge = Number(badge.getAttribute("data-price"));
    const priceFromCell = Number(row.querySelector(".price-cell")?.getAttribute("data-price"));
    const referenceCard = enrichCardWithReference(
      {
        cardName,
        price: Number.isFinite(priceFromBadge)
          ? priceFromBadge
          : Number.isFinite(priceFromCell)
            ? priceFromCell
            : 0
      },
      referenceData
    );

    // Update the tooltip title with the correct reference data
    const correctTitle = referenceDeltaTitle(referenceCard, referenceData);
    badge.setAttribute("title", correctTitle);
  });
}
