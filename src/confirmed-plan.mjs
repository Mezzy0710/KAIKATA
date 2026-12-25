// v2 adds rows with decision "add" (wants-page offers to add to the cart) and seller
// entries for candidate-only sellers. All v1 fields are unchanged.
const CONFIRMED_PLAN_SCHEMA_VERSION = 2;
// The cart snapshot (and therefore cartFingerprint) did not change in v2.
const CANONICAL_CART_SCHEMA_VERSION = 1;

// options.leftOver: cards an earlier plan put into the cart (`added` of plan-hold.mjs). Those this plan does not buy
// become rows to remove, or the cart page would only show cards nobody knows.
// options.anyPrinting: listings ("seller:item") the wants list takes in any printing (anyPrintingListings). The
// cart page counts another printing of such a row as bought, if it is equal in everything else.
export async function buildConfirmedPlan(parsed, optimizationResult, options = {}) {
  if (optimizationResult?.insufficientGroups?.length) {
    throw new Error("This plan is incomplete. Resolve every unfilled demand before confirming it to Cardmarket.");
  }
  const sellers = parsed?.sellers || [];
  const selectedOffers = optimizationResult?.selectedOffers || [];
  const usedSellerIndexes = new Set((optimizationResult?.usedSellers || []).map(({ sellerIndex }) => sellerIndex));
  const droppedSellerIndexes = new Set((optimizationResult?.droppedSellers || []).map(({ sellerIndex }) => sellerIndex));
  const countryWarningIndexes = new Set((optimizationResult?.countryWarnings || []).map(({ sellerIndex }) => sellerIndex));
  const sellerCostsByIndex = new Map((optimizationResult?.sellerCosts || []).map((cost) => [cost.sellerIndex, cost]));
  const selectedByRow = new Map(selectedOffers.map((offer) => [rowKey(offer.sellerIndex, offer.itemIndex), offer]));
  const newPriceByRow = new Map((optimizationResult?.priceChanges || []).map((change) => [rowKey(change.sellerIndex, change.itemIndex), change.unitPrice]));
  const canonicalCart = buildCanonicalCartSnapshot(parsed);
  const cartFingerprint = options.cartFingerprint || await createCartFingerprint(canonicalCart);
  const confirmedAt = options.confirmedAt || new Date().toISOString();
  const optimizationSessionId = options.optimizationSessionId || createOptimizationSessionId(cartFingerprint, confirmedAt);

  const plan = {
    schemaVersion: CONFIRMED_PLAN_SCHEMA_VERSION,
    optimizationSessionId,
    importTimestamp: parsed?.extractedAt || options.importTimestamp || "",
    confirmedAt,
    source: parsed?.source || options.source || "",
    sourceUrl: parsed?.sourceUrl || options.sourceUrl || "",
    cartFingerprint,
    totals: buildTotals(optimizationResult),
    ...(optimizationResult?.totalIncomplete === true ? { costsIncomplete: true } : {}),
    ...(optimizationResult?.shippingIncomplete === true ? { shippingIncomplete: true } : {}),
    ...(optimizationResult?.trusteeIncomplete === true ? { trusteeIncomplete: true } : {}),
    assumptions: {
      shipping: optimizationResult?.shippingIncomplete
        ? "One or more selected shipping charges are unknown; any Wizard-observed charge for changed contents is a reference only."
        : "Shipping is based on the selected CartForge shipping model and preserved seller/cart data.",
      trustee: optimizationResult?.unknownTrustee
        ? "Trustee fees are unknown for one or more Wizard sellers; they are excluded from known-cost subtotals."
        : "Trustee fees are based on parsed exact values when available, otherwise CartForge estimates."
    },
    sellers: sellers.map((seller, sellerIndex) => {
      const sellerCost = sellerCostsByIndex.get(sellerIndex);
      const needsReview = countryWarningIndexes.has(sellerIndex) || sellerCost?.source === "unresolved";
      const decision = needsReview
        ? "manual_review"
        : usedSellerIndexes.has(sellerIndex)
          ? "keep"
          : droppedSellerIndexes.has(sellerIndex)
            ? "drop"
            : "drop";

      return {
        sellerId: seller.sellerId || "",
        sellerIndex,
        sellerDisplayName: seller.sellerName || `Seller ${sellerIndex + 1}`,
        sellerProfileUrl: seller.sellerProfileUrl || "",
        shipmentId: seller.shipmentId || "",
        decision,
        reason: sellerDecisionReason(decision),
        selectedShippingMethod: sellerCost?.shippingMethod || seller.shippingMethod || "",
        shippingAssumption: {
          country: seller.sellerCountry || "Unknown",
          method: sellerCost?.shippingMethod || seller.shippingMethod || "",
          trackingStatus: sellerCost?.trackingStatus || seller.trackingStatus || "unknown",
          value: finiteNumberOrNull(sellerCost?.shippingValue),
          observedReferenceValue: finiteNumberOrNull(sellerCost?.shippingReferenceValue)
        },
        trusteeAssumption: {
          value: sellerCost?.trusteeUnknown ? null : finiteNumberOrNull(sellerCost?.trusteeFeeValue),
          source: sellerCost?.trusteeSource || "",
          label: sellerCost?.trusteeSourceLabel || ""
        },
        matchConfidence: sellerMatchConfidence(seller)
      };
    }).concat(candidateOnlySellers(sellers, optimizationResult)),
    rows: sellers.flatMap((seller, sellerIndex) => {
      return (seller.items || []).map((item, itemIndex) => {
        const selectedOffer = selectedByRow.get(rowKey(sellerIndex, itemIndex));
        const hasWarnings = Array.isArray(item.warnings) && item.warnings.length > 0;
        const decision = hasWarnings
          ? "manual_review"
          : selectedOffer
            ? "selected"
            : "rejected";

        return {
          rowId: item.id || "",
          sellerId: seller.sellerId || "",
          sellerIndex,
          // "Show" and the seller's page find a kept card by its seller's name, like an added one.
          sellerDisplayName: seller.sellerName || `Seller ${sellerIndex + 1}`,
          itemIndex,
          articleId: item.articleId || "",
          productId: item.productId || "",
          productUrl: item.productUrl || "",
          cardName: item.cardName || "",
          normalizedCardName: normalizePlanKey(item.cardName),
          setName: item.setName || "",
          expansionId: item.expansionId || "",
          collectorNumber: item.collectorNumber || "",
          rarity: item.rarity || "",
          rarityCode: item.rarityCode || "",
          language: item.language || "",
          languageCode: item.languageCode || "",
          condition: item.condition || "",
          conditionCode: item.conditionCode || "",
          // Only what was read; the cart page tells look-alike copies apart by it.
          ...Object.fromEntries(["foil", "signed", "altered"].filter((field) => typeof item[field] === "boolean").map((field) => [field, item[field]])),
          quantity: Number(item.quantity || 1),
          selectedQuantity: selectedOffer ? Number(selectedOffer.requiredQuantity || selectedOffer.quantity || item.quantity || 1) : 0,
          unitPrice: Number(item.price || 0),
          // The seller stock shows another price than the cart: the cart page may show either.
          ...(newPriceByRow.has(rowKey(sellerIndex, itemIndex)) ? { currentUnitPrice: newPriceByRow.get(rowKey(sellerIndex, itemIndex)) } : {}),
          decision,
          ...(selectedOffer && options.anyPrinting?.has(rowKey(sellerIndex, itemIndex)) ? { anyPrinting: true } : {}),
          reason: rowDecisionReason(decision),
          matchConfidence: rowMatchConfidence(item, seller),
          comment: item.comment || ""
        };
      });
    }).concat(addRows(sellers, optimizationResult, options.anyPrinting))
  };
  addLeftOver(plan, options.leftOver);
  return plan;
}

