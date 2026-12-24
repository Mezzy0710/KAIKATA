# 03 Plan screen with the seller check
Model: Opus, because two steps with separate states become one and two figures must be corrected. Branch: `claude/three-step-plan`.

## Context
Read `README.md` in this folder, `spec.md` section 5 and the Plan screen of the prototype. Today `sync` is `src/panel-step-stock.mjs` (`createStockStep`, `stockStepModel`, `reduceStockRun`, `createStockComparer`) and `plan` is `src/panel-step-plan.mjs` (`planStepModel`, `drawPlanStep`). `preparePlan` in `src/panel-flow.mjs` calculates the plan. `finish-sync`, `skip-sync` and `restart-sync` in `reduceFlow` decide whether stock is used (`isCartOnly`). `result.sellerCosts[]` has `shippingValue`, `shippingEstimated`, `trusteeFeeValue` and `totalCost` per seller of the plan.

**Known errors:**
1. The Stock step says "8 of 9 sellers" while the plan says "5 of 20", because the plan also counts saved stock of sellers outside the cart.
2. A newer Wizard result that holds an article with fewer copies than planned gives no warning (`unshownCopies` in `src/wizard-results.mjs`).
3. A saving that depends on copies in `result.unshownCopies` is shown as certain, in green.

## Task
1. Write failing tests for the three errors, then correct them. One count covers all sellers whose stock is used; stock from an earlier check shows its age.
2. Build the Plan screen in the order of spec section 5, without "Price against shipments", "Your own choices", "Could save a shipment", "Swap", "Keep" and the differences to the plan's price. Prompt 04 adds those. Leave out their places; no empty boxes or disabled buttons.
3. Before the check the screen shows the cart as it is, with "Look for better offers" and "Skip, take it as it is". The estimate of the time comes from the existing stock plan.
4. "Look for better offers" starts the check. When it ends or is stopped, the plan appears by itself with what was read; there is no "Prepare buying plan" press any more. Calculate during the check only if it does not slow the check down; otherwise once at the end.
5. An opened seller shows "In your plan", then the other offers with price and the existing reason why they are not used.
6. Keep every warning and block of today: unresolved country or shipping (its form stays reachable), incomplete plan, copies possibly sold, stock older than 24 hours.
7. Remove `sync` from `STEP_IDS`; keep `syncDone` and `syncSkipped` as facts about the plan. A saved `openStep: "sync"` opens Plan. A reload during a check opens Plan and follows the running check.
8. "Use this plan" does what confirming does today.

## Constraints
- One run at a time, the 40-page limit, the pauses, stop rules and lock of the check stay unchanged.
- The optimizer and `mergeCandidateOffers` stay unchanged.
- "Skip" keeps saved stock out of the plan, as today.
- All rules in `README.md`.

## Files
`src/panel-step-plan.mjs`, `src/panel-step-stock.mjs`, `src/panel-step-views.mjs`, `src/panel-steps.mjs`, `src/panel-flow.mjs`, `src/panel-shell.mjs`, `src/wizard-results.mjs` (error 2 only), `styles.css`, `index.html`, tests. If a module comes near 800 lines, give the opened seller its own module.

## Acceptance Criteria
- The totals of all seller rows add up to the key number, to the cent, on the December cart and Wizard fixtures.
- Shipping is centered in one column at 360 and 420 px and is that of the planned cards.
- From "Make a plan" to a plan with stock it takes one press and the waiting time.
- Stopping after 5 of 13 sellers shows a plan with those 5 and offers to read the rest.
- A saving that depends on uncertain copies is not green and names the reason.

## Tests
- `tests/panel-step-stock.mjs` and `tests/panel-plan-add-check.mjs`: before, during, stopped and finished check; HTTP 429; partly read seller; sellers outside the cart; sum of the rows.
- `tests/panel-steps.mjs`: derivation without `sync`; old saves with every combination of `syncDone` and `syncSkipped`.
- `tests/wizard-results-evidence.mjs`: error 2.
- `scripts/panel-e2e.cjs`: cart → check → plan → reload → same plan.
