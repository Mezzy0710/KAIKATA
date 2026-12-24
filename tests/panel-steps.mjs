// The side panel's step flow (src/panel-steps.mjs): which step is current for every state and
// page type, the one-line summaries, reopening, the primary button, and the stored-plan summary.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createStore, PANEL_STATE_KEY } from "../src/store.mjs?v=20261224h";
import { parseExtractedCartPayload } from "../src/importer.mjs";
import { panelCartSummary, isEditableReopen } from "../src/panel-shell.mjs?v=20261224h";
import { buildOfferGroups } from "../src/offer-groups.mjs";
import {
  STEP_IDS, STEP_COPY, STEP_LABELS,
  STAGES, stageOf, stageNumber, describeStages,
  INITIAL_FLOW,
  deriveStep,
  describeSteps,
  resolveOpenStep,
  isStepSkipped,
  isPlanCurrent,
  isPlanDone,
  reduceFlow,
  flowForCart,
  cartKeyOf,
  stepSummary,
  primaryAction,
  summarizeConfirmedPlan,
  walkRowsFor,
  walkRowsToShow,
  walkKeyOf,
  isWalkDone,
  sellerFromOffersUrl,
  restoreFlow,
  isCartOnly
} from "../src/panel-steps.mjs?v=20261224h";

const shippingData = JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8"));
const styles = await readFile(new URL("../styles.css", import.meta.url), "utf8");
const panelShellSource = await readFile(new URL("../src/panel-shell.mjs", import.meta.url), "utf8");
const panelFlowSource = await readFile(new URL("../src/panel-flow.mjs", import.meta.url), "utf8");
assert.match(panelShellSource, /aria-current/);
assert.match(panelShellSource, /aria-disabled/);
assert.doesNotMatch(panelShellSource + panelFlowSource, /of 6|% 6/);
assert.match(panelFlowSource, /body.disabled/);
assert.match(panelShellSource, /ArrowLeft/);
assert.deepEqual(STEP_IDS.map(id => STEP_LABELS[id]), ['Cart', 'Lists', 'Stock', 'Plan', 'Add', 'Check']);
for (const id of STEP_IDS) for (const field of ['title', 'tip']) assert.ok(STEP_COPY[id][field]);
assert.equal(isStepSkipped('sync', { panelFlow: { syncSkipped: true } }), true);
assert.equal(isStepSkipped('sync', { panelFlow: { syncSkipped: true }, candidateSellers: [{}] }), false);
assert.equal(isStepSkipped('walk', { confirmedPlan: { addRows: [] } }), true);
const cartText = await readFile(new URL("./fixtures/real-cart-2026-12.txt", import.meta.url), "utf8");
const imported = parseExtractedCartPayload(cartText, shippingData);
assert.equal(imported.ok, true);
const parsed = imported.parsed;
const offerGroups = buildOfferGroups(parsed.sellers);

const addRow = (sellerName, cardName, extra = {}) => ({ sellerName, cardName, quantity: 1, condition: "NM", unitPrice: 1.5, ...extra });
const planWithAdds = { sessionId: "s1", selectedTotal: 300, removeCount: 2, addRows: [addRow("Seller02", "Sol Ring"), addRow("Seller02", "Arcane Signet", { quantity: 2 }), addRow("Seller07", "Command Tower")] };
const planWithoutAdds = { sessionId: "s2", selectedTotal: 300, removeCount: 0, addRows: [] };
const result = { selectedTotal: 300, savings: 36.53, usedSellers: new Array(8).fill({}) };

function makeState(overrides = {}) {
  return {
    parsed,
    offerGroups,
    desiredQuantityByCard: {},
    variantPreferences: {},
    candidateSellers: [],
    candidateStats: null,
    optimizationResult: null,
    optimizationStale: false,
    panelFlow: { listsAccepted: false, syncSkipped: false },
    confirmedPlan: null,
    ...overrides
  };
}
const empty = { parsed: { sellers: [] } };
const accepted = { listsAccepted: true, syncSkipped: false, syncDone: true };
const atStock = { listsAccepted: true, syncSkipped: false, syncDone: false };
const captures = [{ sellerName: "Seller02" }];

