// Local search over seller assignments. Pure: the cost model is injected via
// `scoreSelection` / `isBetterScore`, so this module knows nothing about app state,
// shipping tables or the DOM.
//
// `selection` is index-aligned with `groups` (one slot per group, `undefined` for
// excluded groups). Every trial built here keeps that alignment.
//
// `improveSelection` itself stays cost-model free. Below it, the scoring and assignment glue
// (moved out of app.mjs, S1.2) wires it to `seller-cost.mjs`.
import { createSellerCostCache } from "./optimizer-score-cache.mjs?v=20260924b";
import { estimateSellerCost } from "./seller-cost.mjs?v=20261218a";

const IMPROVEMENT_EPSILON = 0.005;

export function improveSelection({ selection, groups, sellerCount, scoreSelection, isBetterScore, maxIterations = 500 }) {
  const context = { groups, sellerCount, scoreSelection, isBetterScore };
  let current = [...selection];
  let score = scoreSelection(current);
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
  }

  return { selection: current, score, iterations };
}

// Fewer unresolved sellers wins outright; otherwise compare the resolved total.
// Scores without these fields fall back to `total`.
function isImprovement(trialScore, score) {
  const trialUnresolved = trialScore.unresolvedCount ?? 0;
  const currentUnresolved = score.unresolvedCount ?? 0;
  if (trialUnresolved !== currentUnresolved) {
    return trialUnresolved < currentUnresolved;
  }
  return (trialScore.resolvedTotal ?? trialScore.total) - (score.resolvedTotal ?? score.total) < -IMPROVEMENT_EPSILON;
}

// Multi-offer demands are expanded into unit slots (`group.unitSlot`, requiredQuantity 1, one
// slot per copy). A listing can serve at most `offer.quantity` slots; other groups are
// unconstrained, exactly as before.
function offerKey(offer) {
  return `${offer.sellerIndex}:${offer.itemIndex}`;
}

function fits(selection, groups, groupIndex, offer) {
  if (!groups[groupIndex]?.unitSlot) {
    return true;
  }
  const key = offerKey(offer);
  let used = 0;
  for (let index = 0; index < selection.length; index += 1) {
    if (index !== groupIndex && groups[index]?.unitSlot && selection[index] && offerKey(selection[index]) === key) {
      used += 1;
    }
  }
  return used < Number(offer.quantity || 1);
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

// Fill every group in order from `orderOf(group)`; unit slots skip listings that are used up.
// Returns null when a non-empty group cannot be filled (a seller that lacks a card or capacity).
function fillAssignment(groups, orderOf, { strict = false } = {}) {
  const assignment = new Array(groups.length);
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    const group = groups[groupIndex];
    if (!group.candidates.length) {
      continue;
    }
    const { preferred, fallback } = orderOf(group);
    const pick = preferred.find((offer) => fits(assignment, groups, groupIndex, offer))
      || (strict ? undefined : fallback.find((offer) => fits(assignment, groups, groupIndex, offer)));
    if (!pick && strict) {
      return null;
    }
    assignment[groupIndex] = pick || group.candidates[0];
  }
  return assignment;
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

  return candidates.reduce((bestAssignment, assignment) => {
    const candidateScore = scoreSelection(assignment, sellers, shippingRecords);
    const bestScore = scoreSelection(bestAssignment, sellers, shippingRecords);
    return isBetterScore(candidateScore, bestScore) ? assignment : bestAssignment;
  }, candidates[0] || []);
}

export function optimizeBySellerMoves(initialSelection, groups, sellers, shippingRecords) {
  const estimateCost = createSellerCostCache((sellerIndex, offers) => estimateSellerCost(sellers[sellerIndex], sellerIndex, offers, shippingRecords));
  const result = improveSelection({
    selection: initialSelection,
    groups,
    sellerCount: sellers.length,
    scoreSelection: (selection) => scoreSelection(selection, sellers, shippingRecords, estimateCost),
    isBetterScore,
    maxIterations: MAX_OPTIMIZATION_ITERATIONS
  });
  return { selectedOffers: result.selection.filter(Boolean), score: result.score, iterations: result.iterations };
}

export function scoreSelection(selection, sellers, shippingRecords, estimateCost) {
  const validSelection = selection.filter(Boolean);
  const sellerCosts = estimateSelectedSellerCosts(validSelection, sellers, shippingRecords, estimateCost);
  const cardTotal = validSelection.reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1) * Number(offer.unitPrice || 0), 0);
  const fixedTotal = sellerCosts.reduce((sum, cost) => sum + cost.totalCost, 0);
  const shippingTotal = sellerCosts.reduce((sum, cost) => sum + (Number.isFinite(cost.shippingValue) ? cost.shippingValue : 0), 0);
  const trusteeTotal = sellerCosts.reduce((sum, cost) => sum + (Number.isFinite(cost.trusteeFeeValue) ? cost.trusteeFeeValue : 0), 0);
  const unresolvedCount = sellerCosts.filter((cost) => !Number.isFinite(cost.totalCost)).length;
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
