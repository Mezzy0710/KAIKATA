// E9/A5 delivered and combined watchlist calculations. This module is pure: callers
// provide fresh captured offers, the A1 rules, seller metadata and shipping records.
import { validateWatchEntry } from "./watchlist.mjs";
import { inspectWatchOffer, matchWatchOffers } from "./watchlist-offers.mjs";
import { buildSellerShippingRecords } from "./shipping-calibration.mjs?v=20261225n1";
import { estimateSellerCost } from "./seller-cost.mjs?v=20261225n1";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Evaluate standalone offers and one combined basket per captured seller.
 *
 * Capture records have the shape `{ seller, capture }`; `capture` is the A4 capture
 * (`{ offers, capturedAt, pagesFetched, totalPages, hits, stoppedReason, isChallenge }`).
 * Existing seller records are optional `{ seller, offers }` values, where `offers`
 * use seller-cost's internal offer shape. When omitted, seller.items are converted.
 * `shippingRecords` is the ordinary shipping_data.json array or an already-calibrated
 * Map keyed by the input capture order.
 */
export function calculateWatchlistOpportunities({
  entries = [], captures = [], existingSellers = [], shippingRecords = [], now = Date.now()
} = {}) {
  if (!Array.isArray(entries) || !Array.isArray(captures) || !Array.isArray(existingSellers)) {
    throw new TypeError("entries, captures and existingSellers must be arrays");
  }
  const checkedAt = Number.isFinite(now) ? new Date(now).toISOString() : null;
  const parsedEntries = entries.map((entry) => {
    try { return { entry: validateWatchEntry(entry), issue: null }; }
    catch (error) {
      const code = String(error?.field || "").startsWith("filters.") ? "unsupported-filter" : "invalid-watch-rule";
      return { entry: null, issue: { code, detail: error.message, field: error.field || null, id: entry?.id ?? null } };
    }
  });
  const contexts = buildSellerContexts(captures, existingSellers, now);
  const costsBySeller = shippingCostRecords(contexts, shippingRecords);
  const entriesResult = parsedEntries.map(({ entry, issue }) => {
    if (issue) return { ruleId: issue.id, status: "review", target: null, sellers: [], reasons: [issue] };
    if (entry.paused) return {
      ruleId: entry.id, status: "paused", target: targetDescription(entry), sellers: [],
      reasons: [{ code: "rule-paused" }]
    };
    if (!contexts.length) return {
      ruleId: entry.id, status: "review", target: targetDescription(entry), sellers: [],
      reasons: [{ code: "missing-capture" }]
    };

    const sellers = contexts.map((context) => evaluateStandalone(entry, context, costsBySeller.get(context.index), now));
    const confirmed = sellers.some((seller) => seller.confirmed);
    const review = sellers.some((seller) => seller.status === "review");
    return {
      ruleId: entry.id,
      status: confirmed ? "opportunity" : review ? "review" : "no-match",
      target: targetDescription(entry),
      sellers,
      reasons: confirmed ? [] : uniqueReasons(sellers.flatMap((seller) => seller.reasons || []))
    };
  });

  const validActive = parsedEntries.filter(({ entry }) => entry && !entry.paused).map(({ entry }) => entry);
  const combined = contexts.map((context) => evaluateCombinedSeller(
    validActive, context, costsBySeller.get(context.index), now
  )).filter(Boolean);

  return { checkedAt, entries: entriesResult, sellers: combined };
}

/**
 * Compare two fully priced basket snapshots. A savings number is returned only when
 * both snapshots are dated and contain the same validated quantities and constraints.
 * Snapshot shape: `{ capturedAt, totalCents, demands: [validated A1 entries] }`.
 */