function addLeftOver(plan, leftOver = []) {
  const same = (left, right) => String(left).trim().toLowerCase() === String(right).trim().toLowerCase();
  for (const { sellerName, articleId, quantity, row } of leftOver) {
    if (!row || !articleId || plan.rows.some((one) => one.decision !== "rejected" && String(one.articleId) === articleId && same(one.sellerDisplayName, sellerName))) continue;
    let seller = plan.sellers.find((one) => same(one.sellerDisplayName, sellerName));
    if (!seller) {
      seller = { sellerId: "", sellerIndex: Math.max(-1, ...plan.sellers.map((one) => one.sellerIndex)) + 1, sellerDisplayName: sellerName, sellerProfileUrl: "", shipmentId: "", decision: "drop", reason: sellerDecisionReason("drop"),
        selectedShippingMethod: "", shippingAssumption: { country: "Unknown", method: "", trackingStatus: "unknown", value: null }, trusteeAssumption: { value: null, source: "", label: "" }, matchConfidence: "medium", source: "candidate", wantsListId: row.wantsListId || "" };
      plan.sellers.push(seller);
    }
    const { addQuantity, anyPrinting, ...known } = row;
    plan.rows.push({ ...known, rowId: `left-${articleId}`, sellerIndex: seller.sellerIndex, decision: "rejected", quantity, selectedQuantity: 0, leftOver: true, reason: rowDecisionReason("rejected") });
  }
}

