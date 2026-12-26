// Confirmed plan building and sending, plan text.
import { state } from "./app-context.mjs?v=20261230a1";
import { anyPrintingListings, buildConfirmedPlan } from "./confirmed-plan.mjs?v=20261230a1";
import { host } from "./host.mjs?v=20261230a1";
import { carryProgress, planBase } from "./plan-hold.mjs?v=20261230a1";
import { lastInputs, planHold } from "./candidates-flow.mjs?v=20261230a1";
import { unresolvedOfferRows } from "./offer-groups.mjs?v=20261230a1";

export async function buildCurrentConfirmedPlan() {
  const unresolved = unresolvedOfferRows(state.parsed.sellers || []);
  if (unresolved.length) {
    return {
      ok: false,
      error: `Resolve missing quantity and price fields before confirming: ${unresolved.map(row => `${row.context} (${row.field})`).join("; ")}.`
    };
  }
  if (!state.optimizationResult) {
    return {
      ok: false,
      error: "Build an optimized buying plan before creating a confirmed plan."
    };
  }
  if (state.optimizationResult.insufficientGroups?.length) {
    return {
      ok: false,
      error: "This plan is incomplete. Fill or remove every unresolved demand before sending it to Cardmarket."
    };
  }

  return {
    ok: true,
    plan: await buildConfirmedPlan(state.parsed, state.optimizationResult, {
      leftOver: planHold()?.added,
      anyPrinting: anyPrintingListings(state.optimizationResult, state.activeDemandGroups, state.variantPreferences)
    })
  };
}

export async function sendCurrentConfirmedPlanToExtension() {
  const result = await buildCurrentConfirmedPlan();
  if (!result.ok) {
    return result;
  }
  // Cards an earlier plan already put into the cart are not asked for again.
  const bought = planBase(result.plan.optimizationSessionId, state.optimizationResult, lastInputs());
  const sent = await host.storeConfirmedPlan(result.plan, carryProgress(result.plan, planHold()));
  return sent.ok ? { ...sent, base: bought } : sent;
}