// ── deriveStep: every step, with the page types that matter ────────────────────────────────
assert.equal(deriveStep(empty, "cart"), "cart");
assert.equal(deriveStep({}, "other"), "cart");
assert.equal(deriveStep(makeState(), "cart"), "lists", "cart read but lists not accepted yet");
assert.equal(deriveStep(makeState(), "other"), "lists", "page type does not matter before a plan exists");
// Captures alone never complete Stock: only the user's click does (live test, 23 Dec 2026).
const captured = names => names.map(sellerName => ({ sellerName, offers: [] }));
for (const [what, candidateSellers] of [
  ["no captures", []],
  ["one captured seller", captured([parsed.sellers[0].sellerName])],
  ["every seller captured", captured(parsed.sellers.map(seller => seller.sellerName))],
  ["captures from other sellers only", captured(["Elsewhere", "Another"])]
]) {
  assert.equal(deriveStep(makeState({ panelFlow: atStock, candidateSellers }), "cart"), "sync", `${what}: Stock stays open`);
  assert.equal(deriveStep(makeState({ panelFlow: { listsAccepted: true }, candidateSellers }), "seller-offers"), "sync", `${what}: no flag saved yet`);
  assert.equal(deriveStep(makeState({ panelFlow: { ...atStock, syncDone: true }, candidateSellers }), "cart"), "plan", `${what}: "Prepare buying plan" opens Plan`);
  assert.equal(deriveStep(makeState({ panelFlow: { ...atStock, syncSkipped: true }, candidateSellers }), "cart"), "plan", `${what}: "Skip" opens Plan`);
}
assert.equal(deriveStep(makeState({ panelFlow: { listsAccepted: true, syncSkipped: true } }), "cart"), "plan", "sync skipped");
assert.equal(deriveStep(makeState({ panelFlow: accepted, candidateSellers: captures }), "other"), "plan", "captures, no plan");
assert.equal(deriveStep(makeState({ panelFlow: accepted, candidateSellers: captures, optimizationResult: result }), "cart"), "plan", "optimized but not confirmed");

const confirmed = (plan, extra = {}) => makeState({ panelFlow: accepted, candidateSellers: captures, optimizationResult: result, confirmedPlan: plan, ...extra });
// A plan with add rows stays on the walk on every page until the adds are marked done.
assert.equal(deriveStep(confirmed(planWithAdds), "cart"), "walk", "adds pending, cart page: still the walk");
assert.equal(deriveStep(confirmed(planWithAdds), "other"), "walk", "adds pending, other page");
assert.equal(deriveStep(confirmed(planWithAdds), "seller-offers"), "walk", "confirmed plan with add rows, seller offers page");
assert.equal(deriveStep(confirmed(planWithAdds), { type: "seller-offers", seller: "seller07" }), "walk", "that seller has add rows (case-insensitive)");
assert.equal(deriveStep(confirmed(planWithAdds), { type: "seller-offers", seller: "seller09" }), "walk", "a seller with nothing to add: the walk lists the others");
const walked = (plan, key = walkKeyOf(plan)) => confirmed(plan, { panelFlow: { ...accepted, walkDoneFor: key } });
assert.equal(deriveStep(walked(planWithAdds), "cart"), "verify", "adds done: verify");
assert.equal(deriveStep(walked(planWithAdds), "other"), "verify", "adds done, any page: verify");
assert.equal(deriveStep(walked(planWithAdds, "an-older-plan"), "cart"), "walk", "a walk done for another plan does not count");
assert.equal(isWalkDone(walked(planWithAdds)), true);
const partialAdds = { ...planWithAdds, addRows: planWithAdds.addRows.map((row) => ({ ...row, addedQuantity: row.quantity - 1 })) };
const completeAdds = { ...planWithAdds, addRows: planWithAdds.addRows.map((row) => ({ ...row, addedQuantity: row.quantity })) };
assert.equal(deriveStep(confirmed(partialAdds), "cart"), "walk", "partial additions stay on the walk");
assert.equal(deriveStep(confirmed(completeAdds), "cart"), "verify", "all confirmed copies advance to Verify");
assert.equal(stepSummary("walk", confirmed(completeAdds)), "Seller walk · 4 / 4 copies in cart · 2 sellers");
assert.equal(reduceFlow(accepted, { type: "walk-done", walkKey: "s1" }).walkDoneFor, "s1");
assert.equal(deriveStep(confirmed(planWithoutAdds), "other"), "plan", "confirmed plan without adds, some other page");
assert.equal(deriveStep(confirmed(planWithAdds), "wizard"), "walk");