export function compareWatchlistBasketCosts(before, after, now = Date.now()) {
  const reasons = [];
  const beforeTime = parseDate(before?.capturedAt);
  const afterTime = parseDate(after?.capturedAt);
  if (beforeTime === null || afterTime === null) reasons.push("dated-baskets-required");
  else if (beforeTime > now || afterTime > now) reasons.push("future-basket-date");
  else if (afterTime < beforeTime) reasons.push("basket-dates-reversed");

  const beforeTotalCents = validCents(before?.totalCents, { allowZero: true });
  const afterTotalCents = validCents(after?.totalCents, { allowZero: true });
  if (beforeTotalCents === null || afterTotalCents === null) reasons.push("complete-costs-required");

  const beforeSignature = demandSignature(before?.demands);
  const afterSignature = demandSignature(after?.demands);
  if (!beforeSignature || !afterSignature) reasons.push("validated-demands-required");
  else if (beforeSignature !== afterSignature) reasons.push("incompatible-quantities-or-constraints");

  if (reasons.length) return { status: "review", savingsCents: null, reasons: [...new Set(reasons)] };
  return {
    status: "comparable",
    savingsCents: beforeTotalCents - afterTotalCents,
    beforeTotalCents,
    afterTotalCents,
    beforeCapturedAt: before.capturedAt,
    afterCapturedAt: after.capturedAt,
    demandCount: before.demands.length,
    reasons: []
  };
}

function buildSellerContexts(captures, existingSellers, now) {
  const existingByName = new Map();
  existingSellers.forEach((record) => {
    const seller = record?.seller ?? record ?? {};
    const key = sellerKey(seller.sellerName ?? record?.sellerName);
    if (!key) return;
    const records = existingByName.get(key) || [];
    records.push(record);
    existingByName.set(key, records);
  });

  const preliminary = captures.map((record, index) => {
    const capture = record?.capture && typeof record.capture === "object" ? record.capture : record;
    const rawSeller = record?.seller && typeof record.seller === "object" ? record.seller : {};
    const offers = Array.isArray(capture?.offers) ? capture.offers : [];
    const names = [...new Set(offers.map((offer) => sellerKey(offer?.sellerName)).filter(Boolean))];
    const name = rawSeller.sellerName ?? capture?.sellerName ?? (names.length === 1 ? offers.find((offer) => sellerKey(offer?.sellerName))?.sellerName : null);
    const key = sellerKey(name);
    const existing = key ? existingByName.get(key) || [] : [];
    const existingRecord = existing.length === 1 ? existing[0] : null;
    const existingSeller = existingRecord?.seller ?? existingRecord ?? {};
    const seller = {
      ...existingSeller,
      ...rawSeller,
      sellerName: name || existingSeller.sellerName || null,
      sellerCountry: countryName(rawSeller.sellerCountry ?? rawSeller.country ?? existingSeller.sellerCountry ?? existingSeller.country ?? uniqueOfferCountry(offers)),
      items: Array.isArray(rawSeller.items) ? rawSeller.items : Array.isArray(existingSeller.items) ? existingSeller.items : []
    };
    const normalizedOffers = deduplicateOffers(offers);
    const baselineInput = existingRecord?.offers ?? seller.items;
    const hasBaseline = Boolean(existingRecord) || (Array.isArray(baselineInput) && baselineInput.length > 0);
    const baseline = hasBaseline
      ? normalizeExistingOffers(baselineInput, index)
      : { offers: [], issues: [] };
    const captureProblems = [
      ...captureIssues(capture, now),
      ...normalizedOffers.issues,
      ...(names.length > 1 || (key && offers.some((offer) => sellerKey(offer?.sellerName) && sellerKey(offer.sellerName) !== key))
        ? [{ code: "seller-mismatch" }] : []),
      ...(!key ? [{ code: "seller-unknown" }] : [])
    ];
    const baselineProblems = [
      ...(key && existing.length > 1 ? [{ code: "duplicate-existing-seller" }] : []),
      ...baseline.issues
    ];
    return {
      index, key, seller, capture: { ...(capture || {}), offers: normalizedOffers.offers },
      baselineOffers: baseline.offers,
      captureIssues: uniqueReasons(captureProblems),
      baselineIssues: uniqueReasons(baselineProblems),
      issues: uniqueReasons([...captureProblems, ...baselineProblems]),
      existingRecord: existingRecord || null
    };
  });
  const captureCounts = new Map();
  preliminary.forEach((context) => {
    if (context.key) captureCounts.set(context.key, (captureCounts.get(context.key) || 0) + 1);
  });
  preliminary.forEach((context) => {
    if (!context.key || captureCounts.get(context.key) < 2) return;
    const duplicate = { code: "duplicate-seller-capture" };
    context.captureIssues = uniqueReasons([...context.captureIssues, duplicate]);
    context.issues = uniqueReasons([...context.issues, duplicate]);
  });
  return preliminary;
}

