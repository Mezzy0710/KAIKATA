// Local search over seller assignments. Pure: the cost model is injected via
// `scoreSelection` / `isBetterScore`, so this module knows nothing about app state,
// shipping tables or the DOM.
//
// Feasibility contract for the assignment search:
// - `selection` is index-aligned with `groups`; an undefined entry means that demand
//   copy was not allocated.
// - `group.candidates` contains only offers allowed for that demand, and each offer's
//   `quantity` is the available stock on its (sellerIndex, itemIndex) listing.
// - A normal group is atomic and consumes `group.requiredQuantity` copies from one
//   listing. A `unitSlot` consumes one copy. Different groups, including different
//   wants rows, share the same listing capacity.
// - Every seed and move must satisfy `assertListingCapacity`; `fits` is the local check
//   used before adding a group to a listing. Search code may leave a group undefined to
//   report a partial result, but must never fabricate stock or relax a candidate filter.
//
// `improveSelection` itself stays cost-model free. Below it, the scoring and assignment glue
// (moved out of app.mjs, S1.2) wires it to `seller-cost.mjs`.
import { createSellerCostCache } from "./optimizer-score-cache.mjs?v=20261228a1";
import { estimateSellerCost } from "./seller-cost.mjs?v=20261228a1";
import { refineSelection } from "./optimizer-refine.mjs?v=20261228a1";
import { limitExcess } from "./product-limit.mjs?v=20261228a1";
import { improveSmallCartSelection } from "./optimizer-small-cart.mjs?v=20261228a1";

const IMPROVEMENT_EPSILON = 0.005;

export function improveSelection({ selection, groups, sellerCount, scoreSelection, isBetterScore, maxIterations = 500 }) {
  const evaluate = (candidateSelection) => ({
    ...scoreSelection(candidateSelection),
    allocatedQuantity: allocatedQuantity(candidateSelection, groups)
  });
  const context = { groups, sellerCount, scoreSelection: evaluate, isBetterScore };
  let current = [...selection];
  assertListingCapacity(current, groups);
  let score = evaluate(current);
  let iterations = 0;

  while (iterations < maxIterations) {
    iterations += 1;
    const move = findSingleCardMove(current, score, context)
      || findSellerRemoval(current, score, context)
      || findSellerAddition(current, score, context);

    if (!move) {
      break;
    }
    current = move.selection;
    score = move.score;
    assertListingCapacity(current, groups);
  }

  const bounded = improveSmallCartSelection({
    selection: current,
    score,
    groups,
    scoreSelection: evaluate,
    isBetterScore,
    assertFeasible: (candidate) => assertListingCapacity(candidate, groups)
  });
  current = bounded.selection;
  score = bounded.score;

  return { selection: current, score, iterations };
}

// Fewer unresolved sellers wins outright; otherwise compare the resolved total.
// Scores without these fields fall back to `total`.
function isImprovement(trialScore, score) {
  if (Number.isFinite(trialScore.allocatedQuantity) && Number.isFinite(score.allocatedQuantity)
    && trialScore.allocatedQuantity !== score.allocatedQuantity) {
    return trialScore.allocatedQuantity > score.allocatedQuantity;
  }
  const trialUnresolved = trialScore.unresolvedCount ?? 0;
  const currentUnresolved = score.unresolvedCount ?? 0;
  if (trialUnresolved !== currentUnresolved) {
    return trialUnresolved < currentUnresolved;
  }
  return (trialScore.resolvedTotal ?? trialScore.total) - (score.resolvedTotal ?? score.total) < -IMPROVEMENT_EPSILON;
}

function offerKey(offer) {
  return `${offer.sellerIndex}:${offer.itemIndex}`;
}

function allocationQuantity(group, offer) {
  return group?.unitSlot ? 1 : Number(offer?.requiredQuantity ?? group?.requiredQuantity ?? 1);
}

function allocatedQuantity(selection, groups) {
  return selection.reduce((sum, offer, groupIndex) => sum + (offer ? allocationQuantity(groups[groupIndex], offer) : 0), 0);
}

function fits(selection, groups, groupIndex, offer) {
  const key = offerKey(offer);
  let used = 0;
  for (let index = 0; index < selection.length; index += 1) {
    if (index !== groupIndex && selection[index] && offerKey(selection[index]) === key) {
      used += allocationQuantity(groups[index], selection[index]);
    }
  }
  return used + allocationQuantity(groups[groupIndex], offer) <= Number(offer.quantity || 1);
}

