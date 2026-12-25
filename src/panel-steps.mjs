// The side panel's step-by-step flow, as pure functions (side panel flow spec, 19 Dec 2026).
//
//   cart → plan → apply
//
// One step is open at a time.
// Nothing here owns data: every answer is derived from the app's existing state, so a
// reload, a tab switch or a re-import cannot leave the flow out of step with the cart.
//
// What deriveStep / stepSummary read from `state` (the app's `state`, plus two panel-only fields
// that panel-flow.mjs keeps next to it):
//   parsed.sellers            the imported cart (no sellers → "cart")
//   offerGroups               optional, for the "N cards" summary
//   desiredQuantityByCard / variantPreferences     the lists choices (summary only)
//   optimizationResult / optimizationStale          the plan on screen
//   panelFlow                 { listsAccepted, syncSkipped, syncDone }: "the user moved past" flags, UI only
//                             syncDone / syncSkipped: how the seller check of Plan ended (checkPhase). Captures alone never end it.
//   confirmedPlan             summary of the plan stored for the cart tab (see summarizeConfirmedPlan)
// Reopening a finished step changes only the open step (reduceFlow), never these.

import { cartTotalNow } from "./seller-cost.mjs?v=20261225y2";

export const STEP_IDS = ["cart", "plan", "apply"];

export const STEP_COPY = {
  "cart": {
    "label": "Cart",
    "title": "Cart",
    "tip": "KAIKATA reads sellers, cards, prices and shipping from your Cardmarket cart or a Shopping Wizard result. Your wants list says which printing, language and condition count. Nothing is changed on Cardmarket."
  },
  "plan": {
    "label": "Plan",
    "title": "Plan",
    "tip": "KAIKATA can read each seller’s “Articles on my wants list” page, one at a time, and works out the seller split with the lowest total: cards, shipping and trustee fee."
  },
  "apply": {
    "label": "Apply",
    "title": "Apply",
    "tip": "KAIKATA opens the right page for every card. You press Cardmarket's own buttons, and KAIKATA sees what reaches or leaves your cart. You pay on Cardmarket, not here."
  }
};

export const STEP_LABELS = Object.fromEntries(Object.entries(STEP_COPY).map(([id, copy]) => [id, copy.label]));

// The step bar: one entry per step.
export const STAGES = [
  { id: "cart", label: "Cart", steps: ["cart"], tip: "What you want: your cart or a Shopping Wizard result, and the wants list that says which copies count." },
  { id: "plan", label: "Plan", steps: ["plan"], tip: "What to do: KAIKATA looks for better offers and works out the lowest total. Your cart does not change here." },
  { id: "apply", label: "Apply", steps: ["apply"], tip: "Do it: add what is new, remove what is not needed any more. You pay on Cardmarket, not here." }
];

export function stageOf(stepId) {
  return STAGES.find((stage) => stage.steps.includes(stepId))?.id || STAGES[0].id;
}

export const stageNumber = (stepId) => STAGES.findIndex((stage) => stage.id === stageOf(stepId)) + 1;

export function pageTypeOf(pageType) {
  return typeof pageType === "string" ? pageType : pageType?.type || "other";
}

// "/en/Magic/Users/SomeSeller/Offers/Singles?x" → "someseller"; "" for any other URL.
export function sellerFromOffersUrl(url) {
  try {
    const segments = new URL(url).pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
    const at = segments.findIndex((part) => part.toLowerCase() === "users");
    if (at >= 0 && segments.length > at + 3 && segments[at + 2].toLowerCase() === "offers") {
      return normalizeSeller(segments[at + 1]);
    }
  } catch {
    // not a URL
  }
  return "";
}

function normalizeSeller(name) {
  return String(name || "").trim().toLowerCase();
}

function hasCart(state) {
  return Boolean(state?.parsed?.sellers?.length);
}

export function addRowsOf(state) {
  return Array.isArray(state?.confirmedPlan?.addRows) ? state.confirmedPlan.addRows : [];
}

