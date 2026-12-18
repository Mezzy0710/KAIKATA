# Plan: split `src/app.mjs`

> **Executed 18 Dec 2026 (roadmap step 3).** Two deviations, both import-cycle fixes: `renderDesiredCards` moved to `view-review-handlers.mjs` (it wires the Optimize button, so keeping it in `view-review` would make `view-review` ↔ `optimize-run` a cycle; `view-review` is templates only now), and `view-input` imports `clearInput` from `input-flow`. The commit order below was followed except that `view-input`/`input-flow` swapped and `view-review` came after `optimize-run`. Everything else matches the tables.

18 Dec 2026 · roadmap step 2 (backlog S1.2, plan only) · no code moved by this document

`src/app.mjs` has 3,179 lines, 123 top-level functions, one `state` object and one `elements` map. This plan assigns every function to a target module, orders the moves into small commits that each leave `bash tests/run-all.sh` green, and states what step 4 (side panel) needs from the result. Step 3 executes it.

## 1. Decisions in this plan

| Decision | Why |
| --- | --- |
| `state` and `elements` move to a new `src/app-context.mjs` and stay **one shared object**. Modules read and write it exactly as `app.mjs` does today. | 12 tests assign `__testing.state.<field> = …` directly. Replacing the object, or adding setters, is a behavior change; the side panel store (step 4) hooks in without it (section 9). |
| `render()` stays in `app.mjs`. Everything that calls it goes through `ui.render()` from `app-context.mjs`; `app.mjs` sets `ui.render = render` once at load. | 5 modules besides `app.mjs` call `render()`, and `render()` calls the views: importing it directly would be a cycle. With the bus the module graph is acyclic (section 3). |
| Pure cost and search logic goes into the **existing** `optimizer-search.mjs` and a new `seller-cost.mjs`, not into a UI-named module. | These functions take their inputs as arguments (or read three `state` fields, listed below) and are what steps 5 and 10 will rewrite. |
| Template functions (string-returning, no DOM) stay "views" and keep reading `state`. | Rewriting them to take explicit arguments is real work with test risk; it is not needed for the split or for step 4. |
| Nothing is rewritten while moving. Function bodies are cut and pasted; only `import`/`export` lines change. | Step 3's acceptance is "no behavior change". Bugs found on the way are listed in the PR, not fixed (section 11). |

## 2. Target modules

| Module | Functions | Lines moved | Size after (existing modules: current + moved) |
|---|---|---|---|
| `app.mjs` | 2 | 60 | ~180 |
| `plan-confirm.mjs` | 4 | 89 | ~104 |
| `input-flow.mjs` | 8 | 250 | ~280 |
| `view-input.mjs` | 5 | 211 | ~231 |
| `format.mjs` | 10 | 76 | ~86 |
| `view-helpers.mjs` | 7 | 63 | ~118 |
| `optimize-run.mjs` | 4 | 147 | ~172 |
| `view-review.mjs` | 13 | 354 | ~374 |
| `view-results.mjs` | 24 | 554 | ~579 |
| `view-review-handlers.mjs` | 10 | 350 | ~370 |
| `candidates-flow.mjs` | 4 | 84 | ~104 |
| `cart-optimizer.mjs` | 1 | 129 | ~159 |
| `optimizer-search.mjs` (existing) | 6 | 88 | ~304 |
| `seller-cost.mjs` | 5 | 171 | ~186 |
| `view-seller-plan.mjs` | 4 | 189 | ~204 |
| `reference-prices.mjs` | 8 | 93 | ~108 |
| `offer-groups.mjs` | 8 | 160 | ~180 |

Sizes are the moved lines plus a rough allowance for imports and exports. The largest new module is about 580 lines, so the 800-line limit holds with margin. `index.html` and the extension keep loading only `src/app.mjs`; `scripts/package-extension.mjs` copies every `src/*.mjs`, and `tests/package-extension.mjs` already checks that each relative import exists in the package.

