# 05 Apply screen, Cardmarket's button pressed by hand
Model: Opus, because plan, cart and progress must stay in step, also after a card was sold. Branch: `claude/three-step-apply`.

## Context
Read `README.md` in this folder, `spec.md` sections 6 and 8 and the Apply screens of the prototype. Today `walk` is `src/panel-step-add.mjs` and `verify` is `src/panel-step-check.mjs`. Sources of truth: `cartforgeAddProgressV1` (written by `extension/wants-page.js` after proof by `extension/cartforge-additions.js`) and `cartforgeCheckProgressV1` (written by the cart page), compared in `src/plan-progress.mjs`. `wants-page.js` runs only when the address has `idWantslist`, so a page filtered by name shows no marks yet. This prompt presses nothing on Cardmarket; prompt 06 may add that.

## Task
1. Build one Apply screen from both steps, as in the prototype, without the warning. A pure model decides groups, order, card states and the next press. From a cart, removals wait until all new cards are in.
2. A pure function builds the filtered address of spec section 8 from a plan row, with a second address holding only the name. Leave out every value that is not known.
3. The button of a card is called "Show" here. It opens the filtered page in KAIKATA's one tab: create it once, then change its address; if the user closed it, create a new one. The panel stays open.
4. `wants-page.js` also marks planned rows on pages without `idWantslist`. It still changes nothing by itself. When the card is not on the page, KAIKATA opens the second address once, then calls the card sold.
5. A Wizard plan starts with "Unchanged": open the Wizard result and say which cards to untick. Removals: open the cart, where the existing marks show the rows.
6. "Plan without this offer": keep what is already in the cart, leave this article out, plan the open cards again. The new confirmed plan has a new session id, so carry over what was added; otherwise added cards would be asked for twice.
7. Finished: as in spec section 6. "Check out on Cardmarket" opens the cart page, not the checkout.
8. Remove `walk` and `verify` from `STEP_IDS`, add `apply`. Old saves with either open Apply; `walkDoneFor` and `planDoneFor` are still read.

## Constraints
- "In cart" and "Removed" come only from the two progress records. If they disagree, the newer reading of the cart page decides.
- Article IDs can change once part of a listing is in the cart. Use the existing matching; do not write a second one.
- No new permission. Opening a tab and changing its address needs none.
- All rules in `README.md`.

## Files
New `src/panel-step-apply.mjs`, new `src/seller-page-address.mjs`, `src/panel-steps.mjs`, `src/panel-step-views.mjs`, `src/panel-flow.mjs`, `src/host.mjs`, `src/candidates-flow.mjs`, `src/plan-confirm.mjs`, `extension/wants-page.js`, `styles.css`, `index.html`; remove `src/panel-step-add.mjs` and `src/panel-step-check.mjs` once nothing uses them; tests.

## Acceptance Criteria
- From a cart and from a Wizard result, both saved December pages lead to "Your cart matches the plan" when the pages report the changes.
- Ten cards at four sellers open one tab in total.
- After a sold card the plan keeps every card already in the cart and changes only the open ones.
- A card that is in the cart is never offered for adding again, also after a reload or a new plan.

## Tests
- New `tests/panel-step-apply.mjs`: order, states, blocked removals, partial copies, sold card, new plan with progress, disagreeing records.
- New `tests/seller-page-address.mjs`: every condition and language, missing values, "(V.1)", special characters in names.
- `tests/stock-check-marks.mjs` and `tests/plan-progress.mjs` stay green unchanged.
- `scripts/panel-e2e.cjs`: both ways to the finished screen.
