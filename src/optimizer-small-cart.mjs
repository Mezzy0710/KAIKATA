// Deterministic bounded neighborhood refinement for small assignment sets.
// Every candidate is evaluated against the caller's scoring and feasibility contracts.

export const SMALL_CART_MAX_GROUPS = 8;
export const SMALL_CART_MAX_ASSIGNMENTS = 20000;

export function improveSmallCartSelection({
  selection,
  score,
  groups,
  scoreSelection,
  isBetterScore,
  assertFeasible,
  maxGroups = SMALL_CART_MAX_GROUPS,
  maxAssignments = SMALL_CART_MAX_ASSIGNMENTS
}) {
  let bestSelection = [...selection];
  let bestScore = score ?? scoreSelection(bestSelection);
  assertFeasible?.(bestSelection);

  if (groups.length > maxGroups) {
    return { selection: bestSelection, score: bestScore, assignmentsEvaluated: 0, skippedReason: "group-limit" };
  }

  let assignmentBound = 1;
  for (const group of groups) {
    const choiceCount = Math.max(1, (group.candidates?.length || 0) + 1);
    if (assignmentBound > Math.floor(maxAssignments / choiceCount)) {
      return { selection: bestSelection, score: bestScore, assignmentsEvaluated: 0, skippedReason: "assignment-limit" };
    }
    assignmentBound *= choiceCount;
  }

  const assignment = new Array(groups.length);
  const usedByListing = new Map();
  let assignmentsEvaluated = 0;

  const visit = (groupIndex) => {
    if (groupIndex === groups.length) {
      assertFeasible?.(assignment);
      assignmentsEvaluated += 1;
      const candidateScore = scoreSelection(assignment);
      if (isBetterWithinFeasibility(candidateScore, bestScore, isBetterScore)) {
        bestSelection = [...assignment];
        bestScore = candidateScore;
      }
      return;
    }

    const group = groups[groupIndex];
    for (const candidate of group.candidates || []) {
      const requiredQuantity = quantityFor(group, candidate);
      const key = listingKey(candidate);
      const alreadyUsed = usedByListing.get(key) || 0;
      const available = Number(candidate.quantity ?? 1);
      if (!Number.isFinite(requiredQuantity) || requiredQuantity < 0 || !Number.isFinite(available)
        || alreadyUsed + requiredQuantity > available) {
        continue;
      }

      usedByListing.set(key, alreadyUsed + requiredQuantity);
      assignment[groupIndex] = { ...candidate, requiredQuantity };
      visit(groupIndex + 1);
      if (alreadyUsed) usedByListing.set(key, alreadyUsed);
      else usedByListing.delete(key);
    }

    // A group may remain unfilled when overlapping demands compete for the same stock.
    // Keep that partial assignment explicit and let the existing completeness score rank it.
    assignment[groupIndex] = undefined;
    visit(groupIndex + 1);
  };

  visit(0);
  return { selection: bestSelection, score: bestScore, assignmentsEvaluated, skippedReason: null };
}

function isBetterWithinFeasibility(candidate, current, compareScores) {
  if (Number.isFinite(candidate.allocatedQuantity) && Number.isFinite(current.allocatedQuantity)
    && candidate.allocatedQuantity !== current.allocatedQuantity) {
    return candidate.allocatedQuantity > current.allocatedQuantity;
  }
  return compareScores(candidate, current);
}

function quantityFor(group, offer) {
  return group?.unitSlot ? 1 : Number(offer?.requiredQuantity ?? group?.requiredQuantity ?? 1);
}

function listingKey(offer) {
  return `${offer.sellerIndex}:${offer.itemIndex}`;
}