function shippingCostRecords(contexts, shippingRecords) {
  if (shippingRecords instanceof Map) {
    return new Map(contexts.map((context) => [context.index, shippingRecords.get(context.index) || []]));
  }
  const sellers = contexts.map((context) => context.seller);
  const cartCardCountBySeller = new Map(contexts.map((context) => [
    context.index,
    context.baselineOffers.reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1), 0)
  ]));
  return buildSellerShippingRecords({
    shippingRecords: Array.isArray(shippingRecords) ? shippingRecords : [],
    sellers,
    cartCardCountBySeller
  }).recordsBySellerIndex;
}

function evaluateStandalone(entry, context, sellerShippingRecords, now) {
  const rows = eligibleRows(entry, context, now);
  const reasons = [...context.captureIssues, ...rows.issues];
  if (context.captureIssues.length) {
    return { seller: context.seller.sellerName, status: "review", confirmed: false, candidates: rows.candidates.length, selected: null, reasons: uniqueReasons(reasons) };
  }
  if (!rows.candidates.length) {
    return {
      seller: context.seller.sellerName, status: reasons.length ? "review" : "no-match", confirmed: false,
      candidates: 0, selected: null,
      reasons: uniqueReasons(reasons.length ? reasons : [{ code: "no-eligible-listing" }])
    };
  }

  const evaluated = rows.candidates.map((candidate) => {
    const offer = costOffer(candidate.raw, candidate.row, entry.quantity, context.index);
    const cost = estimateBasketCost(context.seller, context.index, [offer], sellerShippingRecords);
    const withinTarget = entry.targetBasis === "unit"
      ? candidate.row.unitCents <= entry.targetCents
      : cost.totalCents !== null && cost.totalCents <= entry.targetCents;
    return {
      candidate,
      cost,
      withinTarget,
      evidence: offerEvidence(candidate, entry.quantity, cost, entry, context)
    };
  }).sort((a, b) => (
    Number(a.cost.totalCents ?? Number.MAX_SAFE_INTEGER) - Number(b.cost.totalCents ?? Number.MAX_SAFE_INTEGER)
    || a.candidate.row.unitCents - b.candidate.row.unitCents
    || a.candidate.row.articleId.localeCompare(b.candidate.row.articleId)
  ));
  const passing = evaluated.find((item) => item.cost.totalCents !== null && item.withinTarget);
  const uncertain = evaluated.some((item) => item.cost.totalCents === null);
  const overTarget = evaluated.some((item) => item.cost.totalCents !== null && !item.withinTarget);
  const selected = passing || evaluated[0];
  const selectedReasons = selected.cost.reasons.map((code) => ({ code }));
  if (!passing && overTarget && entry.targetBasis === "delivered") selectedReasons.push({ code: "delivered-total-over-cap" });
  if (!passing && uncertain) selectedReasons.push({ code: "cost-uncertain" });
  const confirmed = Boolean(passing) && !context.captureIssues.length;
  return {
    seller: context.seller.sellerName,
    status: confirmed ? "opportunity" : uncertain || rows.issues.length ? "review" : overTarget ? "over-target" : "no-match",
    confirmed,
    candidates: evaluated.length,
    selected: selected.evidence,
    reasons: confirmed ? [] : uniqueReasons([...reasons, ...selectedReasons])
  };
}