function candidateFor(selection, groups, groupIndex, sellerIndex) {
  return groups[groupIndex]?.candidates.find((candidate) => candidate.sellerIndex === sellerIndex && fits(selection, groups, groupIndex, candidate));
}

function usedSellerIndexes(selection) {
  return [...new Set(selection.filter(Boolean).map((offer) => offer.sellerIndex))].sort((a, b) => a - b);
}

// Move one card to another seller's offer for that card (the original move type).
function findSingleCardMove(selection, score, { groups, sellerCount, scoreSelection }) {
  for (let fromSellerIndex = 0; fromSellerIndex < sellerCount; fromSellerIndex += 1) {
    for (let toSellerIndex = 0; toSellerIndex < sellerCount; toSellerIndex += 1) {
      if (fromSellerIndex === toSellerIndex) {
        continue;
      }
      for (let groupIndex = 0; groupIndex < selection.length; groupIndex += 1) {
        if (selection[groupIndex]?.sellerIndex !== fromSellerIndex) {
          continue;
        }
        const nextOffer = candidateFor(selection, groups, groupIndex, toSellerIndex);
        if (!nextOffer) {
          continue;
        }
        const trial = [...selection];
        trial[groupIndex] = nextOffer;
        const trialScore = scoreSelection(trial);
        if (isImprovement(trialScore, score)) {
          return { selection: trial, score: trialScore };
        }
      }
    }
  }
  return null;
}

// Drop one used seller entirely by reassigning all of its cards.
function findSellerRemoval(selection, score, context) {
  for (const sellerIndex of usedSellerIndexes(selection)) {
    const trial = buildRemovalTrial(selection, sellerIndex, context);
    if (trial && isImprovement(trial.score, score)) {
      return trial;
    }
  }
  return null;
}

// Pull every card an unused seller offers over to it, then let the removal pass
// clean up sellers that are no longer worth their shipping.
function findSellerAddition(selection, score, context) {
  const { groups, sellerCount, scoreSelection } = context;
  const used = new Set(usedSellerIndexes(selection));

  for (let sellerIndex = 0; sellerIndex < sellerCount; sellerIndex += 1) {
    if (used.has(sellerIndex)) {
      continue;
    }
    let trial = [...selection];
    let moved = false;
    for (let groupIndex = 0; groupIndex < trial.length; groupIndex += 1) {
      if (!trial[groupIndex]) {
        continue;
      }
      const offer = candidateFor(trial, groups, groupIndex, sellerIndex);
      if (offer) {
        trial[groupIndex] = offer;
        moved = true;
      }
    }
    if (!moved) {
      continue;
    }

    let trialScore = scoreSelection(trial);
    ({ selection: trial, score: trialScore } = runRemovalPass(trial, trialScore, sellerIndex, context));
    if (isImprovement(trialScore, score)) {
      return { selection: trial, score: trialScore };
    }
  }
  return null;
}

function runRemovalPass(selection, score, keepSellerIndex, context) {
  let current = selection;
  let currentScore = score;
  let improved = true;
  while (improved) {
    improved = false;
    for (const sellerIndex of usedSellerIndexes(current)) {
      if (sellerIndex === keepSellerIndex) {
        continue;
      }
      const trial = buildRemovalTrial(current, sellerIndex, context);
      if (trial && isImprovement(trial.score, currentScore)) {
        current = trial.selection;
        currentScore = trial.score;
        improved = true;
        break;
      }
    }
  }
  return { selection: current, score: currentScore };
}

