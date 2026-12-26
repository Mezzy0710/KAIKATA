// Offers captured from sellers' "Articles on My Wants List" pages (extension), turned
// into extra optimizer candidates. Pure: card and variant keys are injected so this
// module matches the app's grouping exactly.
//
// Demand stays the cart: a candidate is only used for a card that is already in the cart, and
// never changes how many copies are wanted. It is tested against every demand with its card name
// (three Swamp versions are three demands) and joins each one whose rules it meets: the demand's
// printing rule (offer-groups.mjs) and the caller's candidateEligible (the applied wants row, or
// the Wizard's own choices without one).
// A candidate seller already in the cart is the same seller (same sellerIndex, country
// and shipping calibration); any other seller is appended as a new seller entry.
//
// One article is one listing, whatever its price: stock of an article that is already in the cart
// updates the cart's row (newer price, available copies) instead of adding a second offer. The
// row keeps `cartQuantity` and, after a price change, `cartUnitPrice`; copies above cartQuantity
// become an "add" of their own after the optimization (splitCartAdditions). A cart article that is
// missing from the stock is left alone: a page does not prove that it was sold.
import { conditionRank, isReadableOffer, shipsTrackedOnly } from "./offer-check.mjs?v=20261226b1";
import { versionOf } from "./offer-groups.mjs?v=20261226b1";

const PRICE_EPSILON = 0.005;
export const MAX_CANDIDATES_PER_CARD_SELLER = 3;
export function normalizeSellerName(name) {
  return String(name || "").trim().toLowerCase();
}