// A plan stored for the cart tab only counts while it is the plan on screen: the cart changed
// (panel-flow drops it by fingerprint) or the user re-optimized to another total (here).
export function isPlanCurrent(state) {
  const plan = state?.confirmedPlan;
  if (!plan) return false;
  if (state.optimizationStale) return false;
  const result = state.optimizationResult;
  if (!result) return false; // after a reload the optimization is recomputed a moment later
  if (!Number.isFinite(plan.selectedTotal) || !Number.isFinite(result.selectedTotal)) return true;
  return Math.abs(plan.selectedTotal - result.selectedTotal) < 0.005;
}

// The step the app is "at". The page that is open does not move the flow.
export function deriveStep(state) {
  if (!hasCart(state)) return "cart";
  const flow = state.panelFlow || {};
  // listsAccepted: "Make a plan" was pressed for this cart.
  if (!flow.listsAccepted) return "cart";
  if (checkPhase(flow) === "before" || !isPlanCurrent(state)) return "plan";

  return "apply";
}

// Saves from before 3.0.0: the user said the adds of this plan are done. Nothing sets it any more.
export function isWalkDone(state) {
  const done = state?.panelFlow?.walkDoneFor;
  return Boolean(done && state.confirmedPlan && done === walkKeyOf(state.confirmedPlan));
}

// The user went to check out with this very plan. Never inferred from the confirmation.
export function isPlanDone(state) {
  const done = state?.panelFlow?.planDoneFor;
  return Boolean(done && isPlanCurrent(state) && done === walkKeyOf(state.confirmedPlan));
}

// Which confirmed plan a flag belongs to.
export function walkKeyOf(plan) {
  return String(plan?.sessionId || plan?.confirmedAt || "plan");
}

// How far the seller check of Plan is: "before" (or running), "done" (ended or stopped) or "skipped".
export function checkPhase(flow) {
  return flow?.syncDone === true ? "done" : flow?.syncSkipped === true ? "skipped" : "before";
}

// "Skip, take it as it is": saved seller stock stays out of the plan.
export function isCartOnly(flow) {
  return checkPhase(flow) === "skipped";
}

// open: the user's explicit choice (a finished step they reopened) or null for the current step.
// An open step later than the current one is not reachable.
export function resolveOpenStep(current, override) {
  if (!override || !STEP_IDS.includes(override)) return current;
  if (STEP_IDS.indexOf(override) > STEP_IDS.indexOf(current)) return current;
  return override;
}

// Everything the panel draws: one entry per step, in order.
//   status  "done" | "current" | "upcoming" (upcoming = hidden)
//   open    exactly one entry is open
export function describeSteps(state, pageType, override = null) {
  const current = deriveStep(state, pageType);
  const open = resolveOpenStep(current, override);
  const currentIndex = STEP_IDS.indexOf(current);
  return STEP_IDS.map((id, index) => ({
    id,
    label: STEP_LABELS[id],
    status: index < currentIndex ? "done" : index === currentIndex ? "current" : "upcoming",
    open: id === open,
    hidden: index > currentIndex,
    summary: index <= currentIndex ? stepSummary(id, state) : ""
  }));
}

// The step bar, from describeSteps(). A stage is done when all its steps are past.
//   open    holds the step on screen
//   target  what a press on a done stage opens
export function describeStages(steps) {
  return STAGES.map(({ id, label, tip, steps: ids }) => {
    const own = steps.filter((step) => ids.includes(step.id));
    const status = own.some((step) => step.status === "current") ? "current"
      : own.every((step) => step.status === "done") ? "done" : "upcoming";
    return {
      id, label, tip, status,
      open: own.some((step) => step.open),
      target: status === "done" ? own.at(-1).id : null
    };
  });
}

// ── flow flags ─────────────────────────────────────────────────────────────────────────────
// UI progress only; reopening never touches captures, preferences or the plan.

// cartKey: which cart the two "moved past" flags were given for (see cartKeyOf); a different
// cart starts the flow again.
export const INITIAL_FLOW = Object.freeze({ listsAccepted: false, syncSkipped: false, syncDone: false, walkDoneFor: "", planDoneFor: "", cartKey: "", open: null, editable: false });