// A plan without add rows skips the walk, whatever the page.
assert.equal(deriveStep(confirmed(planWithoutAdds), "seller-offers"), "plan");
assert.equal(deriveStep(confirmed(planWithoutAdds), "cart"), "verify");
assert.equal(isStepSkipped("walk", confirmed(planWithoutAdds)), true);
// A Wizard plan is not in the cart yet: Check opens on any page, and after the adds.
for (const page of ["other", "wizard", "seller-offers", "cart"]) {
  assert.equal(deriveStep(confirmed({ ...planWithoutAdds, wizard: true }), page), "verify", `Wizard plan without adds, ${page}`);
  assert.equal(deriveStep(confirmed({ ...planWithAdds, wizard: true }), page), "walk", `Wizard plan with adds, ${page}`);
  assert.equal(deriveStep(walked({ ...planWithAdds, wizard: true }), page), "verify", `Wizard plan, adds done, ${page}`);
}
// "Done" counts for the plan it was given for, and survives a reload.
{
  const finished = reduceFlow(accepted, { type: "plan-done", walkKey: walkKeyOf(planWithoutAdds) });
  assert.equal(isPlanDone(confirmed(planWithoutAdds, { panelFlow: finished })), true);
  assert.equal(isPlanDone(confirmed(planWithAdds, { panelFlow: finished })), false, "another confirmed plan");
  assert.equal(isPlanDone(confirmed(planWithoutAdds, { panelFlow: finished, optimizationStale: true })), false);
  assert.equal(isPlanDone(confirmed(planWithoutAdds)), false, "a confirmed plan alone is not done");
  assert.equal(restoreFlow({ planDoneFor: finished.planDoneFor }).planDoneFor, finished.planDoneFor);
  assert.equal(restoreFlow({}).planDoneFor, "", "an older save");
}
assert.equal(summarizeConfirmedPlan({ plan: { source: "wizard-capture", rows: [] } }).wizard, true);
assert.equal(summarizeConfirmedPlan({ plan: { source: "", rows: [] } }).wizard, false);
assert.equal(isStepSkipped("walk", confirmed(planWithAdds)), false);
assert.equal(isStepSkipped("plan", confirmed(planWithoutAdds)), false);

// A stored plan only counts while it is the plan on screen.
assert.equal(deriveStep(confirmed(planWithAdds, { optimizationStale: true }), "cart"), "plan", "inputs changed: plan needs a new run");
assert.equal(deriveStep(confirmed(planWithAdds, { optimizationResult: { ...result, selectedTotal: 280 } }), "cart"), "plan", "re-optimized to another total");
assert.equal(deriveStep(confirmed(planWithAdds, { optimizationResult: { ...result, selectedTotal: 300.001 } }), "cart"), "walk", "same total: the plan still counts");
assert.equal(deriveStep(confirmed(planWithAdds, { optimizationResult: null }), "cart"), "plan", "no optimization on screen (quantities changed, or a reload before it is recomputed)");
assert.equal(isPlanCurrent(makeState({ confirmedPlan: null })), false);

// The flow can only ever go back to a step it has been through.
{
  const state = confirmed(planWithAdds);
  assert.equal(resolveOpenStep("verify", "lists", state), "lists");
  assert.equal(resolveOpenStep("verify", null, state), "verify");
  assert.equal(resolveOpenStep("lists", "verify", makeState()), "lists", "an upcoming step cannot be opened");
  assert.equal(resolveOpenStep("verify", "walk", confirmed(planWithoutAdds)), "verify", "a skipped step cannot be opened");
  assert.equal(resolveOpenStep("verify", "nonsense", state), "verify");
}

// ── describeSteps: exactly one open step, finished ones summarized, upcoming ones hidden ───
{
  const steps = describeSteps(makeState(), "cart");
  assert.deepEqual(steps.map((step) => step.id), STEP_IDS);
  assert.deepEqual(steps.map((step) => step.status), ["done", "current", "upcoming", "upcoming", "upcoming", "upcoming"]);
  assert.deepEqual(steps.map((step) => step.hidden), [false, false, true, true, true, true]);
  assert.equal(steps.filter((step) => step.open).length, 1);
  assert.equal(steps.find((step) => step.open).id, "lists");
  assert.equal(steps[2].summary, "", "no summary for a step that is not reached");

  const late = describeSteps(confirmed(planWithoutAdds), "cart");
  assert.equal(late.filter((step) => step.open).length, 1);
  assert.equal(late.find((step) => step.open).id, "verify");
  assert.equal(late.find((step) => step.id === "walk").skipped, true);
  assert.equal(late.filter((step) => step.hidden).length, 0);

  // Reopening a finished step: still exactly one open, nothing else changes.
  const reopened = describeSteps(walked(planWithAdds), "cart", "lists");
  assert.equal(reopened.filter((step) => step.open).length, 1);
  assert.equal(reopened.find((step) => step.open).id, "lists");
  assert.equal(reopened.find((step) => step.id === "verify").status, "current");
}