| Module | Responsibility | Pure? | Main exports |
| --- | --- | --- | --- |
| `app-context.mjs` (new) | The `state` object, `hasDom`, `elements`, and the `ui = { render }` bus. | state only | `state`, `elements`, `hasDom`, `ui` |
| `format.mjs` (new) | Money, country and field formatting and coercion; no DOM, no state. | yes | `roundMoney`, `offerSubtotal`, `formatSavings`, `formatEstimatedMoney`, `moneyInputValue`, `countryFlag`, `countryOptions`, `coerceSellerField`, `coerceItemField`, `formatExtractedAtClock` |
| `offer-groups.mjs` (new) | Demand model: cart sellers → offer groups, variant keys, default quantities, review data. The file step 5 changes. | yes (`hasAnyPreference`, `toReviewData` read `state`) | `buildOfferGroups`, `makeVariantKey`, `normalizeOfferKey`, `getComparableDisplayName`, `buildDefaultDesiredQuantities`, `getTotalCopies`, `toReviewData` |
| `reference-prices.mjs` (new) | Scryfall reference price lookups and formatting. | yes (`getReferenceData` reads `state.priceReferences`) | `getReferenceData`, `normalizeReferenceKey`, `formatReferenceMoney`, `enrichOfferWithReference`, … |
| `seller-cost.mjs` (new) | Per-seller shipping + trustee estimate for a set of offers; the trustee-observed rule from S4.0. | yes | `estimateSellerCost`, `sellerFixedCost`, `estimateCurrentTotal`, `exactParsedTrusteeValue`, `normalizeMethodForComparison` |
| `optimizer-search.mjs` (existing) | Gains the selection scoring and assignment glue next to `improveSelection`. | yes | existing `improveSelection` + `scoreSelection`, `isBetterScore`, `buildInitialAssignment`, `optimizeBySellerMoves`, `estimateSelectedSellerCosts`, `groupSelectedOffersBySeller`, `MAX_OPTIMIZATION_ITERATIONS` |
| `cart-optimizer.mjs` (new) | `optimizeCart`: one optimization run from sellers + offer groups to a result object. Reads `state.shippingData`, `desiredQuantityByCard`, `variantPreferences` (explicit context is step 5). | reads 3 state fields | `optimizeCart` |
| `candidates-flow.mjs` (new) | Wants-stock candidates: build the optimizer context, run, load from the extension. | no | `offerContext`, `runPlanOptimization`, `loadCandidatesFromExtension`, `candidateCaptureForSeller` |
| `plan-confirm.mjs` (new) | Confirmed plan building and sending, plan text. | no | `buildCurrentConfirmedPlan`, `sendCurrentConfirmedPlanToExtension`, `handleConfirmPlan`, `buildBuyingPlanText` |
| `input-flow.mjs` (new) | Getting a cart in and resetting: incoming cart, sample, shipping data, parse, clear, Scryfall enrichment. | no (DOM + state) | `loadIncomingCart`, `loadShippingData`, `loadSampleCart`, `parseCurrentInput`, `clearInput`, `updateOptimizeButton`, `enrichParserResultsWithScryfall`, `inferSellerCountryFromShippingMethod` |
| `view-helpers.mjs` (new) | Tiny shared DOM and template helpers, icons. | DOM | `setMessage`, `updateWorkflowStatus`, `summaryCard`, `tooltipChip`, `emptyStateBlockTemplate`, `fieldTemplate`, `selectFieldTemplate`, `ICON_*` |
| `view-input.mjs` (new) | Input step: copy, stepper, extension import section, input state, summary strip. | DOM | `renderInputCopy`, `renderStepper`, `renderExtensionImportSection`, `renderInputState`, `renderSummary` |
| `view-review.mjs` (new) | Desired-cards review table and variants, reference and candidate status. | templates + DOM | `renderDesiredCards`, `desiredCardsTableTemplate`, … |
| `view-review-handlers.mjs` (new) | Click/change handlers of the review area and the seller breakdown it renders. | DOM | `handleReviewChange`, `handleReviewClick`, `handleDesiredQuantityChange`, `handleDesiredQuantityClick`, `sellerSummaryTableTemplate`, … |
| `optimize-run.mjs` (new) | The "Optimize" action, preview refresh, result views, unresolved-seller handlers. | DOM | `runOptimizationPlaceholder`, `updateOptimizationPreview`, `renderOptimizationViews`, `attachUnresolvedResolverHandlers` |
| `view-results.mjs` (new) | Result templates: summary, recommendations, warnings, assignment, assumptions, dropped sellers, advanced details. | templates | `optimizationSummaryTemplate`, `resultSummaryTemplate`, `buildResultWarnings`, `warningBannerTemplate`, `droppedSellersTemplate`, `advancedDetailsTemplate`, … |
| `view-seller-plan.mjs` (new) | The per-seller card: add/cut lists, plan card, offer row. | templates | `sellerPlanTemplate`, `recommendationOfferRowTemplate`, `sellerAddTemplate`, `sellerCutsTemplate` |
| `app.mjs` (entry) | `boot`, `render`, `ui.render = render`, window hooks, `__testing`. | no | `__testing` |

## 3. Import layers (no cycles)