// cartSellers / offerGroups: the cart-only data (buildOfferGroups output).
// candidateSellers: [{ sellerName, sellerCountry, capturedAt, stale, offers: [...] }] from the extension.
// cardKey(name) → grouping key (the app's normalizeOfferKey); variantKey(offer) → variant key.
// desiredQuantityByCard: wanted copies per group name (as in demand-fill.mjs), group.requiredQuantity without it.
// cartReadAt: when the cart was read; an older capture does not change its prices.
// everyOffer: keep all offers the rules allow, not only those worth comparing (plan-choices.mjs lists them).
// Returns the offers with stock (offerGroups) and the cart alone at today's prices (cartOfferGroups:
// the very same groups when the stock says nothing new about the cart's articles).
export function mergeCandidateOffers({
  cartSellers = [],
  offerGroups = [],
  candidateSellers = [],
  cardKey,
  variantKey,
  variantPreferences = {},
  candidateEligible = () => true,
  maxPerCardSeller = MAX_CANDIDATES_PER_CARD_SELLER,
  desiredQuantityByCard = null,
  cartReadAt = "",
  everyOffer = false
}) {
  const stats = { received: 0, unreadable: 0, notInCart: 0, alreadyInCart: 0, moreInCart: 0, excludedByDemand: 0, otherCopy: 0, otherPrinting: 0, excludedByPreference: 0, beforeFilter: 0, afterFilter: 0, newSellers: 0, staleSellers: 0 };
  const groupsByKey = new Map();
  for (const group of offerGroups) {
    const key = group.cardKey ?? cardKey(group.displayCardName || group.cardName);
    if (!groupsByKey.has(key)) groupsByKey.set(key, []);
    groupsByKey.get(key).push(group);
  }
  const sellers = [...cartSellers];
  const sellerIndexByName = new Map(cartSellers.map((seller, index) => [normalizeSellerName(seller.sellerName), index]));
  const candidatesByGroup = new Map(); // group → Map(sellerIndex → offers[])
  // What became of every captured offer: "not-wanted" (another card), "printing", "in-cart",
  // "unreadable" (price or quantity), "otherCopy" (another language or condition than the Wizard chose),
  // "rules" (the wants rules or the user's own preferences) or "compared" (the optimizer saw it,
  // or a cheaper equal one of the same seller).
  const outcomes = [];
  const cartRows = indexCartRows(cartSellers, cardKey);
  const updates = new Map(); // listing key of a cart row → what the stock says about it

  for (const capture of candidateSellers) {
    const nameKey = normalizeSellerName(capture.sellerName);
    if (!nameKey || !Array.isArray(capture.offers)) continue;
    if (capture.stale) stats.staleSellers += 1;

    let sellerIndex = sellerIndexByName.get(nameKey);
    if (sellerIndex === undefined) {
      sellerIndex = sellers.length;
      sellers.push(newCandidateSeller(capture));
      sellerIndexByName.set(nameKey, sellerIndex);
      stats.newSellers += 1;
    } else if (shipsTrackedOnly(capture)) {
      sellers[sellerIndex] = { ...sellers[sellerIndex], ...(capture.wizardShipments ? { wizardShipments: capture.wizardShipments } : {}), trackedOnly: true };
    } else if (capture.wizardShipments) {
      sellers[sellerIndex] = { ...sellers[sellerIndex], wizardShipments: capture.wizardShipments };
    }
    const seller = sellers[sellerIndex];
    // Articles of an imported Wizard result that were sold since (wizard-results.mjs). A real cart holds its copies.
    for (const { key, articleId, item } of cartRows.get(nameKey) || []) {
      if (articleId && capture.soldOut?.includes(articleId)) updates.set(key, { cartQuantity: Number(item.quantity) || 0, quantity: 0 });
    }

    for (const captured of capture.offers) {
      stats.received += 1;
      const outcome = { sellerIndex, sellerName: seller.sellerName, offer: captured, reason: "compared" };
      outcomes.push(outcome);
      if (!isReadableOffer(captured)) {
        stats.unreadable += 1;
        outcome.reason = groupsByKey.has(cardKey(captured.cardName)) ? "unreadable" : "not-wanted";
        continue;
      }
      // The wants page also lists articles that are already in the cart.
      const ownRows = takeCartRows(cartRows.get(nameKey), captured, cardKey);
      if (ownRows.length) {
        stats.alreadyInCart += 1;
        outcome.reason = "in-cart";
        if (updateCartRows(updates, ownRows, captured, isNewer(captured.capturedAt || capture.capturedAt, cartReadAt))) stats.moreInCart += 1;
        continue;
      }
      const sameName = groupsByKey.get(cardKey(captured.cardName));
      if (!sameName) {
        stats.notInCart += 1;
        outcome.reason = "not-wanted";
        continue;
      }
      const samePrinting = demandsForPrinting(sameName, captured);
      if (!samePrinting.length) {
        stats.otherPrinting += 1;
        outcome.reason = "printing";
        continue;
      }
      const matches = samePrinting
        .map((group) => ({ group, offer: candidateOffer(captured, group, seller, sellerIndex, capture) }))
        .filter(({ group, offer }) => candidateEligible({ capture, captured, group, offer }));
      if (!matches.length) {
        // Without a wants row, a Wizard demand compares with the copies the Wizard chose.
        const byRules = samePrinting.some((group) => group.selectedWant || !group.wizardSelection);
        stats[byRules ? "excludedByDemand" : "otherCopy"] += 1;
        outcome.reason = byRules ? "rules" : "otherCopy";
        continue;
      }
      for (const { group, offer } of matches) {
        if (!candidatesByGroup.has(group)) candidatesByGroup.set(group, new Map());
        const bySeller = candidatesByGroup.get(group);
        if (!bySeller.has(sellerIndex)) bySeller.set(sellerIndex, []);
        bySeller.get(sellerIndex).push(offer);
      }
      stats.beforeFilter += 1;
    }
  }

  const updated = offerGroups.map((group) => {
    const offers = group.offers.map((offer) => ({ ...offer, source: offer.source || "cart", ...updates.get(listingKey(offer)) }));
    return { group, offers, changed: offers.some((offer) => updates.has(listingKey(offer))) };
  });
  const wantedCopies = (group) => Number(desiredQuantityByCard ? desiredQuantityByCard[group.cardName] ?? 1 : group.requiredQuantity ?? 1);

  // Articles of a parcel whose shipping a Wizard result showed: that parcel can be cheaper as a whole.
  const parcelArticles = sellers.map((seller) => new Set((seller.wizardShipments || []).flatMap(({ articles }) => articles.map((article) => article.articleId))));

  // An offer that joined several demands counts once.
  const keptOffers = new Set();
  const refusedOffers = new Set();
  const mergedGroups = updated.map(({ group, offers: cartOffers, changed }) => {
    const bySeller = candidatesByGroup.get(group);
    if (!bySeller) return { ...withPriceRange(group, cartOffers, changed), candidateCount: 0 };

    const kept = [];
    bySeller.forEach((offers, sellerIndex) => {
      // Demands that share a listing can each need their copies of it.
      const ids = new Set(offers.map(listingKey));
      const together = [...candidatesByGroup].reduce((sum, [other, sellersOf]) => (
        other !== group && sellersOf.get(sellerIndex)?.some((offer) => ids.has(listingKey(offer))) ? sum + wantedCopies(other) : sum), wantedCopies(group));
      kept.push(...prefilter(offers, {
        prefs: variantPreferences[group.cardName] || variantPreferences[group.displayCardName] || {},
        inParcel: parcelArticles[sellerIndex], variantKey, maxVersions: maxPerCardSeller, wanted: wantedCopies(group), together, refused: refusedOffers, everyOffer
      }));
    });
    kept.forEach((offer) => keptOffers.add(listingKey(offer)));
    return { ...withPriceRange(group, [...cartOffers, ...kept], true), candidateCount: kept.length };
  });

  stats.afterFilter = keptOffers.size;
  const refused = new Set([...refusedOffers].filter((key) => !keptOffers.has(key)));
  stats.excludedByPreference = refused.size;
  for (const outcome of outcomes) {
    if (outcome.reason === "compared" && refused.has(`${outcome.sellerIndex}:cand:${outcome.offer.idArticle}`)) outcome.reason = "rules";
  }
  const cartOfferGroups = updated.some(({ changed }) => changed)
    ? updated.map(({ group, offers, changed }) => (changed
      ? withPriceRange(group, offers.map((offer) => ({ ...offer, quantity: Math.min(offer.quantity, offer.cartQuantity ?? offer.quantity) })), true)
      : group))
    : offerGroups;
  return { sellers, offerGroups: mergedGroups, cartOfferGroups, stats, outcomes };
}