// Reassign every card held by `sellerIndex`. Each card starts at its cheapest
// alternative among sellers already in the selection (any other seller if none),
// then each card is refined by trying every alternative against the full score.
// Returns null if some card has no other seller.
function buildRemovalTrial(selection, sellerIndex, { groups, scoreSelection, isBetterScore }) {
  const affected = [];
  for (let groupIndex = 0; groupIndex < selection.length; groupIndex += 1) {
    if (selection[groupIndex]?.sellerIndex === sellerIndex) {
      affected.push(groupIndex);
    }
  }
  if (!affected.length) {
    return null;
  }

  const otherUsed = new Set(usedSellerIndexes(selection).filter((index) => index !== sellerIndex));
  const trial = [...selection];
  const alternativesByGroup = new Map();

  for (const groupIndex of affected) {
    const alternatives = (groups[groupIndex]?.candidates || []).filter((candidate) => candidate.sellerIndex !== sellerIndex
      && fits(trial, groups, groupIndex, candidate));
    if (!alternatives.length) {
      return null;
    }
    alternativesByGroup.set(groupIndex, alternatives);
    const preferred = alternatives.filter((candidate) => otherUsed.has(candidate.sellerIndex));
    trial[groupIndex] = cheapestOffer(preferred.length ? preferred : alternatives);
  }

  let trialScore = scoreSelection(trial);
  for (const groupIndex of affected) {
    for (const alternative of alternativesByGroup.get(groupIndex)) {
      if (alternative === trial[groupIndex] || !fits(trial, groups, groupIndex, alternative)) {
        continue;
      }
      const candidateTrial = [...trial];
      candidateTrial[groupIndex] = alternative;
      const candidateScore = scoreSelection(candidateTrial);
      if (isBetterScore(candidateScore, trialScore)) {
        trial[groupIndex] = alternative;
        trialScore = candidateScore;
      }
    }
  }

  return { selection: trial, score: trialScore };
}

function cheapestOffer(offers) {
  return offers.reduce((best, offer) => (Number(offer.unitPrice) < Number(best.unitPrice) ? offer : best));
}

export const MAX_OPTIMIZATION_ITERATIONS = 500;
const HALF_MARKETS = 8;

// Fill every group in order from `orderOf(group)`; unit slots skip listings that are used up.
// Returns null when a non-empty group cannot be filled (a seller that lacks a card or capacity).
function fillAssignment(groups, orderOf, { strict = false } = {}) {
  const assignment = new Array(groups.length);
  for (const groupIndex of constrainedAssignmentOrder(groups)) {
    const group = groups[groupIndex];
    if (!group.candidates?.length) {
      continue;
    }
    const { preferred, fallback } = orderOf(group);
    const pick = preferred.find((offer) => fits(assignment, groups, groupIndex, offer))
      || (strict ? undefined : fallback.find((offer) => fits(assignment, groups, groupIndex, offer)));
    if (!pick && group.requiredQuantity === 1 &&
        reassignCopy(assignment, groups, groupIndex, orderOf, strict)) continue;
    if (!pick && strict) {
      return null;
    }
    if (pick) assignment[groupIndex] = pick;
  }
  return assignment;
}

// A greedy seed can strand a demand even when every copy fits. Walk from the
// unfilled slot through occupied listings to a spare copy. Only change the
// assignment after finding a complete path, keeping earlier demands filled.
function reassignCopy(assignment, groups, start, orderOf, strict) {
  const queue = [start];
  const parent = new Map();
  const visited = new Set();
  for (const index of queue) {
    const { preferred, fallback } = orderOf(groups[index]);
    for (const offer of strict ? preferred : [...preferred, ...fallback]) {
      const key = offerKey(offer);
      if (visited.has(key)) continue;
      visited.add(key);
      if (fits(assignment, groups, index, offer)) {
        assignment[index] = offer;
        let child = index;
        while (child !== start) {
          const step = parent.get(child);
          assignment[step.index] = step.offer;
          child = step.index;
        }
        return true;
      }
      assignment.forEach((used, slot) => {
        if (!used || parent.has(slot) || offerKey(used) !== key ||
            allocationQuantity(groups[slot], used) !== 1) return;
        parent.set(slot, { index, offer });
        queue.push(slot);
      });
    }
  }
  return false;
}