Layers, top to bottom; a module imports only from layers below it (and every module may import `app-context.mjs`):

1. `app.mjs`
2. `view-review-handlers`
3. `optimize-run`, `input-flow`
4. `view-input`, `view-review`, `view-results`, `candidates-flow`, `plan-confirm`, `cart-optimizer`
5. `view-seller-plan`, `optimizer-search`
6. `view-helpers`, `reference-prices`, `seller-cost`
7. `offer-groups`, `format`, `app-context`

Rules: a module imports only from lower layers; every module may import `app-context.mjs`; `render` is only reached through `ui.render()`. The edges below come from the call graph of the inventory (checked by script, no cycle):

`app → input-flow, candidates-flow, view-input, optimize-run, view-review` · `input-flow → view-helpers, candidates-flow, offer-groups, reference-prices` · `view-input → format, offer-groups, view-helpers` · `optimize-run → view-review, candidates-flow, view-results, view-helpers, view-input, offer-groups` · `view-review → offer-groups, view-helpers, reference-prices` · `view-review-handlers → format, optimize-run, view-review, offer-groups, candidates-flow` · `candidates-flow → offer-groups, view-helpers` · `cart-optimizer → optimizer-search, seller-cost, offer-groups` · `optimizer-search → seller-cost` · `seller-cost → format` · `view-results → format, view-seller-plan, optimizer-search, reference-prices, offer-groups, view-helpers` · `view-seller-plan → format, view-helpers, offer-groups, reference-prices` · `plan-confirm → format, optimizer-search` · `reference-prices → offer-groups`

## 4. Function inventory (123 functions, every one assigned once)

"Kind": **pure** = takes arguments, no `state`, no DOM; **reads/writes state** = touches fields of `state` (templates included); **DOM** = touches `elements`, `document`, `window` or listeners; **handler** = event handler. Line ranges are in the current `src/app.mjs`.