// ── panel step labels and scoped density ───────────────────────────────────────────────────
{
  const stages = [
    ["Cart", {}, "other"],
    ["Lists", makeState(), "cart"],
    ["Stock", makeState({ panelFlow: { listsAccepted: true } }), "cart"],
    ["Plan", makeState({ panelFlow: { listsAccepted: true, syncDone: true }, candidateSellers: [{ sellerName: "Seller" }] }), "cart"],
    ["Add", confirmed(planWithAdds), "cart"],
    ["Check", confirmed(planWithoutAdds), "cart"]
  ];
  for (const [label, state, pageType] of stages) {
    const steps = describeSteps(state, pageType);
    assert.equal(steps.find((step) => step.status === "current")?.label.replace("Seller stock", "Stock").replace("Seller walk", "Walk"), label);
  }
  assert.match(panelShellSource, /dataset.status/);
  assert.match(panelShellSource, /stage.label/);

  const densityStart = styles.indexOf("/* Compact density belongs to the packaged side panel only.");
  assert.notEqual(densityStart, -1, "panel density block exists");
  const densityEnd = styles.indexOf("/* E9 watchlist:", densityStart);
  const densityCss = styles.slice(densityStart, densityEnd).replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...densityCss.matchAll(/([^{}]+)\{/g)].map((match) => match[1].trim());
  assert.ok(selectors.length > 10, "panel density rules are present");
  for (const selectorList of selectors) {
    assert.match(selectorList, /^\.surface-panel\b/, `density selector must be panel-scoped: ${selectorList}`);
    let depth = 0;
    let start = 0;
    for (let index = 0; index <= selectorList.length; index += 1) {
      if (selectorList[index] === "(") depth += 1;
      if (selectorList[index] === ")") depth -= 1;
      if ((selectorList[index] === "," && depth === 0) || index === selectorList.length) {
        assert.match(selectorList.slice(start, index).trim(), /^\.surface-panel\b/, `every grouped selector must be panel-scoped: ${selectorList}`);
        start = index + 1;
      }
    }
  }
  assert.match(densityCss, /--panel-type-body:\s*13px/);
  assert.match(densityCss, /--panel-type-secondary:\s*12px/);
  assert.match(densityCss, /--panel-type-smallest:\s*12px/);
  assert.match(densityCss, /--panel-button-height:\s*32px/);
  assert.match(densityCss, /--panel-primary-height:\s*36px/);
  assert.doesNotMatch(densityCss, /font-size:\s*(?:0\.|[1-9]\d?px)/, "no fixed undersized type values");
}

// ── reopen leaves derived data unchanged ───────────────────────────────────────────────────
{
  const state = confirmed(planWithAdds, { desiredQuantityByCard: { a: 2, b: 1 }, variantPreferences: { a: "v1" } });
  const before = JSON.stringify(state);
  const stepBefore = deriveStep(state, "cart");
  let flow = reduceFlow(INITIAL_FLOW, { type: "reopen", step: "sync" });
  assert.equal(flow.open, "sync");
  flow = reduceFlow(flow, { type: "reopen", step: "lists" });
  assert.equal(flow.open, "lists");
  assert.equal(JSON.stringify(state), before, "state untouched");
  assert.equal(deriveStep(state, "cart"), stepBefore, "derived step untouched");
  assert.equal(describeSteps(state, "cart", flow.open).find((step) => step.open).id, "lists");

  // Going forward again keeps the flags and the plan; only the open choice is released.
  const accepted2 = reduceFlow({ listsAccepted: true, syncSkipped: false, cartKey: "k1", open: "lists" }, { type: "accept-lists" });
  assert.deepEqual(accepted2, { listsAccepted: true, syncSkipped: false, syncDone: false, walkDoneFor: "", planDoneFor: "", cartKey: "k1", open: null, editable: false });
  assert.equal(reduceFlow(INITIAL_FLOW, { type: "accept-lists", cartKey: "k2" }).cartKey, "k2");
  const skipped = reduceFlow({ listsAccepted: true, syncSkipped: false, cartKey: "k1", open: "sync" }, { type: "skip-sync" });
  assert.deepEqual(skipped, { listsAccepted: true, syncSkipped: true, syncDone: false, walkDoneFor: "", planDoneFor: "", cartKey: "k1", open: null, editable: false });
  assert.deepEqual(reduceFlow(skipped, { type: "close-reopened" }), skipped);
  assert.deepEqual(reduceFlow(skipped, { type: "reset" }), INITIAL_FLOW);
  // "Prepare buying plan" uses the stock, "Skip" plans with the cart only, a new check reopens Stock.
  const prepared = reduceFlow({ ...skipped, open: "sync", editable: true }, { type: "finish-sync" });
  assert.deepEqual(prepared, { ...skipped, syncSkipped: false, syncDone: true });
  assert.equal(isCartOnly(skipped), true);
  assert.equal(isCartOnly(prepared), false);
  assert.equal(isCartOnly(reduceFlow(prepared, { type: "skip-sync" })), true);
  const rechecking = reduceFlow({ ...prepared, open: "sync", editable: true }, { type: "restart-sync" });
  assert.deepEqual(rechecking, { ...skipped, syncSkipped: false, syncDone: false });
  assert.equal(deriveStep(makeState({ panelFlow: rechecking, candidateSellers: captures }), "cart"), "sync", "a reload during a new check returns to Stock");
  assert.deepEqual(reduceFlow(null, { type: "unknown" }), INITIAL_FLOW);
  assert.equal(reduceFlow(INITIAL_FLOW, { type: "reopen", step: "bogus" }).open, null);
  assert.ok(Object.isFrozen(INITIAL_FLOW), "the initial flow is never mutated");
}

