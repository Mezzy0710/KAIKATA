// The side panel's step-by-step flow, as pure functions (side panel flow spec, 19 Dec 2026).
//
//   cart → lists → sync → plan → walk → verify
//
// The user sees three steps (STAGES): Cart, Plan, Apply. One internal step is open at a time.
// Nothing here owns data: every answer is derived from the app's existing state, so a
// reload, a tab switch or a re-import cannot leave the flow out of step with the cart.
//
// What deriveStep / stepSummary read from `state` (the app's `state`, plus two panel-only fields
// that panel-flow.mjs keeps next to it):
//   parsed.sellers            the imported cart (no sellers → "cart")
//   offerGroups               optional, for the "N cards" summary
//   desiredQuantityByCard / variantPreferences     the lists choices (summary only)
//   candidateSellers          usable wants-stock captures (already filtered for age / wants list)
//   candidateStats            optional, "N offers" in the sync summary
//   optimizationResult / optimizationStale          the plan on screen
//   panelFlow                 { listsAccepted, syncSkipped, syncDone, walkDoneFor }: "the user moved past" flags, UI only
//                             Captures never complete Stock: only "Prepare buying plan" (syncDone) or "Skip" (syncSkipped) do.
//   confirmedPlan             summary of the plan stored for the cart tab (see summarizeConfirmedPlan)
// Reopening a finished step changes only the open step (reduceFlow), never these.

export const STEP_IDS = ["cart", "lists", "sync", "plan", "walk", "verify"];

export const STEP_COPY = {
  "cart": {
    "label": "Cart",
    "title": "Cart",
    "tip": "KAIKATA reads sellers, cards, prices and shipping from your Cardmarket cart or a Shopping Wizard result. Nothing is changed on Cardmarket."
  },
  "lists": {
    "label": "Lists",
    "title": "Wants list",
    "tip": "Your wants list says which printing, language and condition count. Rows KAIKATA cannot verify are marked for review, so a wrong copy is never bought."
  },
  "sync": {
    "label": "Stock",
    "title": "Seller stock",
    "tip": "Optional. KAIKATA opens each seller's “Articles on my wants list” page one at a time (about 3 s each) and finds stock that lowers your total: a better price for a card you need, cards that fit in a shipment you already pay for, or cards that let you drop a seller and its shipping."
  },
  "plan": {
    "label": "Plan",
    "title": "Buying plan",
    "tip": "The optimizer tries every seller split, including shipping by country and weight and the trustee fee, and recommends the lowest total."
  },
  "walk": {
    "label": "Add",
    "title": "Add cards",
    "tip": "Open each seller's page. Rows to add are marked ADD on Cardmarket; you click Cardmarket's own button. KAIKATA sees when the copies reach your cart."
  },
  "verify": {
    "label": "Check",
    "title": "Check cart",
    "tip": "Your cart shows KEEP or REMOVE on every row. Remove the marked rows yourself; the counter here goes down to zero."
  }
};

export const STEP_LABELS = Object.fromEntries(Object.entries(STEP_COPY).map(([id, copy]) => [id, copy.label]));