function withPriceRange(group, offers, changed) {
  const prices = changed ? offers.map((offer) => offer.unitPrice).filter(Number.isFinite) : [];
  return prices.length ? { ...group, offers, lowestUnitPrice: Math.min(...prices), highestUnitPrice: Math.max(...prices) } : { ...group, offers };
}

// ── the cart's own articles ─────────────────────────────────────────────────────────────────
// seller name → rows. A seller can have more than one block in a cart.
function indexCartRows(cartSellers, cardKey) {
  const bySeller = new Map();
  cartSellers.forEach((seller, sellerIndex) => {
    const key = normalizeSellerName(seller.sellerName);
    if (!key) return;
    if (!bySeller.has(key)) bySeller.set(key, []);
    (seller.items || []).forEach((item, itemIndex) => bySeller.get(key).push({
      key: `${sellerIndex}:${itemIndex}`, item, name: cardKey(item.cardName), articleId: String(item.articleId || ""), taken: false
    }));
  });
  return bySeller;
}

// The cart rows a captured offer is about. The article ID decides; only a row without one is
// compared by its details, and it stands for one article.
function takeCartRows(rows = [], captured, cardKey) {
  const articleId = String(captured.idArticle);
  const own = rows.filter((row) => row.articleId === articleId);
  if (own.length) return own;
  const name = cardKey(captured.cardName);
  const alike = rows.find((row) => !row.articleId && !row.taken && row.name === name && sameDetails(row.item, captured));
  if (!alike) return [];
  alike.taken = true;
  return [alike];
}