// ── a different cart starts the flow again ────────────────────────────────────────────────
{
  const flow = { listsAccepted: true, syncSkipped: true, syncDone: false, walkDoneFor: "", planDoneFor: "", cartKey: "k1", open: "lists", editable: false };
  assert.deepEqual(flowForCart(flow, "k1"), flow, "same cart: untouched");
  assert.deepEqual(flowForCart(flow, "k2"), INITIAL_FLOW, "another cart");
  assert.deepEqual(flowForCart(flow, ""), INITIAL_FLOW, "cart cleared");
  assert.deepEqual(flowForCart(INITIAL_FLOW, "k1"), INITIAL_FLOW);
  assert.deepEqual(flowForCart({ listsAccepted: true, open: null }, "k1").listsAccepted, true, "flags without a key are kept (restored before the key is known)");
  assert.deepEqual(flowForCart({ ...INITIAL_FLOW, syncDone: true }, ""), INITIAL_FLOW, "Stock done belongs to its cart");
  assert.equal(cartKeyOf(""), "");
  assert.equal(cartKeyOf("abc"), cartKeyOf("abc"));
  assert.notEqual(cartKeyOf("abc"), cartKeyOf("abd"));
}

// ── restoring a saved flow ────────────────────────────────────────────────────────────────
{
  const flowAt = (data, extra) => deriveStep(makeState({ panelFlow: restoreFlow(data), candidateSellers: captures, ...extra }), "cart");
  assert.equal(flowAt({ listsAccepted: true, syncSkipped: false, syncDone: false }), "sync", "reload during or after a run: Stock");
  assert.equal(flowAt({ listsAccepted: true, syncSkipped: false, syncDone: false, wasOptimized: true }), "sync", "a new check after an older plan: Stock");
  assert.equal(flowAt({ listsAccepted: true, syncSkipped: false, syncDone: true }), "plan");
  // Saves from before syncDone.
  assert.equal(flowAt({ listsAccepted: true, syncSkipped: false }), "sync", "old save that never planned: the old capture completes nothing");
  assert.equal(flowAt({ listsAccepted: true, syncSkipped: false, wasOptimized: true }, { optimizationResult: result, confirmedPlan: planWithAdds }), "walk", "an old confirmed plan keeps working");
  assert.equal(flowAt({ wasOptimized: true }), "plan", "a save from before the step flow");
  assert.equal(isCartOnly(restoreFlow({ listsAccepted: true, syncSkipped: true })), false, "the old Continue button also set syncSkipped and used the stock");
  assert.equal(isCartOnly(restoreFlow({ listsAccepted: true, syncSkipped: true, syncDone: false })), true);
  assert.deepEqual(restoreFlow({}), INITIAL_FLOW);
  assert.deepEqual(restoreFlow({ openStep: "cart", listsAccepted: false, flowCartKey: "k", walkDoneFor: "w" }), { ...INITIAL_FLOW, open: "cart", editable: true, cartKey: "k", walkDoneFor: "w" });
}

// Editable reopening is UI-only, opt-in and transient; segments keep the default read-only mode.
{
  const base = { ...INITIAL_FLOW, listsAccepted: true, syncSkipped: true, cartKey: 'k1' };
  const editable = reduceFlow(base, { type: 'reopen', step: 'lists', editable: true });
  assert.deepEqual(editable, { ...base, open: 'lists', editable: true });
  assert.equal(deriveStep(makeState({ panelFlow: editable }), 'cart'), 'plan');
  assert.equal(isEditableReopen(makeState({ panelFlow: editable })), true);
  assert.equal(isEditableReopen(confirmed(planWithoutAdds, { panelFlow: editable })), false, 'a current plan always locks reopening');
  assert.equal(reduceFlow(editable, { type: 'reopen', step: 'cart' }).editable, false, 'segment navigation is read-only');
  for (const type of ['close-reopened', 'accept-lists', 'skip-sync', 'finish-sync', 'restart-sync', 'walk-done', 'page-type-change', 'reset']) {
    const next = reduceFlow(editable, { type });
    assert.equal(next.editable, false, type);
    assert.equal(next.open, null, type);
  }
  assert.deepEqual(flowForCart(editable, 'k2'), INITIAL_FLOW);
  assert.deepEqual(flowForCart(editable, ''), INITIAL_FLOW);
  assert.deepEqual(flowForCart({ ...INITIAL_FLOW, open: 'cart', editable: true }, ''), INITIAL_FLOW);
}
assert.doesNotMatch(JSON.stringify(STEP_COPY), /cheaper copies/i);
async function checkCopy(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
    if (entry.isDirectory()) await checkCopy(file);
    else assert.doesNotMatch(await readFile(file, 'utf8'), /cheaper copies/i, file.pathname);
  }
}
await checkCopy(new URL('../src/', import.meta.url));
for (const name of ['../index.html', '../prototypes/side-panel-2.9.0.html']) {
  assert.doesNotMatch(await readFile(new URL(name, import.meta.url), 'utf8'), /cheaper copies/i, name);
}
assert.match(styles, /body\.surface-panel\s*\{\s*transition:\s*none\s*}/);