function eligibleRows(entry, context, now) {
  if (!Array.isArray(context.capture.offers)) return { candidates: [], issues: [{ code: "missing-capture" }] };
  const candidates = [];
  const issues = [];
  if (entry.targetBasis === "unit") {
    const matched = matchWatchOffers(entry, context.capture, now);
    for (let index = 0; index < matched.rows.length; index += 1) {
      const row = matched.rows[index];
      const raw = context.capture.offers[index];
      if (row.status === "match") candidates.push({ row, raw });
      else if (row.status === "review") issues.push(...row.uncertain.map((code) => ({ code })));
      else if (row.rejected.includes("quantity")) issues.push({ code: "insufficient-stock" });
    }
    issues.push(...matched.gaps.map((code) => ({ code })));
  } else {
    for (const raw of context.capture.offers) {
      const row = inspectWatchOffer(entry, raw, context.capture.capturedAt, now);
      if (row.status === "match" && row.available >= entry.quantity) candidates.push({ row, raw });
      else if (row.status === "review") issues.push(...row.uncertain.map((code) => ({ code })));
      else if (row.status === "match" && row.available < entry.quantity) issues.push({ code: "insufficient-stock" });
    }
  }
  return { candidates, issues: candidates.length ? [] : uniqueReasons(issues) };
}

function evaluateCombinedSeller(entries, context, sellerShippingRecords, now) {
  if (!entries.length || !context.capture.offers.length) return null;
  const ruleCandidates = entries.map((entry) => ({ entry, ...eligibleRows(entry, context, now) }))
    .filter((item) => item.candidates.length > 0);
  if (!ruleCandidates.length) return null;

  const consumed = new Map();
  for (const offer of context.baselineOffers) {
    const articleId = offerArticleId(offer);
    if (articleId === null || articleId === undefined || articleId === "") continue;
    const key = String(articleId);
    const quantity = Number(offer.requiredQuantity || offer.quantity || 1);
    consumed.set(key, (consumed.get(key) || 0) + quantity);
  }
  const capacity = new Map();
  for (const item of ruleCandidates) {
    for (const candidate of item.candidates) {
      const id = String(candidate.row.articleId);
      capacity.set(id, Math.max(capacity.get(id) ?? 0, candidate.row.available));
    }
  }
  const remaining = new Map([...capacity].map(([id, count]) => [id, Math.max(0, count - (consumed.get(id) || 0))]));
  const ordered = [...ruleCandidates].sort((a, b) => a.candidates.length - b.candidates.length || a.entry.id.localeCompare(b.entry.id));
  const allocation = allocateSharedStock(ordered, remaining);
  const assignments = new Map(allocation.assignments.map((item) => [item.entry.id, item]));

  const allocated = [...assignments.values()];
  if (!allocated.length) return null;
  const addOffers = allocated.map(({ entry, candidate }) => costOffer(candidate.raw, candidate.row, entry.quantity, context.index));
  const afterOffers = [...context.baselineOffers, ...addOffers];
  const before = estimateBasketCost(context.seller, context.index, context.baselineOffers, sellerShippingRecords);
  const after = estimateBasketCost(context.seller, context.index, afterOffers, sellerShippingRecords);
  const incrementalCostCents = before.totalCents !== null && after.totalCents !== null
    ? after.totalCents - before.totalCents : null;
  const selectedIds = new Set(allocated.map(({ entry }) => entry.id));
  const missing = ruleCandidates.filter((item) => !selectedIds.has(item.entry.id));
  const issues = [...context.issues, ...missing.map(() => ({ code: "shared-stock-exhausted" })),
    ...(allocation.searchLimitReached ? [{ code: "allocation-search-limit" }] : []),
    ...ruleCandidates.flatMap((item) => item.issues), ...before.reasons.map((code) => ({ code })), ...after.reasons.map((code) => ({ code }))];
  const targetAssessments = allocated.map(({ entry, candidate }) => {
    if (entry.targetBasis === "unit") return { ruleId: entry.id, basis: "unit", measuredCents: candidate.row.unitCents, withinTarget: candidate.row.unitCents <= entry.targetCents };
    if (allocated.length > 1) return { ruleId: entry.id, basis: "delivered", measuredCents: null, withinTarget: null, reason: "shared-delivery-cost-not-attributed" };
    const measuredCents = incrementalCostCents;
    return { ruleId: entry.id, basis: "delivered", measuredCents, withinTarget: measuredCents !== null && measuredCents <= entry.targetCents };
  });
  const uncertainTarget = targetAssessments.some((assessment) => assessment.withinTarget === null);
  const overTarget = targetAssessments.some((assessment) => assessment.withinTarget === false);
  const costKnown = before.totalCents !== null && after.totalCents !== null;
  const complete = missing.length === 0 && !allocation.searchLimitReached && !context.issues.length && costKnown && !uncertainTarget;
  return {
    seller: context.seller.sellerName,
    status: complete && !overTarget ? "opportunity" : overTarget ? "over-target" : "review",
    confirmed: complete && !overTarget,
    ruleIds: allocated.map(({ entry }) => entry.id).sort(),
    requestedRuleIds: ruleCandidates.map((item) => item.entry.id).sort(),
    allocations: allocated.map(({ entry, candidate }) => ({
      ruleId: entry.id,
      articleId: candidate.row.articleId,
      productId: candidate.raw.productId ?? candidate.raw.idProduct ?? null,
      quantity: entry.quantity,
      available: candidate.row.available,
      unitCents: candidate.row.unitCents,
      articleCents: candidate.row.unitCents * entry.quantity,
      target: targetDescription(entry)
    })),
    before,
    after,
    incrementalCostCents,
    incrementalMeaning: context.baselineOffers.length ? "additional-cost-at-existing-seller" : "standalone-delivered-cost",
    targetAssessments,
    costComparisons: 1,
    reasons: complete && !overTarget ? [] : uniqueReasons([
      ...issues,
      ...(uncertainTarget ? [{ code: "shared-delivery-cost-not-attributed" }] : []),
      ...(overTarget ? [{ code: "delivered-total-over-cap" }] : []),
      ...(!costKnown ? [{ code: "cost-uncertain" }] : [])
    ])
  };
}