// Sellers that are not in the cart but supply wants-page offers in the plan.
function candidateOnlySellers(cartSellers, optimizationResult) {
  const sellerCostsByIndex = new Map((optimizationResult?.sellerCosts || []).map((cost) => [cost.sellerIndex, cost]));
  return (optimizationResult?.usedSellers || [])
    .filter(({ sellerIndex }) => sellerIndex >= cartSellers.length)
    .map(({ seller, sellerIndex }) => {
      const sellerCost = sellerCostsByIndex.get(sellerIndex);
      const decision = sellerCost?.source === "unresolved" ? "manual_review" : "keep";
      return {
        sellerId: "",
        sellerIndex,
        sellerDisplayName: seller.sellerName || `Seller ${sellerIndex + 1}`,
        sellerProfileUrl: "",
        shipmentId: "",
        decision,
        reason: decision === "keep" ? "Not in your cart yet: add the listed articles from this seller." : sellerDecisionReason(decision),
        selectedShippingMethod: sellerCost?.shippingMethod || "",
        shippingAssumption: {
          country: seller.sellerCountry || "Unknown",
          method: sellerCost?.shippingMethod || "",
          trackingStatus: sellerCost?.trackingStatus || "unknown",
          value: finiteNumberOrNull(sellerCost?.shippingValue)
        },
        trusteeAssumption: {
          value: finiteNumberOrNull(sellerCost?.trusteeFeeValue),
          source: sellerCost?.trusteeSource || "",
          label: sellerCost?.trusteeSourceLabel || ""
        },
        matchConfidence: "medium",
        source: "candidate",
        wantsListId: seller.candidate?.wantsListId || ""
      };
    });
}

// Chosen wants-page offers, and copies above the cart's of an article it holds: what to add to the Cardmarket cart.
function addRows(cartSellers, optimizationResult, anyPrinting = null) {
  const usedSellers = new Map((optimizationResult?.usedSellers || []).map(({ seller, sellerIndex }) => [sellerIndex, seller]));
  return (optimizationResult?.selectedOffers || [])
    .filter((offer) => offer.source === "candidate")
    .map((offer) => {
      const seller = cartSellers[offer.sellerIndex] || usedSellers.get(offer.sellerIndex) || {};
      const addQuantity = Number(offer.requiredQuantity || 1);
      return {
        rowId: `add-${offer.articleId}`,
        sellerId: seller.sellerId || "",
        sellerIndex: offer.sellerIndex,
        sellerDisplayName: seller.sellerName || offer.sellerName || "",
        itemIndex: null,
        articleId: offer.articleId || "",
        productId: offer.productId || "",
        productUrl: offer.productUrl || "",
        cardName: offer.cardName || "",
        normalizedCardName: normalizePlanKey(offer.cardName),
        setName: offer.expansion || "",
        expansion: offer.expansion || "",
        expansionId: "",
        collectorNumber: "",
        rarity: offer.rarity || "",
        rarityCode: "",
        language: offer.language || "",
        languageCode: "",
        condition: offer.condition || "",
        conditionCode: offer.conditionCode || "",
        foil: Boolean(offer.foil),
        ...Object.fromEntries(["signed", "altered"].filter((field) => typeof offer[field] === "boolean").map((field) => [field, offer[field]])),
        quantity: 0,
        selectedQuantity: addQuantity,
        addQuantity,
        unitPrice: Number(offer.unitPrice || 0),
        decision: "add",
        ...(anyPrinting?.has(rowKey(offer.sellerIndex, offer.itemIndex)) ? { anyPrinting: true } : {}),
        reason: "Add from this seller's wants-list page.",
        matchConfidence: offer.articleId ? "high" : "low",
        comment: "",
        wantsListId: offer.wantsListId || ""
      };
    });
}

// The listings of a plan whose wants list rows all ask for any printing. Without a wants list nobody said so,
// and a version the user preferred or left out in the panel is a wish for a printing, too.
export function anyPrintingListings(result, demandGroups, preferences = {}) {
  const open = new Map();
  for (const { demandIndex, sellerIndex, itemIndex } of result?.allocations || []) {
    const group = demandGroups?.[demandIndex], key = rowKey(sellerIndex, itemIndex);
    const free = group?.selectedWant?.productPath === "any" && Object.values(preferences?.[group.cardName] || {}).every((choice) => !choice || choice === "any");
    open.set(key, free && open.get(key) !== false);
  }
  // Copies above the cart's are a row of their own (splitCartAdditions), named by the article.
  for (const offer of result?.selectedOffers || []) {
    const id = offer.articleId || offer.stockArticleId, own = rowKey(offer.sellerIndex, offer.itemIndex), added = rowKey(offer.sellerIndex, `cand:${id}`);
    if (id && open.has(own) && !open.has(added)) open.set(added, open.get(own));
  }
  return new Set([...open].filter(([, free]) => free).map(([key]) => key));
}