// ── three stages over the six steps ────────────────────────────────────────────────────────
assert.deepEqual(STEP_IDS.map(stageOf), ["cart", "cart", "plan", "plan", "apply", "apply"]);
assert.deepEqual(STEP_IDS.map(stageNumber), [1, 1, 2, 2, 3, 3]);
assert.deepEqual(STAGES.flatMap((stage) => stage.steps), STEP_IDS, "every step once, in order");
assert.deepEqual(STAGES.map((stage) => stage.label), ["Cart", "Plan", "Apply"]);
{
  const skipped = { listsAccepted: true, syncSkipped: true, syncDone: false };
  const bar = (state, page = "cart", open = null) => describeStages(describeSteps(state, page, open)).map((stage) => `${stage.status}${stage.open ? "*" : ""}${stage.target ? `>${stage.target}` : ""}`);
  for (const [step, state, expected] of [
    ["cart", empty, ["current*", "upcoming", "upcoming"]],
    ["lists", makeState(), ["current*", "upcoming", "upcoming"]],
    ["sync", makeState({ panelFlow: atStock }), ["done>lists", "current*", "upcoming"]],
    ["plan", makeState({ panelFlow: accepted }), ["done>lists", "current*", "upcoming"]],
    ["plan", makeState({ panelFlow: skipped }), ["done>lists", "current*", "upcoming"]],
    ["walk", confirmed(planWithAdds), ["done>lists", "done>plan", "current*"]],
    ["walk", confirmed(planWithAdds, { panelFlow: skipped, candidateSellers: [] }), ["done>lists", "done>plan", "current*"]],
    ["verify", confirmed(planWithoutAdds), ["done>lists", "done>plan", "current*"]] // the walk is skipped
  ]) {
    assert.equal(deriveStep(state, "cart"), step);
    assert.deepEqual(bar(state), expected, step);
  }
  // Looking back moves the open mark only: what is done stays done.
  assert.deepEqual(bar(confirmed(planWithAdds), "cart", "lists"), ["done*>lists", "done>plan", "current"]);
  assert.deepEqual(bar(confirmed(planWithAdds), "cart", "sync"), ["done>lists", "done*>plan", "current"]);
  assert.deepEqual(bar(makeState(), "cart", "cart"), ["current*", "upcoming", "upcoming"], "an earlier screen of the current stage");
}

// ── a panel state saved by 2.9.0 opens at the same place ───────────────────────────────────
{
  const base = { cartText: "CARTFORGE_CART={}", cartReadAt: 1797854400000, desiredQuantityByCard: {}, variantPreferences: {}, inputSource: "extension", lastImportedFingerprint: "f",
    cardmarketCartUrl: "https://www.cardmarket.com/en/Magic/ShoppingCart", showManualFallback: false, wasOptimized: false, openStep: "", listsAccepted: false, syncSkipped: false,
    syncDone: false, walkDoneFor: "", planDoneFor: "", flowCartKey: "c1x-10", wantsApplied: null };
  const past = { ...base, listsAccepted: true, syncDone: true, wasOptimized: true };
  for (const [what, saved, plan, step, stage, open = step] of [
    ["cart read, still open", { ...base, openStep: "cart" }, null, "lists", 1, "cart"],
    ["lists", base, null, "lists", 1],
    ["stock", { ...base, listsAccepted: true }, null, "sync", 2],
    ["plan", past, null, "plan", 2],
    ["plan without stock", { ...past, syncDone: false, syncSkipped: true }, null, "plan", 2],
    ["add", past, planWithAdds, "walk", 3],
    ["add, looking at the plan", { ...past, openStep: "plan" }, planWithAdds, "walk", 3, "plan"],
    ["check", { ...past, walkDoneFor: "s1" }, planWithAdds, "verify", 3],
    ["done", { ...past, walkDoneFor: "s1", planDoneFor: "s1" }, planWithAdds, "verify", 3]
  ]) {
    const data = { [PANEL_STATE_KEY]: { schemaVersion: 1, savedAt: "2026-12-24T10:00:00.000Z", state: saved } };
    const store = createStore({ storage: { get: async (key) => ({ [key]: data[key] }), set: async () => assert.fail("loading writes nothing"), remove: async () => assert.fail("loading removes nothing") } });
    const loaded = (await store.loadPanelState()).state, flow = restoreFlow(loaded);
    assert.deepEqual(loaded, saved, what);
    assert.deepEqual([flow.listsAccepted, flow.syncSkipped, flow.syncDone, flow.walkDoneFor, flow.planDoneFor, flow.cartKey, flow.open || ""],
      [saved.listsAccepted, saved.syncSkipped, saved.syncDone, saved.walkDoneFor, saved.planDoneFor, saved.flowCartKey, saved.openStep], what);
    const state = confirmed(plan, { panelFlow: flow, candidateSellers: saved.syncSkipped ? [] : captures, optimizationResult: saved.wasOptimized ? result : null });
    assert.equal(deriveStep(state, "cart"), step, what);
    assert.equal(stageNumber(step), stage, what);
    assert.equal(describeSteps(state, "cart", flow.open).find((one) => one.open).id, open, what);
    assert.equal(isPlanCurrent(state), Boolean(plan), `${what}: the confirmed plan`);
    assert.equal(isPlanDone(state), what === "done", what);
  }
}