// Reorder only positions belonging to groups that compete for a listing. Existing cart
// groups have disjoint listings, so their assignment order and search seeds stay unchanged.
// Within a shared-listing component, narrow demands are assigned first so a flexible want
// can use its alternate listing instead of starving a later exact-printing want.
function constrainedAssignmentOrder(groups) {
  const parents = groups.map((_, index) => index);
  const find = (index) => {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  };
  const union = (left, right) => {
    const rootLeft = find(left);
    const rootRight = find(right);
    if (rootLeft !== rootRight) parents[rootRight] = rootLeft;
  };
  const firstGroupByListing = new Map();

  groups.forEach((group, groupIndex) => {
    const listingKeys = new Set((group.candidates || []).map(offerKey));
    for (const key of listingKeys) {
      if (firstGroupByListing.has(key)) union(groupIndex, firstGroupByListing.get(key));
      else firstGroupByListing.set(key, groupIndex);
    }
  });

  const components = new Map();
  groups.forEach((group, groupIndex) => {
    const root = find(groupIndex);
    if (!components.has(root)) components.set(root, []);
    components.get(root).push(groupIndex);
  });

  const order = groups.map((_, index) => index);
  for (const component of components.values()) {
    if (component.length < 2) continue;
    const positions = [...component].sort((a, b) => a - b);
    const ranked = [...component].sort((a, b) => {
      const countA = new Set((groups[a].candidates || []).map(offerKey)).size;
      const countB = new Set((groups[b].candidates || []).map(offerKey)).size;
      return countA - countB || Number(!!groups[b].exactPrinting) - Number(!!groups[a].exactPrinting) || a - b;
    });
    positions.forEach((position, index) => { order[position] = ranked[index]; });
  }
  return order;
}

export function buildInitialAssignment(groups, sellers, shippingRecords) {
  // Every assignment array below must stay index-aligned with `groups` (one slot per
  // group, `undefined` for excluded groups) — optimizeBySellerMoves looks up
  // groups[groupIndex] by that same index, so compacting away empty slots here would
  // desync the two arrays and cause it to move/overwrite the wrong card's offer.
  const cheapestByCard = fillAssignment(groups, (group) => ({ preferred: group.candidates, fallback: group.candidates }));
  const currentCartAssignment = fillAssignment(groups, (group) => {
    const cartSeller = group.offers[0]?.sellerIndex;
    const own = group.candidates.filter((offer) => offer.sellerIndex === cartSeller);
    return { preferred: own.length ? own : group.candidates, fallback: group.candidates };
  });
  const consolidatedAssignments = sellers
    .map((_, sellerIndex) => fillAssignment(groups, (group) => ({
      preferred: group.candidates.filter((offer) => offer.sellerIndex === sellerIndex),
      fallback: []
    }), { strict: true }))
    .filter(Boolean)
    .filter((assignment) => assignment.length);
  const candidates = [cheapestByCard, currentCartAssignment, ...consolidatedAssignments].filter((assignment) => assignment.length);
  candidates.forEach((assignment) => assertListingCapacity(assignment, groups));

  return candidates.reduce((bestAssignment, assignment) => {
    const assigned = allocatedQuantity(assignment, groups);
    const bestAssigned = allocatedQuantity(bestAssignment, groups);
    if (assigned !== bestAssigned) return assigned > bestAssigned ? assignment : bestAssignment;
    const candidateScore = scoreSelection(assignment, sellers, shippingRecords);
    const bestScore = scoreSelection(bestAssignment, sellers, shippingRecords);
    return isBetterScore(candidateScore, bestScore) ? assignment : bestAssignment;
  }, candidates[0] || []);
}

// Runtime invariant for both index-aligned search selections and compact/merged plan rows.
// It sums allocations by listing identity and rejects any result that invents copies.
export function assertListingCapacity(selection, groups = null) {
  const allocations = new Map();
  selection.forEach((offer, index) => {
    if (!offer) return;
    const group = groups?.[index];
    const key = offerKey(offer);
    const quantity = allocationQuantity(group, offer);
    const capacity = Number(offer.quantity || 1);
    const current = allocations.get(key) || { allocated: 0, capacity };
    current.allocated += quantity;
    current.capacity = Math.min(current.capacity, capacity);
    allocations.set(key, current);
  });
  for (const [key, { allocated, capacity }] of allocations) {
    if (!Number.isFinite(allocated) || !Number.isFinite(capacity) || allocated > capacity) {
      throw new Error(`Listing capacity exceeded for ${key}: allocated ${allocated}, available ${capacity}.`);
    }
  }
  return true;
}

