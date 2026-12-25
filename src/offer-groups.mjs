// Demand model: cart sellers -> offer groups, variant keys, default quantities, review data.
import { state } from "./app-context.mjs?v=20261225y2";

// The card name without a trailing "(...)" (a version "(V.n)" or an embedded set name).
export function getComparableDisplayName(cardName) {
  return String(cardName || "")
    .replace(/\s+\([^)]+\)$/i, "")
    .trim()
    .replace(/\s+/g, " ");
}

// When do card names merge into one demand?
//  - By default every printing and version of a card is one demand: the trailing "(V.n)" or
//    embedded "(Set Name)" is dropped, so sellers' listings compete as alternatives.
//    Users narrow them with variant preferences. Paste input without suffixes merges by name.
//  - A card is split into one demand per version when ONE seller's cart holds two or more
//    different versions of it (Swamp (V.1), (V.2), (V.3) at the same seller): those are
//    different products bought together, not alternatives. Each version keeps its "(V.n)"
//    name, so its desired quantity and offers are its own.
//
// Each group also says which seller-stock offers it accepts (candidates.mjs):
//  - `cardKey` is the plain card key; the group's `cardName` may add a version, product or finish.
//  - `printingRule` { productIds, foil } limits it to its own printing: always for a Wizard demand
//    (exact product and foil state), and for a split cart version whose product IDs are known.
//    null = any printing. An applied wants row replaces it with the user's own rules.
const VERSION_SUFFIX = /\s+\(V\.\d+\)\s*$/i;

function versionOf(cardName) {
  return String(cardName || "").match(VERSION_SUFFIX)?.[0].trim().toLowerCase() || "";
}

export function findSplitCardKeys(sellers) {
  const split = new Set();
  sellers.forEach((seller) => {
    const versionsByCard = new Map();
    seller.items.forEach((item) => {
      const key = normalizeOfferKey(item.cardName);
      if (!key) return;
      if (!versionsByCard.has(key)) versionsByCard.set(key, new Set());
      versionsByCard.get(key).add(versionOf(item.cardName));
    });
    versionsByCard.forEach((versions, key) => {
      if (versions.size >= 2) split.add(key);
    });
  });
  return split;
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
  const wizardSelection = sellers.some((seller) => seller.source === "wizard-capture");
  const groups = new Map();
  const splitKeys = findSplitCardKeys(sellers);

  sellers.forEach((seller, sellerIndex) => {
    seller.items.forEach((item, itemIndex) => {
      const baseKey = normalizeOfferKey(item.cardName);
      if (!baseKey) return;
      const version = splitKeys.has(baseKey) ? versionOf(item.cardName) : "";
      const ordinaryCardKey = version ? `${baseKey} ${version}` : baseKey;
      const exactProductKey = wizardSelection
        ? `${item.productId || `unknown:${sellerIndex}:${itemIndex}`}|${item.foil === true ? "foil" : item.foil === false ? "nonfoil" : `foil-unknown:${sellerIndex}:${itemIndex}`}`
        : "";
      const cardKey = wizardSelection ? `${ordinaryCardKey}|wizard:${exactProductKey}` : ordinaryCardKey;
      const baseCardName = version ? `${getComparableDisplayName(item.cardName)} (${version.slice(1, -1).toUpperCase()})` : getComparableDisplayName(item.cardName);
      const cardName = wizardSelection ? `${baseCardName} [${item.productId ? `product ${item.productId}` : `article ${item.articleId || itemIndex + 1}`}, ${item.foil === true ? "foil" : item.foil === false ? "nonfoil" : "foil unknown"}]` : baseCardName;

      if (!groups.has(cardKey)) {
        groups.set(cardKey, {
          cardName,
          cardKey: baseKey,
          split: Boolean(version),
          variantMaxQty: new Map(),
          lowestUnitPrice: Number.POSITIVE_INFINITY,
          highestUnitPrice: 0,
          offers: []
        });
      }

      const group = groups.get(cardKey);
      const quantity = Number.isInteger(item.quantity) && item.quantity > 0 ? item.quantity : 0;
      const unitPrice = Number.isFinite(item.price) && item.price >= 0 ? item.price : null;

      // If the parser embedded the set name inside the card name as "(Set Name)",
      // extract it so variant deduplication and the variant table both work correctly.
      const rawCardName = String(item.cardName || "");
      const embeddedSet = !item.setName ? (rawCardName.match(/\s+\(([^)]+)\)$/)?.[1] || "") : "";
      const effectiveSetName = item.setName || embeddedSet;

      // Track max qty per unique variant — same variant from competing sellers does not add up
      const vk = makeVariantKey({ ...item, setName: effectiveSetName });
      if (wizardSelection) {
        group.variantMaxQty.set(vk, (group.variantMaxQty.get(vk) || 0) + quantity);
      } else {
        group.variantMaxQty.set(vk, Math.max(group.variantMaxQty.get(vk) || 0, quantity));
      }

      if (unitPrice !== null) {
        group.lowestUnitPrice = Math.min(group.lowestUnitPrice, unitPrice);
        group.highestUnitPrice = Math.max(group.highestUnitPrice, unitPrice);
      }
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
        foil: typeof item.foil === "boolean" ? item.foil : null,
        signed: typeof item.signed === "boolean" ? item.signed : null,
        altered: typeof item.altered === "boolean" ? item.altered : null,
        extras: Array.isArray(item.extras) ? item.extras : [],
        comment: item.comment || "",
        quantity,
        unitPrice,
        unresolvedQuantity: quantity === 0,
        unresolvedPrice: unitPrice === null,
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
        cardKey: group.cardKey,
        printingRule: printingRuleFor(group, wizardSelection),
        requiredQuantity,
        variantCount: group.variantMaxQty.size,
        sellerCount: new Set(group.offers.map((o) => o.sellerName)).size,
        lowestUnitPrice: Number.isFinite(group.lowestUnitPrice) ? group.lowestUnitPrice : null,
        highestUnitPrice: Number.isFinite(group.highestUnitPrice) ? group.highestUnitPrice : 0,
        wizardSelection,
        unresolvedQuantity: group.offers.some((offer) => offer.unresolvedQuantity),
        unresolvedPrice: group.offers.some((offer) => offer.unresolvedPrice),
        offers: group.offers
      };
    })
    .sort((a, b) => a.cardName.localeCompare(b.cardName));
}

function printingRuleFor(group, wizardSelection) {
  const productIds = [...new Set(group.offers.map((offer) => String(offer.productId || "")))];
  // One Wizard group holds one product and one foil state (see cardKey above); null = unknown.
  if (wizardSelection) return { productIds, foil: group.offers[0].foil };
  return group.split && !productIds.includes("") ? { productIds } : null;
}

export function unresolvedOfferRows(sellers) {
  const unresolved = [];
  sellers.forEach((seller, sellerIndex) => {
    (seller.items || []).forEach((item, itemIndex) => {
      const context = `${seller.sellerName || `Seller ${sellerIndex + 1}`} · ${item.cardName || `row ${itemIndex + 1}`}${item.articleId ? ` · article ${item.articleId}` : ""}`;
      if (!Number.isInteger(item.quantity) || item.quantity < 1) unresolved.push({ sellerIndex, itemIndex, field: "quantity", context });
      if (!Number.isFinite(item.price) || item.price < 0) unresolved.push({ sellerIndex, itemIndex, field: "price", context });
    });
  });
  return unresolved;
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