// A short stable key of a canonical cart string (djb2): equal carts, equal keys.
export function cartKeyOf(text) {
  const value = String(text || "");
  if (!value) return "";
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
  }
  return `c${(hash >>> 0).toString(36)}-${value.length}`;
}

// Flags given for another cart do not carry over; the user's open choice goes with them.
export function flowForCart(flow, cartKey) {
  const base = { ...INITIAL_FLOW, ...(flow || {}) };
  if (!cartKey) return base.listsAccepted || base.syncSkipped || base.syncDone || base.cartKey || base.open || base.editable ? { ...INITIAL_FLOW } : base;
  return base.cartKey && base.cartKey !== cartKey ? { ...INITIAL_FLOW } : base;
}

// The flow of a saved panel state. Saves from before `syncDone` left Stock through captures or
// through one button that set syncSkipped either way, so a save that skipped or planned is past it.
export function restoreFlow(data = {}) {
  const planned = data.wasOptimized === true;
  const legacyPast = data.listsAccepted === undefined && planned; // from before the step flow
  const syncSkipped = data.syncSkipped === true;
  // Steps of their own until 3.0.0; they are part of Cart, Plan and Apply now.
  const openStep = { lists: "cart", sync: "plan", walk: "apply", verify: "apply" }[data.openStep] || data.openStep;
  const open = STEP_IDS.includes(openStep) ? openStep : null;
  return {
    ...INITIAL_FLOW,
    listsAccepted: data.listsAccepted === true || legacyPast,
    syncSkipped,
    syncDone: data.syncDone === undefined ? syncSkipped || planned : data.syncDone === true,
    walkDoneFor: typeof data.walkDoneFor === "string" ? data.walkDoneFor : "",
    planDoneFor: typeof data.planDoneFor === "string" ? data.planDoneFor : "",
    cartKey: typeof data.flowCartKey === "string" ? data.flowCartKey : "",
    open,
    editable: open === "cart" && data.listsAccepted !== true
  };
}

export function reduceFlow(flow, action) {
  const base = { ...INITIAL_FLOW, ...(flow || {}) };
  switch (action?.type) {
    case "reopen":
      return STEP_IDS.includes(action.step) ? { ...base, open: action.step, editable: action.editable === true } : base;
    case "page-type-change":
    case "close-reopened":
      return { ...base, open: null, editable: false };
    case "accept-lists":
      return { ...base, listsAccepted: true, cartKey: action.cartKey || base.cartKey, open: null, editable: false };
    case "skip-sync":
      return { ...base, syncSkipped: true, syncDone: false, open: null, editable: false };
    case "finish-sync": { // the check ended or was stopped: the plan uses the captured stock
      const inCart = base.open === "cart"; // it ends by itself, so a user who is back in Cart stays there
      return { ...base, syncSkipped: false, syncDone: true, open: inCart ? "cart" : null, editable: inCart && base.editable };
    }
    case "restart-sync": // a new seller check: no plan until it ends
      return { ...base, syncSkipped: false, syncDone: false, open: null, editable: false };
    case "plan-done": // the cart matched the plan and the user said so
      return { ...base, planDoneFor: String(action.walkKey || ""), open: null, editable: false };
    case "reset": // a new or cleared cart starts the flow again
      return { ...INITIAL_FLOW };
    default:
      return base;
  }
}

// ── summaries ──────────────────────────────────────────────────────────────────────────────