| Lines | Function | Kind | Target module | Note |
|---|---|---|---|---|
| 113–142 (30) | `boot` | DOM | `app.mjs` | Stays; wires listeners once. Sets `ui.render = render` first. |
| 143–156 (14) | `buildCurrentConfirmedPlan` | reads/writes state | `plan-confirm.mjs` | Exposed as `window.__cartforgeBuildConfirmedPlan` in `boot`. |
| 157–164 (8) | `sendCurrentConfirmedPlanToExtension` | pure | `plan-confirm.mjs` | Exposed as `window.__cartforgeSendConfirmedPlan`. |
| 165–199 (35) | `handleConfirmPlan` | DOM | `plan-confirm.mjs` |  |
| 200–220 (21) | `loadIncomingCart` | DOM | `input-flow.mjs` |  |
| 221–240 (20) | `loadShippingData` | reads/writes state | `input-flow.mjs` |  |
| 241–250 (10) | `updateOptimizeButton` | DOM | `input-flow.mjs` | DOM: toggles the run button. |
| 251–263 (13) | `loadSampleCart` | DOM | `input-flow.mjs` |  |
| 264–338 (75) | `parseCurrentInput` | DOM | `input-flow.mjs` | Exposed as `window.__cartforgeParse`. Mixes parse, state reset and DOM; split in step 3 only along existing seams (no new logic). |
| 339–379 (41) | `inferSellerCountryFromShippingMethod` | reads/writes state | `input-flow.mjs` | Reads `state.shippingData`; pure otherwise. |
| 380–425 (46) | `enrichParserResultsWithScryfall` | reads/writes state | `input-flow.mjs` | Calls `render()` via `ui`; moved here from reference-prices to keep that module render-free. |
| 426–449 (24) | `clearInput` | DOM | `input-flow.mjs` |  |
| 450–479 (30) | `render` | DOM | `app.mjs` | Stays; calls the `render*` functions. Only module that imports all views. |
| 480–490 (11) | `renderInputCopy` | DOM | `view-input.mjs` |  |
| 491–520 (30) | `renderStepper` | DOM | `view-input.mjs` |  |
| 521–533 (13) | `formatExtractedAtClock` | pure | `format.mjs` |  |
| 534–622 (89) | `renderExtensionImportSection` | DOM | `view-input.mjs` |  |
| 623–680 (58) | `renderInputState` | DOM | `view-input.mjs` |  |
| 681–703 (23) | `renderSummary` | DOM | `view-input.mjs` |  |
| 704–712 (9) | `summaryCard` | pure | `view-helpers.mjs` |  |
| 713–749 (37) | `renderOptimizationViews` | DOM | `optimize-run.mjs` |  |
| 750–802 (53) | `renderDesiredCards` | DOM | `view-review.mjs` |  |
| 803–817 (15) | `desiredCardsTableTemplate` | pure | `view-review.mjs` |  |
| 818–854 (37) | `desiredCardTemplate` | reads/writes state | `view-review.mjs` |  |
| 855–869 (15) | `cardVariantHint` | pure | `view-review.mjs` |  |
| 870–909 (40) | `variantBodyTemplate` | reads/writes state | `view-review.mjs` |  |
| 910–923 (14) | `variantColumnGroupTemplate` | pure | `view-review.mjs` |  |
| 924–978 (55) | `variantRowTemplate` | reads/writes state | `view-review.mjs` |  |
| 979–1019 (41) | `candidateStatusTemplate` | reads/writes state | `view-review.mjs` |  |
| 1020–1026 (7) | `candidateNotes` | reads/writes state | `view-review.mjs` |  |
| 1027–1054 (28) | `candidateImpactTemplate` | reads/writes state | `view-review.mjs` |  |
| 1055–1071 (17) | `referenceStatusTemplate` | reads/writes state | `view-review.mjs` |  |
| 1072–1087 (16) | `referencePriceDisplay` | reads/writes state | `view-review.mjs` |  |
| 1088–1103 (16) | `referenceDeltaDisplay` | reads/writes state | `view-review.mjs` |  |
| 1104–1130 (27) | `offerMatrixTemplate` | pure | `view-results.mjs` |  |
| 1131–1148 (18) | `offerGroupRowTemplate` | pure | `view-results.mjs` |  |
| 1149–1179 (31) | `sellerSummaryTableTemplate` | pure | `view-review-handlers.mjs` |  |
| 1180–1213 (34) | `sellerSummaryRowTemplate` | pure | `view-review-handlers.mjs` |  |
| 1214–1266 (53) | `sellerItemBreakdownTemplate` | reads/writes state | `view-review-handlers.mjs` | Reads `state.showDebug`, which `state` never declares (always undefined). Preserve; list as a bug in the PR. |
| 1267–1275 (9) | `fieldTemplate` | pure | `view-helpers.mjs` |  |
| 1276–1286 (11) | `selectFieldTemplate` | pure | `view-helpers.mjs` |  |
| 1287–1306 (20) | `matchPanelTemplate` | pure | `view-review-handlers.mjs` |  |
| 1307–1330 (24) | `itemRowTemplate` | pure | `view-review-handlers.mjs` |  |
| 1331–1376 (46) | `handleReviewChange` | handler (DOM) | `view-review-handlers.mjs` |  |
| 1377–1419 (43) | `handleReviewClick` | handler (DOM) | `view-review-handlers.mjs` |  |
| 1420–1458 (39) | `handleDesiredQuantityChange` | handler (DOM) | `view-review-handlers.mjs` |  |
| 1459–1466 (8) | `refreshCardVariantHint` | DOM | `view-review-handlers.mjs` |  |
| 1467–1518 (52) | `handleDesiredQuantityClick` | handler (DOM) | `view-review-handlers.mjs` |  |
| 1519–1564 (46) | `runOptimizationPlaceholder` | DOM | `optimize-run.mjs` | Owns the module-level `optimizationInProgress` flag. |
| 1565–1576 (12) | `updateOptimizationPreview` | DOM | `optimize-run.mjs` |  |
| 1577–1628 (52) | `attachUnresolvedResolverHandlers` | handler (DOM) | `optimize-run.mjs` | Owns the module-level `_unresolvedHandlerRef`; must stay in one module (live bindings cannot be reassigned from outside). |
| 1629–1648 (20) | `offerContext` | reads/writes state | `candidates-flow.mjs` |  |
| 1649–1669 (21) | `runPlanOptimization` | reads/writes state | `candidates-flow.mjs` | Passes `optimizeCart` to `optimizeWithCandidates`. |
| 1670–1707 (38) | `loadCandidatesFromExtension` | reads/writes state | `candidates-flow.mjs` | Calls `render()` via `ui`. |
| 1708–1712 (5) | `candidateCaptureForSeller` | reads/writes state | `candidates-flow.mjs` |  |
| 1713–1841 (129) | `optimizeCart` | reads/writes state | `cart-optimizer.mjs` | Reads `state.shippingData/desiredQuantityByCard/variantPreferences`; keeps doing so in step 3 (explicit context is step 5). |
| 1842–1860 (19) | `buildInitialAssignment` | pure | `optimizer-search.mjs` |  |
| 1861–1873 (13) | `optimizeBySellerMoves` | pure | `optimizer-search.mjs` |  |
| 1874–1898 (25) | `scoreSelection` | pure | `optimizer-search.mjs` |  |
| 1899–1911 (13) | `isBetterScore` | pure | `optimizer-search.mjs` |  |
| 1912–1926 (15) | `sellerFixedCost` | pure | `seller-cost.mjs` |  |
| 1927–1933 (7) | `estimateSelectedSellerCosts` | pure | `optimizer-search.mjs` |  |
| 1934–2011 (78) | `estimateSellerCost` | pure | `seller-cost.mjs` |  |
| 2012–2015 (4) | `offerSubtotal` | pure | `format.mjs` |  |
| 2016–2019 (4) | `roundMoney` | pure | `format.mjs` |  |
| 2020–2031 (12) | `estimateCurrentTotal` | pure | `seller-cost.mjs` |  |
| 2032–2084 (53) | `optimizationSummaryTemplate` | pure | `view-results.mjs` |  |
| 2085–2115 (31) | `resultSummaryTemplate` | pure | `view-results.mjs` |  |
| 2116–2152 (37) | `recommendationsTemplate` | pure | `view-results.mjs` |  |
| 2153–2211 (59) | `unresolvedSellersTemplate` | pure | `view-results.mjs` |  |
| 2212–2245 (34) | `warningBannerTemplate` | pure | `view-results.mjs` |  |
| 2246–2261 (16) | `warningEntryTemplate` | pure | `view-results.mjs` |  |
| 2262–2306 (45) | `buildResultWarnings` | pure | `view-results.mjs` |  |
| 2307–2310 (4) | `sellerNameForCost` | pure | `view-results.mjs` |  |
| 2311–2336 (26) | `assignmentTableTemplate` | pure | `view-results.mjs` |  |
| 2337–2354 (18) | `assignmentRowTemplate` | pure | `view-results.mjs` |  |
| 2355–2362 (8) | `assumptionsTemplate` | pure | `view-results.mjs` |  |
| 2363–2387 (25) | `assumptionsCardTemplate` | pure | `view-results.mjs` |  |
| 2388–2397 (10) | `emptyStateBlockTemplate` | pure | `view-helpers.mjs` |  |
| 2398–2405 (8) | `summaryEmptyState` | pure | `view-results.mjs` |  |
| 2406–2413 (8) | `recommendationsEmptyState` | pure | `view-results.mjs` |  |
| 2414–2421 (8) | `assignmentEmptyState` | pure | `view-results.mjs` |  |
| 2422–2430 (9) | `assumptionsEmptyState` | pure | `view-results.mjs` |  |
| 2431–2461 (31) | `droppedSellersTemplate` | pure | `view-results.mjs` |  |
| 2462–2493 (32) | `advancedDetailsTemplate` | pure | `view-results.mjs` | Calls `offerMatrixTemplate`, so those two move with it. |
| 2494–2499 (6) | `shippingRatesDateTemplate` | reads/writes state | `view-results.mjs` |  |
| 2500–2516 (17) | `shippingCorrectionsTemplate` | pure | `view-results.mjs` |  |
| 2517–2524 (8) | `countryReviewTemplate` | pure | `view-results.mjs` |  |
| 2525–2550 (26) | `countryReviewRowTemplate` | pure | `view-results.mjs` |  |
| 2551–2564 (14) | `countryFlag` | pure | `format.mjs` |  |
| 2565–2582 (18) | `sellerAddTemplate` | pure | `view-seller-plan.mjs` |  |
| 2583–2592 (10) | `sellerCutsTemplate` | pure | `view-seller-plan.mjs` |  |
| 2593–2723 (131) | `sellerPlanTemplate` | pure | `view-seller-plan.mjs` |  |
| 2724–2753 (30) | `recommendationOfferRowTemplate` | reads/writes state | `view-seller-plan.mjs` |  |
| 2754–2764 (11) | `groupSelectedOffersBySeller` | pure | `optimizer-search.mjs` | Used by the cost estimate, the plan text and the views; lives with the optimizer to keep imports one-way. |
| 2765–2796 (32) | `buildBuyingPlanText` | pure | `plan-confirm.mjs` |  |
| 2797–2800 (4) | `getReferenceData` | reads/writes state | `reference-prices.mjs` |  |
| 2801–2806 (6) | `normalizeReferenceKey` | pure | `reference-prices.mjs` |  |
| 2807–2813 (7) | `getComparableDisplayName` | pure | `offer-groups.mjs` | Needed by both offer grouping and reference lookup; lives in offer-groups. |
| 2814–2823 (10) | `formatReferenceMoney` | pure | `reference-prices.mjs` |  |
| 2824–2831 (8) | `referenceSourceIcon` | pure | `reference-prices.mjs` |  |
| 2832–2846 (15) | `referenceErrorLabel` | pure | `reference-prices.mjs` |  |
| 2847–2850 (4) | `enrichOfferWithReference` | pure | `reference-prices.mjs` |  |
| 2851–2858 (8) | `referenceDeltaTitle` | pure | `reference-prices.mjs` |  |
| 2859–2868 (10) | `tooltipChip` | pure | `view-helpers.mjs` |  |
| 2869–2906 (38) | `updateReferenceTooltips` | DOM | `reference-prices.mjs` | DOM: queries `.reference-chip` elements. |
| 2907–2916 (10) | `updateWorkflowStatus` | DOM | `view-helpers.mjs` | DOM: writes `elements.workflowHint`. |
| 2917–2927 (11) | `formatSavings` | pure | `format.mjs` |  |
| 2928–2932 (5) | `formatEstimatedMoney` | pure | `format.mjs` |  |
| 2933–2974 (42) | `toReviewData` | reads/writes state | `offer-groups.mjs` | Reads `state.parsed`. |
| 2975–3058 (84) | `buildOfferGroups` | pure | `offer-groups.mjs` |  |
| 3059–3062 (4) | `makeVariantKey` | pure | `offer-groups.mjs` |  |
| 3063–3068 (6) | `hasAnyPreference` | reads/writes state | `offer-groups.mjs` |  |
| 3069–3072 (4) | `buildDefaultDesiredQuantities` | pure | `offer-groups.mjs` |  |
| 3073–3076 (4) | `getTotalCopies` | pure | `offer-groups.mjs` |  |
| 3077–3085 (9) | `normalizeOfferKey` | pure | `offer-groups.mjs` |  |
| 3086–3140 (55) | `exactParsedTrusteeValue` | pure | `seller-cost.mjs` | Pure; used by `estimateSellerCost`. |
| 3141–3151 (11) | `normalizeMethodForComparison` | pure | `seller-cost.mjs` | Pure; used by the shipping override / calibration comparison. |
| 3152–3158 (7) | `coerceSellerField` | pure | `format.mjs` |  |
| 3159–3168 (10) | `coerceItemField` | pure | `format.mjs` |  |
| 3169–3172 (4) | `moneyInputValue` | pure | `format.mjs` |  |
| 3173–3176 (4) | `countryOptions` | pure | `format.mjs` |  |
| 3177–3180 (4) | `setMessage` | DOM | `view-helpers.mjs` | DOM: writes `elements.parseMessage`. |

