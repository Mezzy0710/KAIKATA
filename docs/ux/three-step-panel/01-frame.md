# 01 New look and three steps
Model: Opus, because a mistake in the step logic loses a confirmed plan. Branch: `claude/three-step-frame`.

## Context
Read `docs/ux/three-step-panel/README.md`, `spec.md` (sections 1 to 3) and `prototypes/three-step-panel.html`. Today the panel shows six steps: `STEP_IDS` in `src/panel-steps.mjs` is `cart, lists, sync, plan, walk, verify`. `deriveStep` picks the current one from the state. `src/panel-shell.mjs` draws the step bar and footer (it contains "of 6" and arrow keys with `% 6`). `src/panel-view.mjs` holds the shared DOM helpers.

## Task
Commit A, building blocks:
1. Bring the panel's tokens and text sizes to the prototype's values, light and dark.
2. Add `src/panel-icons.mjs` with only the Lucide icons the prototype uses, plus the condition pill and a flag helper with bundled circle-flags for every origin country in `shipping_data.json`. Add both licenses.
3. Add the seller row, fold, key number and toast as helpers. Replace the text glyphs of `icon()` without changing its callers.

Commit B, three steps:
1. Add a pure `stageOf(stepId)`: `cart, lists` → Cart; `sync, plan` → Plan; `walk, verify` → Apply. The internal ids stay for now.
2. The step bar shows three segments. A stage is done when all its steps are past. A press on a done stage opens its last step that was not skipped.
3. Within a stage today's screens follow each other as before, in the new look.
4. New header: logo, Home, Start over, open page, light/dark. Home says "Step N of 3".
5. Set the extension version to 3.0.0 with one `CHANGELOG.md` entry. Later prompts add to that entry.

## Constraints
- `deriveStep`, `isPlanCurrent`, `reduceFlow`, `restoreFlow` and all storage keys behave exactly as before.
- Back, read-only finished steps, "Change and re-plan" and its question keep working.
- All rules in `README.md`.

## Files
`src/panel-steps.mjs`, `src/panel-shell.mjs`, `src/panel-view.mjs`, new `src/panel-icons.mjs`, `src/panel-home.mjs`, `src/panel-flow.mjs`, `index.html`, `styles.css`, `extension/manifest.json` (version only), `CHANGELOG.md`, `CLAUDE.md`.

## Acceptance Criteria
- Every internal step appears under the right one of three segments; "of 6" is nowhere in the panel.
- A panel state saved by 2.9.0 opens at the same place, with its confirmed plan.
- Contrast is at least 4.5:1 in both modes, no text is below 12 px, and nothing scrolls sideways at 360 px.
- A seller with a long name keeps mark, shipping and total in place.

## Tests
- `tests/panel-steps.mjs`: `stageOf` for every id; done, current and later stages for each `deriveStep` result, including a skipped `sync` and `walk`.
- `tests/store.mjs` or `tests/panel-steps.mjs`: a 2.9.0 save for each step restores unchanged.
- `tests/panel-step-views.mjs`: contrast of the new tokens and condition pills.
- `scripts/panel-e2e.cjs` and `scripts/panel-captures-e2e.cjs` pass after adapting their selectors.