export function buildCanonicalCartSnapshot(parsed) {
  const sellers = (parsed?.sellers || []).map((seller, sellerIndex) => ({
    sellerId: seller.sellerId || "",
    sellerIndex,
    sellerDisplayName: seller.sellerName || "",
    sellerProfileUrl: seller.sellerProfileUrl || "",
    shipmentId: seller.shipmentId || "",
    shippingMethod: seller.shippingMethod || "",
    trackingStatus: seller.trackingStatus || "",
    sellerCountry: seller.sellerCountry || "",
    rows: (seller.items || []).map((item, itemIndex) => ({
      rowId: item.id || "",
      itemIndex,
      articleId: item.articleId || "",
      productId: item.productId || "",
      productUrl: item.productUrl || "",
      cardName: item.cardName || "",
      normalizedCardName: normalizePlanKey(item.cardName),
      setName: item.setName || "",
      expansionId: item.expansionId || "",
      collectorNumber: item.collectorNumber || "",
      language: item.language || "",
      languageCode: item.languageCode || "",
      condition: item.condition || "",
      conditionCode: item.conditionCode || "",
      quantity: Number(item.quantity || 1),
      unitPrice: Number(item.price || 0),
      comment: item.comment || ""
    }))
  }));

  return { schemaVersion: CANONICAL_CART_SCHEMA_VERSION, sellers };
}

export async function createCartFingerprint(canonicalCart) {
  const canonicalJson = stableStringify(canonicalCart);
  return `sha256:${await hashString(canonicalJson)}`;
}

export function stableStringify(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  }
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
}

export function normalizePlanKey(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildTotals(result) {
  return {
    // The cart at today's prices, so that original − selected is the saving.
    originalTotal: finiteNumberOrNull(result?.comparisonTotal ?? result?.currentTotal),
    selectedTotal: finiteNumberOrNull(result?.selectedTotal),
    cardTotal: finiteNumberOrNull(result?.cardTotal),
    shippingTotal: finiteNumberOrNull(result?.shippingTotal),
    trusteeTotal: result?.unknownTrustee ? null : finiteNumberOrNull(result?.trusteeTotal),
    fixedTotal: finiteNumberOrNull(result?.fixedTotal),
    savings: finiteNumberOrNull(result?.savings),
    // Cards added from the wants list: original − savings + this is the selected total.
    ...(Number.isFinite(result?.addedCost) ? { addedCost: result.addedCost } : {})
  };
}

function sellerDecisionReason(decision) {
  if (decision === "keep") return "Selected for lowest combined cart cost.";
  if (decision === "manual_review") return "Review seller country, shipping, or fee assumptions before following this guidance.";
  return "No optimized rows selected for this seller.";
}

function rowDecisionReason(decision) {
  if (decision === "selected") return "Buy here.";
  if (decision === "manual_review") return "Review this row before following the overlay.";
  if (decision === "add") return "Add from this seller's wants-list page.";
  return "Not selected in the optimized plan.";
}

function sellerMatchConfidence(seller) {
  if (seller?.sellerId && seller?.sellerProfileUrl) return "high";
  if (seller?.sellerId || seller?.sellerName) return "medium";
  return "low";
}

function rowMatchConfidence(item, seller) {
  if (item?.articleId && item?.productId && seller?.sellerId) return "high";
  if (item?.articleId || (item?.productId && seller?.sellerName)) return "medium";
  return "low";
}

function rowKey(sellerIndex, itemIndex) {
  return `${sellerIndex}:${itemIndex}`;
}

function finiteNumberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function createOptimizationSessionId(cartFingerprint, confirmedAt) {
  return `cf_${hashStringFallback(`${cartFingerprint}|${confirmedAt}`).slice(0, 16)}`;
}

async function hashString(value) {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi?.subtle && typeof TextEncoder !== "undefined") {
    const bytes = new TextEncoder().encode(value);
    const digest = await cryptoApi.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return hashStringFallback(value);
}

function hashStringFallback(value) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