// Two opposite starts for the second pass: every card at its cheapest offer (many parcels), and as
// many cards as possible at each seller in turn (few parcels).
function extremeSelections(groups) {
  const cheapest = fillAssignment(groups, (group) => ({ preferred: group.candidates, fallback: [] }));
  const open = new Set(groups.map((_, index) => index).filter((index) => groups[index].candidates?.length));
  const rank = new Map();
  while (open.size) {
    const holds = new Map();
    for (const index of open) for (const sellerIndex of new Set(groups[index].candidates.map((offer) => offer.sellerIndex))) {
      if (!rank.has(sellerIndex)) holds.set(sellerIndex, (holds.get(sellerIndex) || 0) + 1);
    }
    const [next] = [...holds].reduce((most, entry) => (entry[1] > most[1] ? entry : most));
    rank.set(next, rank.size);
    for (const index of open) if (groups[index].candidates.some((offer) => offer.sellerIndex === next)) open.delete(index);
  }
  const position = (offer) => rank.get(offer.sellerIndex) ?? Infinity;
  const fewest = fillAssignment(groups, (group) => ({ preferred: [...(group.candidates || [])].sort((a, b) => (position(a) === position(b) ? 0 : position(a) - position(b))), fallback: [] }));
  return [cheapest, fewest];
}

// More starts for a search with many offers: the cheapest offers of half the sellers, another half each
// time. The halves are fixed, so the same cart gives the same plan.
function halfMarkets(groups) {
  return Array.from({ length: HALF_MARKETS }, (_, round) => {
    const inHalf = (offer) => (Math.imul(offer.sellerIndex + 1, 0x9e3779b1) ^ Math.imul(round + 1, 0x85ebca6b)) * 0x2c1b3c6d >>> 0 < 0x80000000;
    return fillAssignment(groups, (group) => ({ preferred: (group.candidates || []).filter(inHalf), fallback: group.candidates || [] }));
  });
}

// The parcels whose shipping Wizard results showed (wizard-results.mjs), of every seller.
const knownParcels = (sellers) => sellers.flatMap(({ wizardShipments = [] }, sellerIndex) => wizardShipments.map(({ articles }) => ({ sellerIndex, articles })));

// Two passes: steps that lower the total at once, then the wider search of optimizer-refine.mjs from
// there. quick: only the core of the second pass, to rank many sets of sellers (plan-choices.mjs).
export function optimizeBySellerMoves(initialSelection, groups, sellers, shippingRecords, { quick = false, costs } = {}) {
  const estimateCost = createSellerCostCache((sellerIndex, offers) => estimateSellerCost(sellers[sellerIndex], sellerIndex, offers, shippingRecords), costs);
  const score = (selection) => scoreSelection(selection, sellers, shippingRecords, estimateCost);
  const first = quick ? { selection: initialSelection, score: score(initialSelection), iterations: 0 } : improveSelection({
    selection: initialSelection,
    groups,
    sellerCount: sellers.length,
    scoreSelection: score,
    isBetterScore,
    maxIterations: MAX_OPTIMIZATION_ITERATIONS
  });
  const copies = allocatedQuantity(first.selection, groups);
  const refined = refineSelection({
    starts: [first.selection, ...extremeSelections(groups).filter((selection) => allocatedQuantity(selection, groups) === copies)],
    groups,
    sellerCost: (sellerIndex, offers) => estimateCost(sellerIndex, offers).totalCost,
    parcels: knownParcels(sellers),
    quick
  });
  const refinedScore = score(refined);
  if (!isBetterScore(refinedScore, first.score)) return { selectedOffers: first.selection.filter(Boolean), score: first.score, iterations: first.iterations };
  assertListingCapacity(refined, groups);
  return { selectedOffers: refined.filter(Boolean), score: refinedScore, iterations: first.iterations };
}