### Non-function top-level code

| Lines | Item | Target | Note |
| --- | --- | --- | --- |
| 1–31 | 15 `import` statements | each module re-imports what it uses | Specifier rule in section 10. |
| 33 | `manaClasses` | deleted in commit 2 | Unused anywhere (grep). |
| 34 | `MAX_OPTIMIZATION_ITERATIONS` | `optimizer-search.mjs` (exported) | Used by `optimizeCart` and `optimizeBySellerMoves`. `improveSelection` already defaults to 500. |
| 36–39 | `ICON_CHART/CART/LIST/INFO` | `view-helpers.mjs` | Used only by the empty-state templates. |
| 41–74 | `state` | `app-context.mjs` | Same object, same fields and defaults. |
| 76–111 | `hasDom`, `elements` | `app-context.mjs` | Evaluated at import time, as today (script is `type="module"`, so after parsing). |
| 113–115 | `if (hasDom) boot()` | `app.mjs` | Unchanged. |
| 1517, 1575 | module `let optimizationInProgress`, `_unresolvedHandlerRef` | `optimize-run.mjs` | Must stay in one module: ES live bindings cannot be reassigned from outside. |
| 3116–3139 | `export const __testing` | `app.mjs` | Same 22 members, re-exported (section 7). |

## 5. Pure logic versus DOM code