const text = (value) => String(value ?? "").trim().toLowerCase();

// Known on both sides and different = another article. Set names are not compared: a cart names
// the collector number, a stock page the set.
function sameDetails(item, captured) {
  const differs = (left, right) => left !== "" && right !== "" && left !== right;
  const condition = (value) => { const rank = conditionRank(value); return rank < 0 ? text(value) : String(rank); };
  return !differs(text(item.productId), text(captured.productId))
    && !differs(versionOf(item.cardName), versionOf(captured.cardName))
    && !differs(text(item.language), text(captured.language))
    && !differs(condition(item.condition), condition(captured.condition))
    && ["foil", "signed", "altered"].every((field) => typeof item[field] !== "boolean" || typeof captured[field] !== "boolean" || item[field] === captured[field])
    && Number.isFinite(item.price) && Math.abs(item.price - captured.price) <= PRICE_EPSILON;
}

function isNewer(capturedAt, cartReadAt) {
  const captured = Date.parse(capturedAt || ""), cart = Date.parse(cartReadAt || "");
  return !(Number.isFinite(captured) && Number.isFinite(cart) && captured < cart);
}

// Records price and available copies for the rows of one article. Rows that share an article
// share its copies; what is left over belongs to the first row. Returns whether there is more
// than the cart holds.
function updateCartRows(updates, rows, captured, newer) {
  // What was read before the cart does not take its copies away.
  const inCart = rows.reduce((sum, { item }) => sum + (Number.isInteger(item.quantity) ? item.quantity : 0), 0);
  let left = newer ? captured.available : Math.max(captured.available, inCart);
  for (const { key, item } of rows) {
    const cartQuantity = Number.isInteger(item.quantity) ? item.quantity : 0;
    const quantity = Math.min(cartQuantity, left);
    left -= quantity;
    const priceChanged = newer && Number.isFinite(item.price) && Math.abs(item.price - captured.price) > PRICE_EPSILON;
    updates.set(key, {
      cartQuantity, quantity, stockArticleId: String(captured.idArticle), wantsListId: String(captured.wantsListId || ""),
      ...(priceChanged ? { unitPrice: captured.price, cartUnitPrice: item.price } : {})
    });
  }
  const first = updates.get(rows[0].key);
  first.quantity += left;
  return left > 0;
}

// The optimizer buys one listing; the plan says what to do: keep the copies that are in the cart,
// add the ones above that.
export function splitCartAdditions(selectedOffers) {
  return selectedOffers.flatMap((offer) => {
    const extra = Number(offer.requiredQuantity) - offer.cartQuantity;
    if (!Number.isInteger(offer.cartQuantity) || !(extra > 0)) return [offer];
    const id = offer.articleId || offer.stockArticleId;
    const added = {
      ...offer, articleId: id, itemIndex: `cand:${id}`, itemId: `cand-${id}`, source: "candidate",
      quantity: offer.quantity - offer.cartQuantity, requiredQuantity: extra
    };
    delete added.cartQuantity;
    delete added.cartUnitPrice;
    return offer.cartQuantity > 0 ? [{ ...offer, quantity: offer.cartQuantity, requiredQuantity: offer.cartQuantity }, added] : [added];
  });
}

