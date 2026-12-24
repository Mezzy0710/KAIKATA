# 02 Cart screen
Model: Sonnet, because this is one clearly described screen without new calculations. Branch: `claude/three-step-cart`.

## Context
Read `README.md` in this folder, `spec.md` section 4 and the Cart screen of the prototype. Today Cart and Lists are two steps with their own models: `cartStepModel` in `src/panel-step-cart.mjs` and `listsStepModel` in `src/panel-step-lists.mjs`, fed by `createStepViews` in `src/panel-step-views.mjs`. Accepting the list sets `listsAccepted`. `src/wizard-list-match.mjs` finds the wants list of a Wizard result. `state.wizardResults` holds the results that were read.

**Known error:** `cartTotal` in `src/panel-steps.mjs` adds the sellers' totals. A Wizard result has no trustee fee, so Cart shows less than the "now" the plan compares with (`estimateCurrentTotal` with `withEstimatedTrustee`, `src/seller-cost.mjs`). On the December Wizard fixture: €336.28 against €337.17.

## Task
1. First write a failing test for that error. Then use one total for the Cart screen, the summary and the plan before any stock is read, with the estimate mark.
2. Build one Cart screen from both models, as in the prototype: source, key number, Wizard results, questions, two folds, "Make a plan".
3. Show as questions only what `listsStepModel` reports as unclear, in plain words. "Any is fine" uses the existing accept action for that row.
4. An unknown or ambiguous wants list, a list older than 24 hours and "without a list" become choices in the place of the questions.
5. The existing controls for quantities and printings stay reachable inside the list fold.
6. Remove `lists` from `STEP_IDS`. "Make a plan" sets `listsAccepted`. A saved `openStep: "lists"` opens Cart; a saved cart without `listsAccepted` stays on Cart. "Adjust quantities or printings" (`openPanelStepForEditing`) opens Cart with the list fold open.

## Constraints
- Reading rules, list matching, demand model and storage keys stay as they are.
- A cart that was read again keeps its quantities and choices as today.
- With a real cart, do not offer "Add another": other Wizard results are not used there.
- All rules in `README.md`.

## Files
`src/panel-step-cart.mjs`, `src/panel-step-lists.mjs`, `src/panel-step-views.mjs`, `src/panel-steps.mjs`, `src/panel-flow.mjs`, `src/panel-shell.mjs`, `styles.css`, `index.html`, tests.

## Acceptance Criteria
- December Wizard fixture: the total in Cart equals the comparison total of the plan without stock, to the cent.
- No unclear row: no question, one press to Plan. One unclear row: one question, and the button waits.
- Two Wizard results: "2 Wizard results read"; the screen says when one dropped out after 24 hours.
- The text on the read screen, without the folds, fits on one screen at 420 × 860 px with two questions.

## Tests
- `tests/panel-step-views.mjs`: no, one and several questions; unknown, ambiguous and old list; Wizard and cart.
- `tests/panel-steps.mjs`: derivation without `lists`, old saves with `openStep: "lists"`.
- `scripts/panel-captures-e2e.cjs`: Wizard result → question → Plan.