- **Pure and reusable by the side panel unchanged:** `format`, `offer-groups`, `reference-prices`, `seller-cost`, `optimizer-search`, `cart-optimizer` (needs the three state fields), plus the existing `parser`, `importer`, `shipping*`, `candidates`, `candidate-impact`, `plan-cuts`, `confirmed-plan`, `host`.
- **Templates (HTML strings from `state` and arguments):** `view-results`, `view-seller-plan`, most of `view-review`. No DOM access, so the panel can call them; they only need the `state` object to be filled.
- **DOM and event wiring (thin, stays UI-specific):** `view-input`, `view-review-handlers`, `optimize-run`, `input-flow`, `view-helpers`, `boot`, `render`. The panel replaces or re-hosts these (section 9).
- **Moved into existing modules instead of new ones now:** `scoreSelection`, `isBetterScore`, `buildInitialAssignment`, `optimizeBySellerMoves`, `estimateSelectedSellerCosts`, `groupSelectedOffersBySeller` → `optimizer-search.mjs` (it already holds the search and takes the cost model as an argument). The cost functions form `seller-cost.mjs` rather than going into `shipping.mjs`: `estimateSellerCost` needs `applyShippingOverride`, and `shipping-override.mjs` already imports `shipping.mjs`, so putting them there would create a cycle.
- **Deliberately not moved yet:** `inferSellerCountryFromShippingMethod` (candidate for `importer.mjs`) and `toReviewData`; each reads `state` and moving them across the pure boundary belongs with a behavior change. Steps 5 and 10 will rework `optimizeCart`, `buildOfferGroups` and `estimateSellerCost`; the split puts each of them in a module that step owns.