function euro(value) {
  const amount = Number(value);
  return `€${(Number.isFinite(amount) ? amount : 0).toFixed(2)}`;
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function stepSummary(stepId, state) {
  const sellers = state?.parsed?.sellers || [];
  switch (stepId) {
    case "cart": {
      if (!sellers.length) return "Cart · not read yet";
      const cards = Array.isArray(state.offerGroups) ? state.offerGroups.length
        : sellers.reduce((sum, seller) => sum + (seller.items?.length || 0), 0);
      const estimated = sellers.some((seller) => seller.trusteeUnknown === true);
      return `Cart · ${plural(cards, "card")} · ${plural(sellers.length, "seller")} · ${euro(cartTotalNow(sellers))}${estimated ? " (estimate)" : ""}`;
    }
    case "plan": {
      const result = state?.optimizationResult;
      if (!result || state.optimizationStale) return "Plan · not optimized yet";
      const parts = [euro(result.selectedTotal), plural(result.usedSellers?.length || 0, "seller")];
      if (Number(result.savings) > 0.004) parts.push(`saves ${euro(result.savings)}${result.estimated ? " (estimate)" : ""}`);
      if (isPlanCurrent(state)) parts.push("confirmed");
      return `Plan · ${parts.join(" · ")}`;
    }
    case "apply": {
      const adds = addRowsOf(state), copies = adds.reduce((sum, row) => sum + (Number(row.quantity) || 1), 0);
      const cuts = Number(state?.confirmedPlan?.removeCount) || 0;
      const parts = [copies && `${plural(copies, "copy").replace("copys", "copies")} to add`, cuts && `${plural(cuts, "row")} to remove`].filter(Boolean);
      return `Apply · ${parts.join(" · ") || "check your cart"}`;
    }
    default:
      return "";
  }
}

// ── confirmed plan summary ─────────────────────────────────────────────────────────────────
// What the panel keeps of the plan stored for the cart tab (cartforgeConfirmedPlanV3): enough
// to place the flow, never the whole plan.
export function summarizeConfirmedPlan(envelope, { now = Date.now(), progress = null } = {}) {
  const plan = envelope?.plan;
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.rows)) return null;
  const expiresAt = Date.parse(envelope.expiresAt || "");
  if (Number.isFinite(expiresAt) && expiresAt <= now) return null;
  const rows = plan.rows;
  const addRows = rows
    .filter((row) => row.decision === "add")
    .map((row) => ({
      sellerName: String(row.sellerDisplayName || ""),
      cardName: String(row.cardName || ""),
      quantity: Number(row.addQuantity || row.selectedQuantity) || 1,
      condition: String(row.condition || ""),
      language: String(row.language || ""),
      unitPrice: Number(row.unitPrice) || 0,
      foil: Boolean(row.foil),
      articleId: String(row.articleId || ""),
      productId: String(row.productId || ""),
      addedQuantity: progress?.sessionId === plan.optimizationSessionId
        ? Math.min(Number(row.addQuantity || row.selectedQuantity) || 1, Number(progress.quantities?.[String(row.articleId)]) || 0)
        : 0,
      wantsListId: String(row.wantsListId || "")
    }));
  const removeCount = rows.filter((row) => row.decision === "rejected" && Number(row.quantity) > 0).length;
  return {
    sessionId: String(plan.optimizationSessionId || ""),
    cartFingerprint: String(plan.cartFingerprint || ""),
    wizard: plan.source === "wizard-capture",
    confirmedAt: String(plan.confirmedAt || ""),
    selectedTotal: Number.isFinite(Number(plan.totals?.selectedTotal)) && plan.totals?.selectedTotal !== null
      ? Number(plan.totals.selectedTotal)
      : NaN,
    addRows,
    removeCount
  };
}

// ── the one primary button per open step ───────────────────────────────────────────────────
// Returns { label, action, disabled }; panel-flow performs the action with the app's own
// handlers (it clicks the existing buttons, no logic is duplicated).
export function primaryAction(stepId, state, pageType) {
  const type = pageTypeOf(pageType);
  switch (stepId) {
    case "cart":
      return hasCart(state)
        ? { label: "Make a plan", action: "accept-lists", disabled: false }
        : { label: "Read cart from this page", action: "read-cart", disabled: type !== "cart" };
    case "plan":
      if (!state?.optimizationResult || state.optimizationStale) {
        return { label: state?.optimizationResult ? "Re-optimize your cart" : "Optimize your cart", action: "optimize", disabled: false };
      }
      return state.confirmedPlan && isPlanCurrent(state)
        ? { label: "Open your cart on Cardmarket ↗", action: "open-cart", disabled: false }
        : { label: "Use this plan", action: "confirm", disabled: false };
    case "apply": // panel-step-apply.mjs decides
      return { label: "Open your cart", action: "open-cart", disabled: false };
    default:
      return { label: "Continue", action: "none", disabled: true };
  }
}
