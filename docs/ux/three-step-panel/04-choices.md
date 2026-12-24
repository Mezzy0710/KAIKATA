# 04 Price against shipments and Swap
Model: Opus, because the choice passes through optimizer, saved state and confirmed plan. Branch: `claude/three-step-choices`.

## Context
Read `README.md` in this folder, `spec.md` section 5 and the Plan screen of the prototype. The calculation exists and has no screen: `currentPlanChoices()` in `src/candidates-flow.mjs` returns the object of `createPlanChoices` (`src/plan-choices.mjs`), or null once the inputs of the last run changed.
- `parcelSearch({ locks, known })`: call `next()` until it returns false, then `outcome()` gives `{ state, plans, cheaperThanPlan, … }`. Each plan has `parcels`, `total`, `extra`, `estimated` and `result`, a full `optimizeCart` result.
- `cards()`: per card of the plan `current` and `others` with `unitDifference`.
- `switchCard(card, other)`: `{ state, extra, parcelChange, … }` when only this card moves. State `too-few-copies` has no figure.
- A lock is `{ card, other }`. Pass the `result` of `switchCard` as `known`, so the plan around a swap is never dearer than the figure shown before.

Measured: `parcelSearch` about 0.3 s for 23 sellers and 35 cards, but 5 to 17 s for 60 to 100 cards; one `switchCard` about 6 ms on the first.

`runPlanOptimization` changes a Wizard result after optimizing: `compareWithResults` corrects the saving and `unshownCopies` is set. The results of `plan-choices` do not have that yet.

## Task
1. In `candidates-flow.mjs`, put this finishing step into one function used by the normal run and by a chosen plan. A chosen plan may be dearer than the cart and is still shown.
2. Search in slices of a few milliseconds after the plan is on screen. The rest stays usable; a new search ends the old one. Until it is done the choice is not shown.
3. Show up to four plans as in the prototype. **The first one is always the plan shown**, also when `cheaperThanPlan` is above 0. Say "cheapest found" in the screen reader text, never "the best": the search has no proof.
4. Add "Swap", "Keep" and "Undo" in opened sellers, with the price difference and the mark for a saved shipment. Figures of closed sellers are calculated in the background, those of an opened one first. `too-few-copies`: "Only 2 of 4 available", no button.
5. Add "Could save a shipment" (`parcelChange` below 0 at sellers outside the plan) and the cost of keeping dropped sellers.
6. Show own choices with their extra cost, and Undo for one and for all. The toast compares with the plan before the press.
7. Save the choices additively in the panel state: number of shipments, and per swapped card its demand and article ID. After a reload apply them again. If an offer is gone, sold or older than 24 hours, drop that choice and say so.
8. A swap after "Use this plan" asks as "Change and re-plan" does today.

## Constraints
- Do not change the search in `plan-choices.mjs` or `optimizeCart`. If something is missing, extend it additively with a test.
- A swap never buys more or fewer copies than wanted and never breaks a rule of the wants list.
- All rules in `README.md`.

## Files
`src/candidates-flow.mjs`, new `src/panel-plan-choices.mjs` (state and slices, without DOM), `src/panel-step-plan.mjs` and its seller module, `src/panel-step-views.mjs`, `src/panel-flow.mjs`, `src/store.mjs` (`PANEL_STATE_FIELDS`), `src/plan-confirm.mjs` if needed, `styles.css`, tests.

## Acceptance Criteria
- September fixture: 13 "cheapest", 12 "+€3.00", 11 "+€24.24".
- The figure next to a swap is never lower than what the total then really rises by with the same number of shipments chosen.
- Choose 12, swap a card, reload, confirm: the confirmed plan is exactly the one on screen, with its articles, copies and total.
- Undo returns to the earlier total to the cent.
- With 100 cards no single slice blocks the panel for more than 50 ms.

## Tests
- New `tests/panel-plan-choices.mjs`: slices, a search ended early, first row as plan, locks, restore, a choice that is no longer available, the saving of a chosen Wizard plan.
- `tests/plan-choices.mjs` stays green unchanged.
- `scripts/panel-e2e.cjs`: choose, swap, undo, reload, confirm.