## 6. Commit order

Each commit is one move, verbatim, followed by `bash tests/run-all.sh`. `app.mjs` imports the moved names so the remaining code is untouched. A commit never moves a function before the modules it imports exist.

| # | Commit | Depends on |
| --- | --- | --- |
| 0 | Guards, no app change: `tests/import-versions.mjs` (every specifier for one module is identical across `src/`), `scripts/dom-snapshot.cjs` (local Playwright: loads `index.html`, pastes the three fixtures, hashes `#summaryStrip`, `#desiredCardsReview`, `#optimizationOutput`, `#advancedDetails`; baseline written to `_private/` **before** commit 1) | — |
| 1 | `app-context.mjs`: `state`, `hasDom`, `elements`, `ui` | 0 |
| 2 | `format.mjs`; delete dead `manaClasses` | 1 |
| 3 | `offer-groups.mjs` | 1, 2 |
| 4 | `reference-prices.mjs` | 3 |
| 5 | `seller-cost.mjs` | 2 |
| 6 | Add scoring and assignment functions to `optimizer-search.mjs` | 5 |
| 7 | `cart-optimizer.mjs` | 3, 6 |
| 8 | `view-helpers.mjs` (+ icons) | 1 |
| 9 | `view-seller-plan.mjs` | 2, 3, 4, 8 |
| 10 | `view-results.mjs` — run DOM snapshot compare | 6, 9 |
| 11 | `plan-confirm.mjs` | 6 |
| 12 | `view-review.mjs` | 3, 4, 8 |
| 13 | `candidates-flow.mjs` (`render()` → `ui.render()`) | 3, 8 |
| 14 | `view-input.mjs` (`render()` → `ui.render()`) | 2, 3, 8 |
| 15 | `input-flow.mjs` — run DOM snapshot compare | 4, 13 |
| 16 | `optimize-run.mjs` (owns the two module-level `let`s) | 10, 12, 13, 14 |
| 17 | `view-review-handlers.mjs` | 16 |
| 18 | `app.mjs` final wiring: `ui.render = render`, window hooks, `__testing` from the new modules; update CLAUDE.md, roadmap row, backlog log; screenshot pair | 17 |

At commits 1 and 18 `app.mjs` must still export `__testing`; in between it keeps the not-yet-moved functions.

## 7. Keeping `__testing` working

Tests do `import { __testing } from "../src/app.mjs"` and then call members or write `__testing.state.<field>`. Rules:

- `app.mjs` keeps `export const __testing = { … }` with exactly the 22 current keys; the values are imported from the new modules (`state` from `app-context`, `optimizeCart` from `cart-optimizer`, `scoreSelection`/`isBetterScore`/`buildInitialAssignment`/`groupSelectedOffersBySeller` from `optimizer-search`, `buildOfferGroups`… from `offer-groups`, the templates from the view modules, `buildBuyingPlanText` from `plan-confirm`, `normalizeReferenceKey` from `reference-prices`). Tests do not change.
- `__testing.state` is the object created in `app-context.mjs`. Tests mutate its fields; no module may ever reassign `state` or replace `state.<field>` containers it does not already replace today.
- `tests/package-extension.mjs` only requires `app/src/app.mjs` and `app/src/host.mjs`; the new files need no test change.
- Commit 18 adds a check that `Object.keys(__testing)` equals the pre-split list.

## 8. Risks and how each commit is verified

