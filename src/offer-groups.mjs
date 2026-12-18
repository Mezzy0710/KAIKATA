// Demand model: cart sellers -> offer groups, variant keys, default quantities, review data.
import { state } from "./app-context.mjs?v=20261218a";

export function getComparableDisplayName(cardName) {
  return String(cardName || "")
    .replace(/\s+\([^)]+\)$/i, "")
    .trim()
    .replace(/\s+/g, " ");
}

export function toReviewData() {
  const offerGroups = buildOfferGroups(state.parsed.sellers);
  return {
    rawText: state.parsed.rawText,
    optimizationModel: {
      requiredCards: offerGroups.map((group) => ({
        cardName: group.cardName,
        reviewQuantity: group.requiredQuantity,
        offers: group.offers
      })),
      sellerFixedCosts: state.parsed.sellers.map((seller) => ({
        sellerName: seller.sellerName,
        sellerCountry: seller.sellerCountry,
        shippingMethod: seller.shippingMethod,
        tracked: seller.trackingStatus,
        shippingValue: seller.shippingValue,
        trusteeValue: seller.trusteeValue
      }))
    },
    sellers: state.parsed.sellers.map((seller) => ({
      sellerName: seller.sellerName,
      shippingMethod: seller.shippingMethod,
      trackingStatus: seller.trackingStatus,
      sellerCountry: seller.sellerCountry,
      articleValue: seller.articleValue,
      shippingValue: seller.shippingValue,
      trusteeValue: seller.trusteeValue,
      total: seller.total,
      items: seller.items.map((item) => ({
        cardName: item.cardName,
        setName: item.setName || "",
        rarity: item.rarity || "",
        condition: item.condition,
        quantity: item.quantity,
        price: item.price,
        rawLine: item.rawLine
      })),
      rawText: seller.rawText
    }))
  };
}

export function buildOfferGroups(sellers) {
  const groups = new Map();

  sellers.forEach((seller, sellerIndex) => {
    seller.items.forEach((item, itemIndex) => {
      const cardKey = normalizeOfferKey(item.cardName);
      const cardName = getComparableDisplayName(item.cardName);
      if (!cardKey) return;

      if (!groups.has(cardKey)) {
        groups.set(cardKey, {
          cardName,
          variantMaxQty: new Map(),
          lowestUnitPrice: Number.POSITIVE_INFINITY,
          highestUnitPrice: 0,
          offers: []
        });
      }

      const group = groups.get(cardKey);
      const quantity = Number(item.quantity || 1);
      const unitPrice = Number(item.price || 0);

      // If the parser embedded the set name inside the card name as "(Set Name)",
      // extract it so variant deduplication and the variant table both work correctly.
      const rawCardName = String(item.cardName || "");
      const embeddedSet = !item.setName ? (rawCardName.match(/\s+\(([^)]+)\)$/)?.[1] || "") : "";
      const effectiveSetName = item.setName || embeddedSet;

      // Track max qty per unique variant — same variant from competing sellers does not add up
      const vk = makeVariantKey({ ...item, setName: effectiveSetName });
      group.variantMaxQty.set(vk, Math.max(group.variantMaxQty.get(vk) || 0, quantity));

      group.lowestUnitPrice = Math.min(group.lowestUnitPrice, unitPrice);
      group.highestUnitPrice = Math.max(group.highestUnitPrice, unitPrice);
      group.offers.push({
        sellerName: seller.sellerName,
        sellerId: seller.sellerId || "",
        sellerProfileUrl: seller.sellerProfileUrl || "",
        shipmentId: seller.shipmentId || "",
        sellerIndex,
        itemIndex,
        itemId: item.id || "",
        articleId: item.articleId || "",
        productId: item.productId || "",
        productUrl: item.productUrl || "",
        cardName: item.cardName,
        comparableCardName: cardName,
        setName: effectiveSetName,
        expansionId: item.expansionId || "",
        collectorNumber: item.collectorNumber || "",
        rarity: item.rarity || "",
        rarityCode: item.rarityCode || "",
        condition: item.condition,
        conditionCode: item.conditionCode || "",
        language: item.language || "",
        languageCode: item.languageCode || "",
        comment: item.comment || "",
        quantity,
        unitPrice,
        sellerCountry: seller.sellerCountry,
        shippingMethod: seller.shippingMethod,
        tracked: seller.trackingStatus,
        source: "cart"
      });
    });
  });

  return [...groups.values()]
    .map((group) => {
      const requiredQuantity = [...group.variantMaxQty.values()].reduce((a, b) => a + b, 0);
      return {
        cardName: group.cardName,
        requiredQuantity,
        variantCount: group.variantMaxQty.size,
        sellerCount: new Set(group.offers.map((o) => o.sellerName)).size,
        lowestUnitPrice: Number.isFinite(group.lowestUnitPrice) ? group.lowestUnitPrice : 0,
        highestUnitPrice: Number.isFinite(group.highestUnitPrice) ? group.highestUnitPrice : 0,
        offers: group.offers
      };
    })
    .sort((a, b) => a.cardName.localeCompare(b.cardName));
}

export function makeVariantKey(item) {
  return [item.setName || "", item.collectorNumber || "", item.language || "", item.condition || ""].join("|");
}

export function hasAnyPreference(cardName) {
  const prefs = state.variantPreferences[cardName] || {};
  return Object.values(prefs).some((p) => p !== "any");
}

// Default to one copy per card; users raise it manually when they want duplicates.
export function buildDefaultDesiredQuantities(offerGroups) {
  return Object.fromEntries(offerGroups.map((group) => [group.cardName, 1]));
}

export function getTotalCopies(offerGroups) {
  return offerGroups.reduce((sum, group) => sum + group.requiredQuantity, 0);
}

export function normalizeOfferKey(cardName, setName = "") {
  return getComparableDisplayName(cardName)
    .toLowerCase()
    .concat(setName ? ` ${String(setName).toLowerCase()}` : "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