// Copies in the cart are as good as equal ones of another listing of the same seller, at the same
// price today: keep those, and add only the difference. Before the slots of one listing are merged,
// because a demand only keeps cart copies that its own rules allow (eligibleOffers, by demandId).
// Copies per demand, prices and sellers stay the same.
export function topUpCartCopies(selectedOffers, eligibleOffers) {
  const used = new Map();
  const use = (offer, copies) => used.set(listingKey(offer), (used.get(listingKey(offer)) || 0) + copies);
  const inCart = (offer) => (offer.source === "candidate" ? 0 : Math.min(Number(offer.quantity), offer.cartQuantity ?? Number(offer.quantity)));
  selectedOffers.forEach((offer) => use(offer, Number(offer.requiredQuantity)));
  return selectedOffers.flatMap((offer) => {
    const moved = [];
    let left = Number(offer.requiredQuantity);
    for (const own of eligibleOffers.get(offer.demandId) || []) {
      if (own.sellerIndex !== offer.sellerIndex || listingKey(own) === listingKey(offer) || own.unitPrice !== offer.unitPrice
        || own.source === "candidate" || !sameDetails({ ...own, price: own.unitPrice }, { ...offer, price: offer.unitPrice })) continue;
      const copies = Math.min(left, (used.get(listingKey(offer)) || 0) - inCart(offer), inCart(own) - (used.get(listingKey(own)) || 0));
      if (!(copies > 0)) continue;
      use(offer, -copies);
      use(own, copies);
      left -= copies;
      moved.push({ ...own, requiredQuantity: copies, demandId: offer.demandId, demandKey: offer.demandKey });
    }
    return moved.length ? [...moved, ...(left > 0 ? [{ ...offer, requiredQuantity: left }] : [])] : [offer];
  });
}

const listingKey = (offer) => `${offer.sellerIndex}:${offer.itemIndex}`;

// The demands of one card name whose printing rule the captured offer meets. A rule with a foil
// state (Wizard demand) is exact: anything unknown on either side stays out.
function demandsForPrinting(groups, captured) {
  const productId = String(captured.productId || "");
  const versions = groups.filter((group) => group.printingRule && !("foil" in group.printingRule));
  return groups.filter((group) => {
    const rule = group.printingRule;
    if (!rule) return true;
    if ("foil" in rule) {
      return Boolean(productId) && rule.productIds.includes(productId) && typeof rule.foil === "boolean" && rule.foil === captured.foil;
    }
    // A cart version. The product ID decides; without one on either side the version in the offer's name
    // does. An offer that has neither cannot be told apart and stays with the last version.
    if (productId && rule.productIds.length) return rule.productIds.includes(productId);
    return versionOf(captured.cardName) ? versionOf(captured.cardName) === rule.version : group === versions.at(-1);
  });
}

// Per (card, seller): apply the user's variant preferences, then keep for each of the cheapest
// `maxVersions` versions the cheapest listings that together hold the wanted copies, and the
// cheapest listing that holds them alone (demand-fill.mjs buys from one listing where it can).
// The same two for all versions together, whatever their rank: the copies may be spread over more versions.
// Listings of a parcel with known shipping (inParcel) stay: what they save may be the shipping.
function prefilter(offers, { inParcel, prefs, variantKey, maxVersions, wanted, together, refused, everyOffer }) {
  const hasRequire = Object.values(prefs).some((pref) => pref === "require");
  const versions = new Map();
  offers.forEach((offer) => {
    const key = variantKey(offer);
    const pref = prefs[key] || "any";
    if (pref === "exclude" || (hasRequire && pref !== "require")) {
      refused.add(listingKey(offer));
      return;
    }
    if (!versions.has(key)) versions.set(key, []);
    versions.get(key).push(offer);
  });
  const byPrice = (a, b) => a.unitPrice - b.unitPrice;
  if (everyOffer) return [...versions.values()].flat().sort(byPrice);
  const known = (offer) => inParcel.has(offer.articleId);
  const covering = (listings) => {
    const alone = listings.find((offer) => offer.quantity >= wanted);
    let copies = 0;
    return listings.filter((offer) => {
      const needed = copies === 0 || copies < together;
      if (needed) copies += offer.quantity;
      return needed || offer === alone;
    });
  };
  const all = [...versions.values()].flat().sort(byPrice);
  const cheapest = [...versions.values()].map((listings) => listings.sort(byPrice)).sort((a, b) => byPrice(a[0], b[0])).slice(0, maxVersions);
  const kept = new Set([...cheapest.flatMap(covering), ...covering(all), ...all.filter(known)]);
  return all.filter((offer) => kept.has(offer));
}