| Risk | Mitigation |
| --- | --- |
| **Two copies of `state`.** The code imports with cache-busting strings (`?v=20261218a`). A module imported as `app-context.mjs?v=a` in one file and `?v=b` in another is two module instances, each with its own `state`. | New rule and test (commit 0): every import of a given module uses the same specifier across `src/`. Bump versions for all importers of a changed module together. |
| Circular imports. | Acyclic by construction (section 3); `render` only via `ui`; a cycle check is run on `src/*.mjs` imports in commit 0's test. |
| Implicit globals: `window.__cartforgeParse`, `__cartforgeBuildConfirmedPlan`, `__cartforgeSendConfirmedPlan` (set in `boot`). | They stay in `boot` in `app.mjs`; commit 18 greps that all three are still assigned. |
| Event wiring: listeners are added once in `boot`; `attachUnresolvedResolverHandlers` removes and re-adds its own. | Handlers move with their module-level `let`; `boot` imports them by name. The DOM snapshot test clicks "Parse" and "Optimize" and the unresolved-seller resolver on the fixtures. |
| `elements` read at import time. | `app-context.mjs` is imported first by `app.mjs`; the script tag is `type="module"` so the DOM exists, as now. |
| A function left behind or defined twice. | Each commit runs a name check: every one of the 123 names is defined exactly once across `src/*.mjs`, and `app.mjs` shrinks. |
| Behavior change by accident (including `state.showDebug`, never declared, always `undefined`). | Bodies are moved verbatim; no cleanup. |

Per commit: `bash tests/run-all.sh` (32 tests) and the name check. At commits 10, 15 and 18: `node scripts/dom-snapshot.cjs --compare _private/dom-baseline.json` must report identical hashes. At commit 18 additionally a before/after screenshot pair (Playwright, `python3 -m http.server`, fixture pasted, result strip), as the roadmap requires. The extension build (`node scripts/package-extension.mjs`) runs once at commit 18 to prove the packaged app still imports.

## 9. What the side panel (step 4) needs from this split

- **Modules it imports as they are:** `app-context`, `format`, `offer-groups`, `reference-prices`, `seller-cost`, `optimizer-search`, `cart-optimizer`, `candidates-flow`, `plan-confirm`, the template modules (`view-results`, `view-seller-plan`, `view-review`), plus the existing `host.mjs`, `importer.mjs`, `confirmed-plan.mjs`, `candidates.mjs`, `candidate-impact.mjs`.
- **DOM pieces it replaces:** `elements` (the ids in `index.html`: either the panel page reuses the same ids, which is the least work, or it supplies its own map), `view-input`, `input-flow` (cart read via the content script instead of the URL hash), `boot`. `view-review-handlers` and `optimize-run` can be reused if the panel keeps the same markup.
- **State to a store backed by `chrome.storage.local`:** keep the `state` object and add `src/store.mjs` with a versioned `PERSISTED_KEYS` list, `hydrate(state, storage)` and `persist(state, storage)`. Writers mutate `state` directly in ~14 places, so persistence hooks into `ui.render` (persist after each render, debounced) instead of a setter rewrite. Proposed split:
  - persisted: `parsed`, `desiredQuantityByCard`, `variantPreferences`, `inputSource`, `lastImportedFingerprint`, `cardmarketCartUrl`, `showManualFallback`;
  - already in extension storage, not duplicated: candidates (`cartforgeCandidatesV1`), confirmed plan (`cartforgeConfirmedPlanV3`);
  - recomputed on load: `optimizationResult`, `shippingData`, `candidateImpact`, `priceReferences` (own cache key);
  - UI only, never persisted: `expandedCards`, `inputCollapsed`, `reviewUnlocked`, `optimizationStale`, lookup tokens and flags.
- `ui.render` is the single place to register "state changed", which is also where the panel updates itself.

## 10. Rules for step 3

1. Verbatim moves; no renames, no reformatting, no "while I'm here".
2. One import specifier per module across `src/`; new modules start at one shared `?v=` value (`?v=YYYYMMDDa`).
3. `app.mjs` is the only file that imports `view-review-handlers`, `optimize-run` and the other top layers.
4. Bugs found are listed in the PR and left alone.

## 11. Open points

- **Decided 18 Dec 2026:** step 3's "under 800 lines" criterion covers `app.mjs` and the modules the split creates. `src/parser.mjs` (1,312 lines) is out of scope; a parser split (tokenization, inference, item parsing) would be a separate step.
- Known quirks preserved by the split and to be noted in the step 3 PR, not fixed: `state.showDebug` is read but never declared; `scryallLookupInProgress` / `initScryallCache` keep their misspelling (used across files).
- The cost of `optimizeCart` reading three `state` fields stays until step 5 introduces an explicit demand context.