function allocateSharedStock(ruleCandidates, initialRemaining) {
  const MAX_NODES = 10_000;
  let visited = 0;
  let searchLimitReached = false;
  let best = [];
  let foundAll = false;
  function visit(index, assignments, remaining) {
    if (foundAll) return;
    visited += 1;
    if (visited > MAX_NODES) { searchLimitReached = true; return; }
    if (assignments.length + ruleCandidates.length - index < best.length) return;
    if (index >= ruleCandidates.length) {
      if (assignments.length > best.length) best = assignments;
      if (best.length === ruleCandidates.length) foundAll = true;
      return;
    }
    const item = ruleCandidates[index];
    const choices = [...item.candidates].sort((a, b) => a.row.unitCents - b.row.unitCents || a.row.articleId.localeCompare(b.row.articleId));
    for (const candidate of choices) {
      const available = remaining.get(candidate.row.articleId) || 0;
      if (available < item.entry.quantity) continue;
      const next = new Map(remaining);
      next.set(candidate.row.articleId, available - item.entry.quantity);
      visit(index + 1, [...assignments, { entry: item.entry, candidate }], next);
      if (foundAll || searchLimitReached) return;
    }
    visit(index + 1, assignments, remaining);
  }
  visit(0, [], initialRemaining);
  return { assignments: best, searchLimitReached };
}

