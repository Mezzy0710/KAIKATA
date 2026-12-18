// Demand -> search groups (pure). A demand is one card (or one version of it) with a desired
// quantity and the offers that may serve it.
//
// Single-offer mode (today's behavior): when at least one eligible offer holds the whole
// desired quantity, the demand is one group and the search picks exactly one offer for it.
//
// Multi-offer mode: when no single eligible offer holds the desired quantity but the eligible
// offers together do, the demand is expanded into one unit slot per copy. A slot has
// requiredQuantity 1 and the same candidates; the search never assigns more slots to a listing
// than its quantity (optimizer-search.mjs). After the search `mergeUnitSlots` folds the slots
// back into one entry per listing with requiredQuantity = copies taken from it.
//
// If even all eligible offers together fall short, the demand stays in single-offer mode with
// the best partial offers, and the result reports it as insufficient (the old fallback).
export function buildDemandGroups(offerGroups, { desiredQuantityByCard, variantPreferences, makeVariantKey }) {
  const groups = [];
  const demands = [];
  for (const group of offerGroups) {
    const desiredQty = desiredQuantityByCard[group.cardName] ?? 1;
    if (desiredQty === 0) {
      const empty = { ...group, requiredQuantity: 0, desiredQuantity: 0, candidates: [] };
      groups.push(empty);
      demands.push({ cardName: group.cardName, desiredQuantity: 0, availableQuantity: 0, mode: "excluded", group: empty });
      continue;
    }
    const prefs = variantPreferences[group.cardName] || {};
    const hasRequire = Object.values(prefs).some((p) => p === "require");
    const eligibleOffers = group.offers.filter((offer) => {
      const pref = prefs[makeVariantKey(offer)] || "any";
      if (pref === "exclude") return false;
      if (hasRequire) return pref === "require";
      return true;
    });
    const sortOffers = (offers) => offers
      .map((offer) => ({ ...offer, requiredQuantity: desiredQty }))
      .sort((a, b) => {
        const aPref = prefs[makeVariantKey(a)] || "any";
        const bPref = prefs[makeVariantKey(b)] || "any";
        if (aPref === "prefer" && bPref !== "prefer") return -1;
        if (bPref === "prefer" && aPref !== "prefer") return 1;
        return a.unitPrice - b.unitPrice;
      });
    const pool = eligibleOffers.length ? eligibleOffers : group.offers;
    const availableQuantity = pool.reduce((sum, offer) => sum + Number(offer.quantity || 0), 0);
    const validOffers = eligibleOffers.filter((offer) => offer.quantity >= desiredQty);

    if (!validOffers.length && desiredQty > 1 && availableQuantity >= desiredQty) {
      const base = { ...group, requiredQuantity: 1, desiredQuantity: 1, unitSlot: true, demandQuantity: desiredQty };
      const candidates = sortOffers(pool).map((offer) => ({ ...offer, requiredQuantity: 1, unitSlot: true }));
      const slots = Array.from({ length: desiredQty }, () => ({ ...base, candidates }));
      groups.push(...slots);
      demands.push({ cardName: group.cardName, desiredQuantity: desiredQty, availableQuantity, mode: "multi", group: { ...base, requiredQuantity: desiredQty, desiredQuantity: desiredQty, candidates } });
      continue;
    }

    const whole = {
      ...group,
      requiredQuantity: desiredQty,
      desiredQuantity: desiredQty,
      candidates: sortOffers(validOffers.length ? validOffers : eligibleOffers.length ? eligibleOffers : group.offers)
    };
    groups.push(whole);
    demands.push({ cardName: group.cardName, desiredQuantity: desiredQty, availableQuantity, mode: validOffers.length ? "single" : "short", group: whole });
  }
  return { groups, demands };
}

// One entry per listing: unit slots of the same listing fold into requiredQuantity = count.
// Entries of other groups pass through unchanged and keep their order.
export function mergeUnitSlots(selectedOffers) {
  const merged = [];
  const bySlotListing = new Map();
  for (const offer of selectedOffers) {
    if (!offer.unitSlot) {
      merged.push(offer);
      continue;
    }
    const key = `${offer.sellerIndex}:${offer.itemIndex}`;
    const existing = bySlotListing.get(key);
    if (existing) {
      existing.requiredQuantity += 1;
    } else {
      const entry = { ...offer, requiredQuantity: 1 };
      delete entry.unitSlot;
      bySlotListing.set(key, entry);
      merged.push(entry);
    }
  }
  return merged;
}