// ── stepSummary ────────────────────────────────────────────────────────────────────────────
{
  const cartLine = stepSummary("cart", makeState());
  assert.equal(cartLine, `Cart · ${offerGroups.length} cards · 10 sellers · €336.53`, "2026-12 cart acceptance summary");
  assert.match(cartLine, /^Cart · \d+ cards · 10 sellers · €336\.53$/);
  assert.equal(panelCartSummary(makeState()), `Cart · ${offerGroups.length} cards · 30 copies · 10 sellers · €336.53`);
  assert.equal(panelCartSummary({ parsed: { sellers: [{ total: 1, items: [{ quantity: 1 }] }] } }), 'Cart · 1 card · 1 copy · 1 seller · €1.00');
  assert.equal(panelCartSummary(empty), 'Cart · not read yet');
  assert.equal(stepSummary("cart", empty), "Cart · not read yet");
  assert.equal(stepSummary("cart", { parsed: { sellers: [{ total: 1, items: [{}, {}] }] } }), "Cart · 2 cards · 1 seller · €1.00", "falls back to rows without offer groups");

  assert.equal(stepSummary("lists", makeState({ desiredQuantityByCard: { a: 2, b: 1, c: 0 }, variantPreferences: { a: "x", b: "" } })), "Lists · 2 cards · 3 copies · 1 printing locked");
  assert.equal(stepSummary("lists", makeState({ desiredQuantityByCard: { a: 1 } })), "Lists · 1 card · 1 copy");

  assert.equal(stepSummary("sync", makeState()), "Seller stock · none loaded");
  assert.equal(stepSummary("sync", makeState({ panelFlow: { listsAccepted: true, syncSkipped: true } })), "Seller stock · skipped");
  assert.equal(stepSummary("sync", makeState({ candidateSellers: [{}, {}], candidateStats: { received: 1480 } })), "Seller stock · 2 sellers · 1480 offers");
  assert.equal(stepSummary("sync", makeState({ candidateSellers: [{}] })), "Seller stock · 1 seller");
  assert.equal(stepSummary("sync", makeState({ candidateSellers: [{}], panelFlow: { listsAccepted: true, syncSkipped: true } })), "Seller stock · not used");

  assert.equal(stepSummary("plan", makeState()), "Plan · not optimized yet");
  assert.equal(stepSummary("plan", makeState({ optimizationResult: result, optimizationStale: true })), "Plan · not optimized yet");
  assert.equal(stepSummary("plan", makeState({ optimizationResult: result })), "Plan · €300.00 · 8 sellers · saves €36.53");
  assert.equal(stepSummary("plan", makeState({ optimizationResult: result, confirmedPlan: planWithAdds })), "Plan · €300.00 · 8 sellers · saves €36.53 · confirmed");

  assert.equal(stepSummary("walk", confirmed(planWithAdds)), "Seller walk · 0 / 4 copies in cart · 2 sellers");
  assert.equal(stepSummary("walk", confirmed(planWithoutAdds)), "Seller walk · nothing to add");
  assert.equal(stepSummary("verify", confirmed(planWithAdds)), "Verify · 2 rows to remove from your cart");
  assert.equal(stepSummary("verify", confirmed(planWithoutAdds)), "Verify · check the marks on your cart");
  assert.equal(stepSummary("nonsense", makeState()), "");
}

// ── primary button: one per step ───────────────────────────────────────────────────────────
{
  assert.deepEqual(primaryAction("cart", empty, "cart"), { label: "Read cart from this page", action: "read-cart", disabled: false });
  assert.equal(primaryAction("cart", empty, "other").disabled, true);
  assert.equal(primaryAction("lists", makeState(), "cart").action, "accept-lists");
  assert.deepEqual(primaryAction("sync", makeState(), "cart"), { label: "Skip, plan with the cart only", action: "skip-sync", disabled: false });
  assert.deepEqual(primaryAction("sync", makeState({ candidateSellers: captures }), "cart"), { label: "Prepare buying plan →", action: "finish-sync", disabled: false });
  assert.equal(primaryAction("plan", makeState(), "cart").label, "Optimize your cart");
  assert.equal(primaryAction("plan", makeState({ optimizationResult: result, optimizationStale: true }), "cart").label, "Re-optimize your cart");
  assert.deepEqual(primaryAction("plan", makeState({ optimizationResult: result }), "cart"), { label: "Confirm plan", action: "confirm", disabled: false });
  assert.equal(primaryAction("plan", confirmed(planWithAdds), "other").label, "Open your cart on Cardmarket ↗");
  assert.deepEqual(primaryAction("walk", confirmed(planWithAdds), "seller-offers"), { label: "Done adding, check my cart", action: "walk-done", disabled: false });
  assert.equal(primaryAction("walk", confirmed(planWithoutAdds), "cart").disabled, true);
  assert.deepEqual(primaryAction("verify", confirmed(planWithAdds), "cart"), { label: "Read cart again", action: "check-cart", disabled: false });
  assert.equal(primaryAction("verify", confirmed(planWithAdds), "other").disabled, true);
}