function estimateBasketCost(seller, sellerIndex, offers, sellerShippingRecords) {
  const articleCents = offers.reduce((sum, offer) => {
    const quantity = Number(offer.requiredQuantity || offer.quantity || 1);
    const unitCents = moneyToCents(offer.unitPrice, { allowZero: true });
    return unitCents === null || !Number.isSafeInteger(quantity) || quantity < 1 ? NaN : sum + unitCents * quantity;
  }, 0);
  if (!Number.isSafeInteger(articleCents)) return { known: false, articleCents: null, shippingCents: null, trusteeCents: null, totalCents: null, reasons: ["article-cost-unknown"] };
  if (!offers.length) return { known: true, articleCents: 0, shippingCents: 0, trusteeCents: 0, totalCents: 0, shippingMethod: null, trusteeSource: "none", reasons: [] };
  const cost = estimateSellerCost(seller, sellerIndex, offers, sellerShippingRecords);
  const shippingCents = validMoneyField(cost.shippingValue);
  const trusteeCents = validMoneyField(cost.trusteeFeeValue);
  const reasons = [];
  if (cost.shippingUnknown || shippingCents === null || !Number.isFinite(cost.totalCost)) reasons.push("shipping-unknown");
  if (cost.trusteeUnknown) reasons.push("trustee-unknown");
  const sales = seller.sellerLifetimeSales ?? seller.completedSales;
  if (cost.trusteeSource !== "parsed_exact" && articleCents < 2500
      && (sales === null || sales === undefined || sales === "" || !Number.isFinite(Number(sales)))) {
    reasons.push("trustee-low-sales-unknown");
  }
  if (trusteeCents === null) reasons.push("trustee-cost-invalid");
  const totalCents = reasons.length ? null : articleCents + shippingCents + trusteeCents;
  return {
    known: totalCents !== null,
    articleCents,
    shippingCents,
    trusteeCents,
    totalCents,
    shippingMethod: cost.shippingMethod,
    trackingStatus: cost.trackingStatus,
    trusteeRateBps: Number.isFinite(cost.trusteeRate) ? Math.round(cost.trusteeRate * 10000) : null,
    trusteeSource: cost.trusteeSource,
    reasons: [...new Set(reasons)]
  };
}

function costOffer(raw, row, quantity, sellerIndex) {
  return {
    sellerIndex,
    itemIndex: `watch:${row.articleId}`,
    articleId: row.articleId,
    productId: raw.productId ?? raw.idProduct ?? null,
    cardName: raw.cardName ?? null,
    setName: raw.expansion ?? null,
    collectorNumber: raw.collectorNumber ?? null,
    condition: raw.conditionCode ?? raw.condition ?? null,
    language: raw.language ?? null,
    foil: raw.foil,
    signed: raw.signed,
    altered: raw.altered,
    quantity: row.available,
    requiredQuantity: quantity,
    unitPrice: row.unitCents / 100
  };
}

function offerEvidence(candidate, quantity, cost, entry, context) {
  return {
    seller: context.seller.sellerName,
    articleId: candidate.row.articleId,
    productId: candidate.raw.productId ?? candidate.raw.idProduct ?? null,
    metacardId: candidate.raw.metacardId ?? candidate.raw.idMetacard ?? null,
    quantity,
    available: candidate.row.available,
    unitCents: candidate.row.unitCents,
    articleCents: candidate.row.unitCents * quantity,
    targetBasis: entry.targetBasis,
    targetCents: entry.targetCents,
    capturedAt: candidate.row.capturedAt,
    offerUrl: candidate.row.offerUrl,
    productPath: candidate.row.productPath,
    costs: cost
  };
}

function normalizeExistingOffers(input, sellerIndex) {
  if (!Array.isArray(input)) return { offers: [], issues: input == null ? [] : [{ code: "existing-offers-invalid" }] };
  const offers = [];
  const issues = [];
  input.forEach((item, index) => {
    const quantity = Number(item?.requiredQuantity ?? item?.quantity ?? 1);
    const rawPrice = item?.unitPrice ?? item?.price;
    const unitCents = validCents(rawPrice, { allowZero: true, euros: true });
    if (!Number.isSafeInteger(quantity) || quantity < 1 || unitCents === null) {
      issues.push({ code: "existing-basket-incomplete" });
      return;
    }
    const articleId = item?.articleId ?? item?.idArticle ?? null;
    if (articleId === null || articleId === "") issues.push({ code: "existing-basket-identity-unknown" });
    offers.push({
      ...item,
      sellerIndex,
      itemIndex: item.itemIndex ?? index,
      articleId,
      productId: item.productId ?? item.idProduct ?? null,
      quantity,
      requiredQuantity: quantity,
      unitPrice: unitCents / 100
    });
  });
  return { offers, issues: uniqueReasons(issues) };
}