function candidateOffer(captured, group, seller, sellerIndex, capture) {
  return {
    sellerName: seller.sellerName,
    sellerId: "",
    sellerProfileUrl: "",
    shipmentId: "",
    sellerIndex,
    // Not a cart row: a string id keeps cost-cache keys unique and keeps cart-row
    // lookups (itemIndex into seller.items) from ever matching a candidate.
    itemIndex: `cand:${captured.idArticle}`,
    itemId: `cand-${captured.idArticle}`,
    articleId: String(captured.idArticle || ""),
    productId: String(captured.productId || ""),
    productUrl: captured.productPath || "",
    cardName: captured.cardName || group.cardName,
    comparableCardName: group.displayCardName || group.cardName,
    setName: captured.expansion || "",
    expansion: captured.expansion || "",
    expansionId: "",
    collectorNumber: "",
    rarity: captured.rarity || "",
    rarityCode: "",
    condition: captured.condition || "",
    conditionCode: captured.conditionCode || "",
    language: captured.language || "",
    languageCode: "",
    foil: Boolean(captured.foil),
    signed: typeof captured.signed === "boolean" ? captured.signed : null,
    altered: typeof captured.altered === "boolean" ? captured.altered : null,
    extras: Array.isArray(captured.extras) ? captured.extras : null, // null: not read
    comment: "",
    note: captured.comment || "", // the seller's words, only to show: "not signed" is no sign
    quantity: captured.available,
    unitPrice: captured.price,
    sellerCountry: seller.sellerCountry,
    shippingMethod: seller.shippingMethod || "",
    tracked: seller.trackingStatus || "unknown",
    source: "candidate",
    wantsListId: String(captured.wantsListId || capture.wantsListId || ""),
    capturedAt: captured.capturedAt || capture.capturedAt || "",
    stale: Boolean(capture.stale)
  };
}

function newCandidateSeller(capture) {
  const country = String(capture.sellerCountry || "").trim();
  return {
    id: `candidate-${normalizeSellerName(capture.sellerName)}`,
    sellerId: "",
    sellerName: capture.sellerName,
    sellerProfileUrl: "",
    shipmentId: "",
    sellerType: "",
    shippingMethod: "",
    trackingStatus: "unknown",
    articleValue: null,
    shippingValue: null,
    trusteeValue: null,
    total: null,
    // Missing country → "Unknown", which the optimizer already treats as unresolved.
    sellerCountry: country || "Unknown",
    countrySource: country ? "capture" : "unknown",
    countryInference: { country: country || "Unknown", ambiguous: false, source: "capture" },
    observedShipping: null,
    ...(capture.wizardShipments ? { wizardShipments: capture.wizardShipments } : {}),
    ...(shipsTrackedOnly(capture) ? { trackedOnly: true } : {}),
    // A manual fix from the unresolved-shipping form is stored on the capture entry.
    shippingCostOverride: Number.isFinite(capture.shippingCostOverride) ? capture.shippingCostOverride : null,
    items: [],
    rawText: "",
    source: "candidate",
    ...(capture.cardPage ? { sellerLifetimeSales: capture.cardPage.sales } : {}), // the trustee fee depends on it
    candidate: {
      ...(capture.cardPage ? { cardPage: capture.cardPage } : {}),
      wantsListId: String(capture.wantsListId || capture.offers?.[0]?.wantsListId || ""),
      capturedAt: capture.capturedAt || "",
      stale: Boolean(capture.stale)
    }
  };
}

// "https://www.cardmarket.com/en/Magic/Users/<seller>/Offers/Singles?idWantslist=<id>"
export function wantsPageUrl(sellerName, wantsListId) {
  const base = `https://www.cardmarket.com/en/Magic/Users/${encodeURIComponent(sellerName)}/Offers/Singles`;
  return wantsListId ? `${base}?idWantslist=${encodeURIComponent(wantsListId)}` : base;
}