// A finished plan searched again with every wanted copy on its own (`slots`: groups of one copy each).
// Returns the same plan unless splitting copies across listings makes it cheaper.
export function splitWhereCheaper(plan, slots, sellers, shippingRecords, { costs } = {}) {
  const estimateCost = createSellerCostCache((sellerIndex, offers) => estimateSellerCost(sellers[sellerIndex], sellerIndex, offers, shippingRecords), costs);
  const score = (selection) => scoreSelection(selection, sellers, shippingRecords, estimateCost);
  const bought = new Map(); // demand → listing of each copy
  for (const offer of plan.selectedOffers) {
    if (!bought.has(offer.demandId)) bought.set(offer.demandId, []);
    for (let copy = 0; copy < offer.requiredQuantity; copy += 1) bought.get(offer.demandId).push(offerKey(offer));
  }
  const start = slots.map((group) => {
    const listing = bought.get(group.demandId)?.shift();
    return listing && group.candidates.find((offer) => offerKey(offer) === listing);
  });
  const copies = allocatedQuantity(start, slots);
  let selection = refineSelection({
    starts: [start, ...[...extremeSelections(slots), ...halfMarkets(slots)].filter((other) => allocatedQuantity(other, slots) === copies)],
    groups: slots,
    sellerCost: (sellerIndex, offers) => estimateCost(sellerIndex, offers).totalCost,
    parcels: knownParcels(sellers)
  });
  let best = score(selection);
  if (!isBetterScore(best, plan.score)) return plan;
  // Put copies back together where being apart saves nothing.
  for (const demandId of new Set(slots.map((group) => group.demandId))) {
    const own = slots.flatMap((group, index) => (group.demandId === demandId && selection[index] ? [index] : []));
    const listings = [...new Map(own.map((index) => [offerKey(selection[index]), selection[index]])).values()];
    if (listings.length < 2) continue;
    for (const offer of listings.sort((a, b) => a.unitPrice - b.unitPrice)) {
      const others = selection.filter((used, index) => used && !own.includes(index) && offerKey(used) === offerKey(offer)).length;
      if (others + own.length > Number(offer.quantity || 1)) continue;
      const together = selection.map((used, index) => (own.includes(index) ? offer : used));
      const total = score(together);
      if (total.unresolvedCount > best.unresolvedCount || total.resolvedTotal > best.resolvedTotal + 0.001) continue;
      selection = together;
      best = total;
      break;
    }
  }
  assertListingCapacity(selection, slots);
  return { selectedOffers: selection.filter(Boolean), score: best, iterations: plan.iterations };
}

export function scoreSelection(selection, sellers, shippingRecords, estimateCost) {
  const validSelection = selection.filter(Boolean);
  const sellerCosts = estimateSelectedSellerCosts(validSelection, sellers, shippingRecords, estimateCost);
  const cardTotal = validSelection.reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1) * Number(offer.unitPrice || 0), 0);
  const fixedTotal = sellerCosts.reduce((sum, cost) => sum + cost.totalCost, 0);
  const shippingTotal = sellerCosts.reduce((sum, cost) => sum + (Number.isFinite(cost.shippingValue) ? cost.shippingValue : 0), 0);
  const trusteeTotal = sellerCosts.reduce((sum, cost) => sum + (Number.isFinite(cost.trusteeFeeValue) ? cost.trusteeFeeValue : 0), 0);
  // Copies above Cardmarket's limit for one product weigh like sellers with unknown shipping: first of all they have to go.
  const unresolvedCount = sellerCosts.filter((cost) => !Number.isFinite(cost.totalCost)).length + limitExcess(validSelection);
  const resolvedFixedTotal = sellerCosts.reduce((sum, cost) => sum + (Number.isFinite(cost.totalCost) ? cost.totalCost : 0), 0);

  return {
    total: cardTotal + fixedTotal,
    // Lexicographic ranking keys: an unresolved seller makes `total` Infinity, which
    // would otherwise make every comparison NaN and stall the search.
    unresolvedCount,
    resolvedTotal: cardTotal + resolvedFixedTotal,
    cardTotal,
    fixedTotal,
    shippingTotal,
    trusteeTotal,
    sellerCount: sellerCosts.length,
    sellerCosts
  };
}

export function isBetterScore(candidate, current) {
  if (candidate.unresolvedCount !== current.unresolvedCount) {
    return candidate.unresolvedCount < current.unresolvedCount;
  }
  if (candidate.resolvedTotal < current.resolvedTotal - 0.005) {
    return true;
  }
  if (Math.abs(candidate.resolvedTotal - current.resolvedTotal) < 0.005 && candidate.sellerCount < current.sellerCount) {
    return true;
  }
  return false;
}

export function estimateSelectedSellerCosts(selection, sellers, shippingRecords, estimateCost) {
  const grouped = groupSelectedOffersBySeller(selection);
  return [...grouped.entries()].map(([sellerIndex, offers]) => (estimateCost
    ? estimateCost(sellerIndex, offers)
    : estimateSellerCost(sellers[sellerIndex], sellerIndex, offers, shippingRecords)));
}

export function groupSelectedOffersBySeller(offers) {
  const grouped = new Map();
  offers.forEach((offer) => {
    if (!grouped.has(offer.sellerIndex)) {
      grouped.set(offer.sellerIndex, []);
    }
    grouped.get(offer.sellerIndex).push(offer);
  });
  return grouped;
}