function captureIssues(capture, now) {
  const issues = [];
  if (!Array.isArray(capture?.offers)) issues.push({ code: "missing-capture" });
  if (capture?.isChallenge) issues.push({ code: "capture-challenge" });
  const offers = Array.isArray(capture?.offers) ? capture.offers : [];
  if (capture?.stoppedReason
      || (Number(capture?.totalPages ?? capture?.meta?.pages) > Number(capture?.pagesFetched ?? 1))
      || (Number(capture?.hits ?? capture?.meta?.hits) > offers.length)) issues.push({ code: "partial-capture" });
  if (!offers.length && capture?.capturedAt == null) issues.push({ code: "capture-date-missing" });
  if (capture?.capturedAt != null) {
    const time = parseDate(capture.capturedAt);
    if (time === null || time > now) issues.push({ code: "invalid-capture-date" });
    else if (now - time >= DAY) issues.push({ code: "stale-capture" });
  }
  return issues;
}

function deduplicateOffers(offers) {
  const unique = [];
  const seen = new Map();
  const issues = [];
  for (const offer of offers) {
    const id = offer?.idArticle ?? offer?.articleId;
    if (id === null || id === undefined || id === "") { unique.push(offer); continue; }
    const key = String(id);
    const signature = JSON.stringify([
      offer.productId ?? offer.idProduct ?? null, offer.metacardId ?? offer.idMetacard ?? null,
      offer.price ?? null, offer.available ?? null, offer.foil ?? null,
      offer.conditionCode ?? offer.condition ?? null, offer.language ?? null,
      offer.sellerName ?? null, offer.capturedAt ?? null
    ]);
    if (!seen.has(key)) { seen.set(key, signature); unique.push(offer); }
    else if (seen.get(key) !== signature) issues.push({ code: "duplicate-offer-conflict", articleId: key });
  }
  return { offers: issues.length ? unique.filter((offer) => !issues.some((issue) => String(offer?.idArticle ?? offer?.articleId) === issue.articleId)) : unique, issues };
}

function demandSignature(demands) {
  if (!Array.isArray(demands)) return null;
  try {
    const normalized = demands.map((raw) => {
      const entry = validateWatchEntry(raw);
      return {
        printing: entry.printing,
        finish: entry.finish,
        quantity: entry.quantity,
        targetBasis: entry.targetBasis,
        targetCents: entry.targetCents,
        filters: entry.filters
      };
    }).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return JSON.stringify(normalized);
  } catch { return null; }
}

function targetDescription(entry) {
  return {
    basis: entry.targetBasis,
    amountCents: entry.targetCents,
    measure: entry.targetBasis === "unit" ? "per-copy-price" : "delivered-total-for-requested-quantity"
  };
}

function uniqueOfferCountry(offers) {
  const values = [...new Set(offers.map((offer) => offer?.sellerCountry).filter((value) => typeof value === "string" && value.trim()))];
  return values.length === 1 ? values[0] : null;
}

function countryName(value) {
  if (typeof value !== "string") return value ?? null;
  const clean = value.trim();
  if (!/^[A-Za-z]{2}$/.test(clean)) return clean || null;
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(clean.toUpperCase()) || clean; }
  catch { return clean; }
}

function sellerKey(name) { return typeof name === "string" && name.trim() ? name.trim().toLowerCase() : null; }
function offerArticleId(offer) { return offer?.articleId ?? offer?.idArticle ?? null; }
function parseDate(value) { const result = typeof value === "string" ? Date.parse(value) : NaN; return Number.isFinite(result) ? result : null; }
function validMoneyField(value) { return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null; }
function validCents(value, { allowZero = false, euros = false } = {}) {
  if (euros) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < (allowZero ? 0 : 0.01)) return null;
    const cents = Math.round(value * 100);
    return Number.isSafeInteger(cents) && cents / 100 === value ? cents : null;
  }
  return Number.isSafeInteger(value) && value >= (allowZero ? 0 : 1) ? value : null;
}
function moneyToCents(value, { allowZero = false } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < (allowZero ? 0 : 0.01)) return null;
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) && cents / 100 === value ? cents : null;
}
function uniqueReasons(items) {
  const seen = new Set();
  return items.filter((item) => {
    const value = typeof item === "string" ? { code: item } : item;
    const key = JSON.stringify(value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map((item) => typeof item === "string" ? { code: item } : item);
}