// The three steps the user sees. Each one holds the internal steps above, in order; those keep
// their ids, because saved panel states and the flow are built on them.
export const STAGES = [
  { id: "cart", label: "Cart", steps: ["cart", "lists"], tip: "What you want: your cart or a Shopping Wizard result, and the wants list that says which copies count." },
  { id: "plan", label: "Plan", steps: ["sync", "plan"], tip: "What to do: KAIKATA looks for better offers and works out the lowest total. Your cart does not change here." },
  { id: "apply", label: "Apply", steps: ["walk", "verify"], tip: "Do it: add what is new, remove what is not needed any more. You pay on Cardmarket, not here." }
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

function captureCount(state) {
  return Array.isArray(state?.candidateSellers) ? state.candidateSellers.length : 0;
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

// The step the app is "at", from state and the active page. pageType: a page type string or the
// object from detectPageType(), optionally with `seller` (sellerFromOffersUrl of the tab URL).
export function deriveStep(state, pageType) {
  if (!hasCart(state)) return "cart";
  const flow = state.panelFlow || {};
  if (!flow.listsAccepted) return "lists";
  if (!flow.syncDone && !flow.syncSkipped) return "sync";
  if (!isPlanCurrent(state)) return "plan";

  const type = pageTypeOf(pageType);
  const adds = addRowsOf(state);
  if (adds.length) {
    // A plan that adds cards stays on the walk, on every page, until the user says the adds are
    // done; only then does the cart check (verify) open.
    return isWalkDone(state) ? "verify" : "walk";
  }
  // A Wizard plan starts outside the cart: Check is where the user learns to put it there.
  if (type === "cart" || state.confirmedPlan.wizard) return "verify";
  return "plan";
}

// The user finished adding the cards of this confirmed plan ("Done adding, check my cart").
export function isWalkDone(state) {
  const plan = state?.confirmedPlan;
  const done = state?.panelFlow?.walkDoneFor;
  return Boolean(plan && ((done && done === walkKeyOf(plan))
    || (plan.addRows?.length && plan.addRows.every((row) => row.addedQuantity >= row.quantity))));
}

// "Done" in Check, for this very plan. Never inferred from the confirmation.
export function isPlanDone(state) {
  const done = state?.panelFlow?.planDoneFor;
  return Boolean(done && isPlanCurrent(state) && done === walkKeyOf(state.confirmedPlan));
}

// Which confirmed plan a "walk done" belongs to: a new confirmation starts the walk again.
export function walkKeyOf(plan) {
  return String(plan?.sessionId || plan?.confirmedAt || "plan");
}

// Whether a step has anything to do at all: a plan without add rows skips the walk.
export function isStepSkipped(stepId, state) {
  return (stepId === "walk" && !addRowsOf(state).length)
    || (stepId === "sync" && state?.panelFlow?.syncSkipped === true && !captureCount(state));
}

// "Skip, plan with the cart only": saved seller stock stays out of the plan.
export function isCartOnly(flow) {
  return flow?.syncSkipped === true && flow.syncDone !== true;
}

// open: the user's explicit choice (a finished step they reopened) or null for the current step.
// An open step later than the current one is not reachable, and neither is a skipped one.
export function resolveOpenStep(current, override, state) {
  if (!override || !STEP_IDS.includes(override)) return current;
  if (STEP_IDS.indexOf(override) > STEP_IDS.indexOf(current)) return current;
  if (isStepSkipped(override, state)) return current;
  return override;
}

// Everything the panel draws: one entry per step, in order.
//   status  "done" | "current" | "upcoming" (upcoming = hidden)
//   skipped the walk when the plan adds nothing (shown as done)
//   open    exactly one entry is open
export function describeSteps(state, pageType, override = null) {
  const current = deriveStep(state, pageType);
  const open = resolveOpenStep(current, override, state);
  const currentIndex = STEP_IDS.indexOf(current);
  return STEP_IDS.map((id, index) => ({
    id,
    label: STEP_LABELS[id],
    status: index < currentIndex ? "done" : index === currentIndex ? "current" : "upcoming",
    skipped: isStepSkipped(id, state) && index < currentIndex,
    open: id === open,
    hidden: index > currentIndex,
    summary: index <= currentIndex ? stepSummary(id, state) : ""
  }));
}

// The step bar, from describeSteps(). A stage is done when all its steps are past.
//   open    holds the step on screen
//   target  what a press on a done stage opens: its last step that was not skipped
export function describeStages(steps) {
  return STAGES.map(({ id, label, tip, steps: ids }) => {
    const own = steps.filter((step) => ids.includes(step.id));
    const status = own.some((step) => step.status === "current") ? "current"
      : own.every((step) => step.status === "done") ? "done" : "upcoming";
    return {
      id, label, tip, status,
      open: own.some((step) => step.open),
      target: status === "done" ? own.findLast((step) => !step.skipped)?.id || null : null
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
  return {
    ...INITIAL_FLOW,
    listsAccepted: data.listsAccepted === true || legacyPast,
    syncSkipped,
    syncDone: data.syncDone === undefined ? syncSkipped || planned : data.syncDone === true,
    walkDoneFor: typeof data.walkDoneFor === "string" ? data.walkDoneFor : "",
    planDoneFor: typeof data.planDoneFor === "string" ? data.planDoneFor : "",
    cartKey: typeof data.flowCartKey === "string" ? data.flowCartKey : "",
    open: STEP_IDS.includes(data.openStep) ? data.openStep : null,
    editable: data.openStep === "cart" && data.listsAccepted !== true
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
    case "finish-sync": // "Prepare buying plan": the plan uses the captured stock
      return { ...base, syncSkipped: false, syncDone: true, open: null, editable: false };
    case "restart-sync": // a new stock check: Stock is open until the user continues again
      return { ...base, syncSkipped: false, syncDone: false, open: null, editable: false };
    case "walk-done":
      return { ...base, walkDoneFor: String(action.walkKey || ""), open: null, editable: false };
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

function cartTotal(state) {
  return (state?.parsed?.sellers || []).reduce((sum, seller) => sum + Number(seller.total || 0), 0);
}

export function stepSummary(stepId, state) {
  const sellers = state?.parsed?.sellers || [];
  switch (stepId) {
    case "cart": {
      if (!sellers.length) return "Cart · not read yet";
      const cards = Array.isArray(state.offerGroups) ? state.offerGroups.length
        : sellers.reduce((sum, seller) => sum + (seller.items?.length || 0), 0);
      return `Cart · ${plural(cards, "card")} · ${plural(sellers.length, "seller")} · ${euro(cartTotal(state))}`;
    }
    case "lists": {
      const quantities = Object.values(state?.desiredQuantityByCard || {}).map(Number).filter((qty) => qty > 0);
      const locked = Object.values(state?.variantPreferences || {}).filter(Boolean).length;
      const copies = quantities.reduce((sum, qty) => sum + qty, 0);
      const parts = [plural(quantities.length, "card"), `${copies} ${copies === 1 ? "copy" : "copies"}`];
      if (locked) parts.push(`${locked} printing${locked === 1 ? "" : "s"} locked`);
      return `Lists · ${parts.join(" · ")}`;
    }
    case "sync": {
      const count = captureCount(state);
      if (!count) return state?.panelFlow?.syncSkipped ? "Seller stock · skipped" : "Seller stock · none loaded";
      if (isCartOnly(state?.panelFlow)) return "Seller stock · not used";
      const offers = Number(state?.candidateStats?.received);
      return `Seller stock · ${plural(count, "seller")}${Number.isFinite(offers) && offers > 0 ? ` · ${plural(offers, "offer")}` : ""}`;
    }
    case "plan": {
      const result = state?.optimizationResult;
      if (!result || state.optimizationStale) return "Plan · not optimized yet";
      const parts = [euro(result.selectedTotal), plural(result.usedSellers?.length || 0, "seller")];
      if (Number(result.savings) > 0.004) parts.push(`saves ${euro(result.savings)}${result.estimated ? " (estimate)" : ""}`);
      if (isPlanCurrent(state)) parts.push("confirmed");
      return `Plan · ${parts.join(" · ")}`;
    }
    case "walk": {
      const adds = addRowsOf(state);
      if (!adds.length) return "Seller walk · nothing to add";
      const cards = adds.reduce((sum, row) => sum + (Number(row.quantity) || 1), 0);
      const added = adds.reduce((sum, row) => sum + (Number(row.addedQuantity) || 0), 0);
      const sellerNames = new Set(adds.map((row) => normalizeSeller(row.sellerName)));
      return `Seller walk · ${added} / ${cards} copies in cart · ${plural(sellerNames.size, "seller")}`;
    }
    case "verify": {
      const cuts = Number(state?.confirmedPlan?.removeCount);
      return Number.isFinite(cuts) && cuts > 0
        ? `Verify · ${plural(cuts, "row")} to remove from your cart`
        : "Verify · check the marks on your cart";
    }
    default:
      return "";
  }
}

// ── confirmed plan summary ─────────────────────────────────────────────────────────────────
// What the panel keeps of the plan stored for the cart tab (cartforgeConfirmedPlanV3): enough
// to place the flow and to list the walk, never the whole plan.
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

// Add rows at one seller (case-insensitive name), for the walk card.
export function walkRowsFor(state, sellerName) {
  const wanted = normalizeSeller(sellerName);
  return addRowsOf(state).filter((row) => normalizeSeller(row.sellerName) === wanted);
}

// What the walk card lists: the open seller's adds when that seller has any, else every seller's.
export function walkRowsToShow(state, sellerName) {
  const own = sellerName ? walkRowsFor(state, sellerName) : [];
  return own.length ? own : addRowsOf(state);
}

// ── the one primary button per open step ───────────────────────────────────────────────────
// Returns { label, action, disabled }; panel-flow performs the action with the app's own
// handlers (it clicks the existing buttons, no logic is duplicated).
export function primaryAction(stepId, state, pageType) {
  const type = pageTypeOf(pageType);
  switch (stepId) {
    case "cart":
      return { label: "Read cart from this page", action: "read-cart", disabled: type !== "cart" };
    case "lists":
      return { label: "Continue to seller stock", action: "accept-lists", disabled: !hasCart(state) };
    case "sync":
      return captureCount(state)
        ? { label: "Prepare buying plan →", action: "finish-sync", disabled: false }
        : { label: "Skip, plan with the cart only", action: "skip-sync", disabled: false };
    case "plan":
      if (!state?.optimizationResult || state.optimizationStale) {
        return { label: state?.optimizationResult ? "Re-optimize your cart" : "Optimize your cart", action: "optimize", disabled: false };
      }
      return state.confirmedPlan && isPlanCurrent(state)
        ? { label: "Open your cart on Cardmarket ↗", action: "open-cart", disabled: false }
        : { label: "Confirm plan", action: "confirm", disabled: false };
    case "walk":
      return { label: "Done adding, check my cart", action: "walk-done", disabled: !addRowsOf(state).length };
    case "verify":
      return { label: "Read cart again", action: "check-cart", disabled: type !== "cart" };
    default:
      return { label: "Continue", action: "none", disabled: true };
  }
}
