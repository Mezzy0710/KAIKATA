// Demand -> search groups (pure). A demand is one cart card or one selected wants row.
//
// Search groups carry a stable `demandId` into every candidate. An independent demand that one
// eligible listing can fill is atomic (one listing, the requested quantity). If no listing can
// fill it alone, the demand becomes one unit slot per available copy, including partial
// shortages. Slots from different demands may refer to the same listing; optimizer-search.mjs
// enforces their shared listing capacity.
//
// splitCopies: every demand as unit slots. cart-optimizer.mjs searches with atomic demands first and
// then with these, so copies are split across listings only where that lowers the total.
// allows(offer, demandIndex) leaves offers out (plan-choices.mjs).
import { limitedProducts } from "./product-limit.mjs?v=20261226a1";

export function buildDemandGroups(offerGroups, { desiredQuantityByCard, variantPreferences, makeVariantKey, allows = null, splitCopies = false }) {
  const groups = [];
  const demands = [];
  const eligibleByDemand = new Map(); // demandId → every offer its preferences allow

  // Detect competition after filtering. A whole listing can appear sufficient
  // until a different want needs part of it. Only shared demands need to split.
  const owners = new Map();
  const prepared = offerGroups.map(sourceGroup => {
    const preferences = variantPreferences[sourceGroup.cardName] || {};
    const eligibleOffers = (sourceGroup.offers || []).filter(preferenceFilter(preferences, makeVariantKey)).filter((offer) => listingQuantity(offer) > 0); // 0: sold since
    const row = { preferences, eligibleOffers, sharesStock: false };
    if (desiredQuantityByCard[sourceGroup.cardName] !== 0) {
      for (const offer of eligibleOffers) {
        const key = `${offer.sellerIndex}:${offer.itemIndex}`;
        const owner = owners.get(key);
        if (owner && owner !== row) owner.sharesStock = row.sharesStock = true;
        owners.set(key, row);
      }
    }
    return row;
  });
  // A product this order could buy more often than Cardmarket allows: the search and the exact calculation count its copies.
  const limited = limitedProducts(prepared.map(({ eligibleOffers }, index) => ({ copies: desiredQuantityByCard[offerGroups[index].cardName] ?? 1, offers: eligibleOffers })).filter(({ copies }) => copies > 0));
  if (limited.size) for (const row of prepared) row.eligibleOffers = row.eligibleOffers.map((offer) => (limited.has(String(offer.productId || "")) ? { ...offer, limitedProduct: String(offer.productId) } : offer));

  for (const [demandIndex, sourceGroup] of offerGroups.entries()) {
    const desiredQuantity = desiredQuantityByCard[sourceGroup.cardName] ?? 1;
    const demandId = `demand:${demandIndex}`;
    const demandKey = sourceGroup.cardName;

    if (desiredQuantity === 0) {
      const empty = {
        ...sourceGroup,
        requiredQuantity: 0,
        desiredQuantity: 0,
        demandId,
        demandKey,
        candidates: []
      };
      groups.push(empty);
      demands.push({ cardName: sourceGroup.cardName, demandId, desiredQuantity: 0, availableQuantity: 0, mode: "excluded", group: empty });
      continue;
    }

    const { preferences, sharesStock } = prepared[demandIndex];
    const eligibleOffers = prepared[demandIndex].eligibleOffers.filter((offer) => !allows || allows(offer, demandIndex));
    eligibleByDemand.set(demandId, eligibleOffers);
    const availableQuantity = eligibleOffers.reduce((sum, offer) => sum + listingQuantity(offer), 0);
    const wholeOffers = eligibleOffers.filter((offer) => listingQuantity(offer) >= desiredQuantity);
    const sortOffers = (offers, requiredQuantity = desiredQuantity, unitSlot = false) => offers
      .map((offer) => ({
        ...offer,
        requiredQuantity,
        demandId,
        demandKey,
        ...(unitSlot ? { unitSlot: true } : {})
      }))
      .sort((a, b) => {
        const aPreference = preferences[makeVariantKey(a)] || "any";
        const bPreference = preferences[makeVariantKey(b)] || "any";
        if (aPreference === "prefer" && bPreference !== "prefer") return -1;
        if (bPreference === "prefer" && aPreference !== "prefer") return 1;
        return a.unitPrice - b.unitPrice;
      });

    if (wholeOffers.length && ((!sharesStock && !splitCopies) || desiredQuantity === 1)) {
      const whole = {
        ...sourceGroup,
        requiredQuantity: desiredQuantity,
        desiredQuantity,
        demandId,
        demandKey,
        candidates: sortOffers(wholeOffers)
      };
      groups.push(whole);
      demands.push({ cardName: sourceGroup.cardName, demandId, desiredQuantity, availableQuantity, mode: "single", group: whole });
      continue;
    }

    if (availableQuantity > 0) {
      // For split or competing demands, model only copies that can possibly be
      // allocated. Other demands may share these same listings, so the search can leave
      // some of these slots empty; the demand record below retains the full requested amount.
      const slotCount = Math.min(desiredQuantity, availableQuantity);
      const base = {
        ...sourceGroup,
        requiredQuantity: 1,
        desiredQuantity: 1,
        unitSlot: true,
        demandQuantity: desiredQuantity,
        demandId,
        demandKey,
        candidates: sortOffers(eligibleOffers, 1, true)
      };
      groups.push(...Array.from({ length: slotCount }, () => ({ ...base, candidates: base.candidates })));
      demands.push({
        cardName: sourceGroup.cardName,
        demandId,
        desiredQuantity,
        availableQuantity,
        mode: availableQuantity >= desiredQuantity ? "multi" : "short",
        group: { ...base, requiredQuantity: desiredQuantity, desiredQuantity, unitSlot: undefined }
      });
      continue;
    }

    // An empty eligible pool is meaningful. In particular, never reintroduce variants
    // that the user excluded merely because filtering removed every offer.
    const empty = {
      ...sourceGroup,
      requiredQuantity: desiredQuantity,
      desiredQuantity,
      demandId,
      demandKey,
      candidates: []
    };
    groups.push(empty);
    demands.push({ cardName: sourceGroup.cardName, demandId, desiredQuantity, availableQuantity: 0, mode: "short", group: empty });
  }

  return { groups, demands, eligibleByDemand };
}

// The user's variant preferences of one card as a filter for its offers.
export function preferenceFilter(preferences = {}, makeVariantKey) {
  const hasRequiredVariant = Object.values(preferences).some((preference) => preference === "require");
  return (offer) => {
    const preference = preferences[makeVariantKey(offer)] || "any";
    if (preference === "exclude") return false;
    return !hasRequiredVariant || preference === "require";
  };
}

function listingQuantity(offer) {
  const quantity = Number(offer.quantity ?? 0);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
}

// Fold all allocations of the same listing into one plan row. This includes unit slots
// and separate wants rows sharing a listing; the final quantity still has to pass the
// shared-capacity invariant in optimizer-search.mjs.
export function mergeUnitSlots(selectedOffers) {
  const merged = [];
  const byListing = new Map();
  for (const offer of selectedOffers) {
    const key = `${offer.sellerIndex}:${offer.itemIndex}`;
    const existing = byListing.get(key);
    if (existing) {
      existing.requiredQuantity += Number(offer.requiredQuantity || 1);
      continue;
    }
    const entry = { ...offer, requiredQuantity: Number(offer.requiredQuantity || 1) };
    delete entry.unitSlot;
    delete entry.demandId;
    delete entry.demandKey;
    byListing.set(key, entry);
    merged.push(entry);
  }
  return merged;
}