// ── the stored plan → panel summary ────────────────────────────────────────────────────────
{
  const envelope = {
    storedAt: "2026-12-19T10:00:00.000Z",
    expiresAt: "2026-12-20T10:00:00.000Z",
    plan: {
      schemaVersion: 2,
      optimizationSessionId: "sess-1",
      cartFingerprint: "sha256:abc",
      confirmedAt: "2026-12-19T10:00:00.000Z",
      totals: { selectedTotal: 211.69 },
      rows: [
        { decision: "selected", quantity: 1, cardName: "Keep" },
        { decision: "rejected", quantity: 2, cardName: "Cut" },
        { decision: "rejected", quantity: 0, cardName: "Nothing" },
        { decision: "add", sellerDisplayName: "Seller02", cardName: "Sol Ring", addQuantity: 2, selectedQuantity: 2, condition: "NM", unitPrice: 1.5, articleId: "123", wantsListId: "9" }
      ]
    }
  };
  const now = Date.parse("2026-12-19T12:00:00.000Z");
  const summary = summarizeConfirmedPlan(envelope, { now });
  assert.equal(summary.sessionId, "sess-1");
  assert.equal(summary.cartFingerprint, "sha256:abc");
  assert.equal(summary.selectedTotal, 211.69);
  assert.equal(summary.removeCount, 1);
  assert.deepEqual(summary.addRows, [{ sellerName: "Seller02", cardName: "Sol Ring", quantity: 2, condition: "NM", language: "", unitPrice: 1.5, foil: false, articleId: "123", productId: "", addedQuantity: 0, wantsListId: "9" }]);
  assert.equal(summarizeConfirmedPlan(envelope, { now, progress: { sessionId: "sess-1", quantities: { "123": 1 } } }).addRows[0].addedQuantity, 1);
  assert.equal(summarizeConfirmedPlan(envelope, { now, progress: { sessionId: "other", quantities: { "123": 2 } } }).addRows[0].addedQuantity, 0);
  assert.equal(summarizeConfirmedPlan(envelope, { now: Date.parse("2026-12-21T00:00:00.000Z") }), null, "expired plan");
  assert.equal(summarizeConfirmedPlan(null), null);
  assert.equal(summarizeConfirmedPlan({ plan: { rows: "no" } }), null);
  assert.ok(Number.isNaN(summarizeConfirmedPlan({ plan: { rows: [], totals: {} } }).selectedTotal), "no total: never compared");
  assert.equal(isPlanCurrent(makeState({ confirmedPlan: summarizeConfirmedPlan({ plan: { rows: [], totals: {} } }), optimizationResult: result })), true, "unknown total is trusted");

  assert.deepEqual(walkRowsFor(confirmed(planWithAdds), "seller02").map((row) => row.cardName), ["Sol Ring", "Arcane Signet"]);
  assert.deepEqual(walkRowsToShow(confirmed(planWithAdds), "seller02").map((row) => row.cardName), ["Sol Ring", "Arcane Signet"]);
  assert.equal(walkRowsToShow(confirmed(planWithAdds), "seller09").length, 3, "a seller with nothing to add: every seller's adds");
  assert.equal(walkRowsToShow(confirmed(planWithAdds), "").length, 3);
  assert.deepEqual(walkRowsFor(confirmed(planWithAdds), "nobody"), []);
}

// ── seller from the offers URL ─────────────────────────────────────────────────────────────
assert.equal(sellerFromOffersUrl("https://www.cardmarket.com/en/Magic/Users/Some%20Seller/Offers/Singles?idWantslist=1"), "some seller");
assert.equal(sellerFromOffersUrl("https://www.cardmarket.com/en/Magic/Users/SellerX/Offers/Singles"), "sellerx");
assert.equal(sellerFromOffersUrl("https://www.cardmarket.com/en/Magic/ShoppingCart"), "");
assert.equal(sellerFromOffersUrl("https://www.cardmarket.com/en/Magic/Users/SellerX"), "");
assert.equal(sellerFromOffersUrl("not a url"), "");

console.log("panel-steps: all checks passed");
