# KAIKATA implementation roadmap

18 Dec 2026 · derived from `docs/overhaul-backlog.md` after Phase 0 · steps 5a and 5b added 19 Dec 2026 from the side panel flow spec · state checked against the code on 25 Dec 2026 (see "State on 25 Dec 2026")

Twelve steps, one Claude Code session each. Every step ends green in CI and is useful on its own; you can stop after any step. Steps 1 and 5 fix correctness problems found in the Dec 2026 fixtures and come before the features that would otherwise build on wrong numbers.

## Order and dependencies

| Step | Scope (backlog ids) | Depends on | Size | Exit criterion |
| --- | --- | --- | --- | --- |
| 0 | Merge Phase 0 branch into `main` — done | — | XS | CI green on the PR, merged |
| 1 | Shipping model correctness (S4.0) — done 18 Dec 2026 | 0 | S | `real-cart-2026-12` known gaps closed; other snapshots unchanged or explained |
| 2 | Plan the `app.mjs` split (S1.2, plan only) — done 18 Dec 2026 (executed as step 3) | 0 | S | `docs/app-split-plan.md` approved by you |
| 3 | Execute the split, no behavior change (S1.2) — done 18 Dec 2026 | 2 | M | `app.mjs` and every module the split creates < 800 lines; all tests and snapshots identical |
| 4 | Side panel foundation (S1.1, S1.3, S3.2, S7.1 cart) — done 18 Dec 2026 | 3 | M | Full cart run in the panel without opening the web app |
| 5 | Demand model: per-product demand, multi-offer fill — done 18 Dec 2026 | 1, 3 | M | Swamp case plans 21 of 21; fuzz gate equal for single-offer demands |
| 5a | Panel step shell (flow spec, 19 Dec 2026) — done 20 Dec 2026 (PR 69, review fixes PR 71, extension 2.2.1) | 4 | M | One open step at a time in the panel; tab and website unchanged |
| 5b | Live "In cart" badge, remove the floating wants-page box — done (extension 2.3.0) | 5a | S | Seller-page rows show In cart after an add (before/after capture as fixture) |
| 6 | Wants lists and Wizard reader (S2.1–S2.3, S3.1) — 6A–6C done 20 Dec 2026 | 4, 5 | M | Dropdown lists all wants lists; Wizard result enters optimizer; per-want constraints are explicit |
| 7 | Headroom, flags, savings vs Wizard (S4.1, S4.2, E8) — partly: the saving against the Wizard result is built; headroom and the 25 EUR / 100 EUR flags are not | 1, 6 | M | Flags with euros at stake on the 2026-12 fixtures |
| 8 | Targeted capture (S5.1, S5.2) — done 21 Dec 2026 (extension 2.8.0, "Check seller stock"); it checks the sellers of the order, not flagged ones, because step 7's flags do not exist | 7 | M | One budgeted, cancellable run over flagged sellers |
| 9 | Price guide ingestion (E8 trend prices) — implemented 20 Dec 2026 | 4 | S | Printing-specific lookup, compact daily cache, stale-data result; tested on the subset |
| 10 | Pickup optimizer (S2.4, S6.1–S6.3) — not built | 5, 8, 9 | L | Acceptance gate (backlog, Optimization approach) passes |
| 11 | Independent audit — done 25 Dec 2026, widened to everything merged since 3.0.0 began (PR 139); step 10 did not exist to audit | 10 | S | Findings report; confirmed bugs fixed or ticketed |
| 12 | Extras and language (S7.3, remaining E8) | 6 | S each | Chosen by real use |
| 13 | Guided-flow UI/UX overhaul — built ahead of step 10 as the three-step panel (Cart, Plan, Apply; 3.0.0); never checked on live Cardmarket | 10 | L | Panel picks its phase from state; journey in `docs/ui-journey-notes.md` implemented and checked in a real browser |

Steps 2 and 1 can run in parallel; step 9 can run any time after 4. Steps 5a and 5b come from the side panel flow spec (19 Dec 2026, Claude Doc "KAIKATA side panel flow spec") and can run before step 6.

**Capacity audit correction (21 Dec 2026):** the Step 6C adapter creates separate demands for selected wants rows, so `optimizer-search.mjs` treats `(sellerIndex, itemIndex)` as shared stock across every demand. Narrower overlapping demands are seeded first; partial allocation is reported per demand, savings are suppressed, and incomplete plans cannot be confirmed. See the `demand-fill.mjs` feasibility contract and `tests/listing-capacity.mjs`.

**Flow spec decisions that bind later steps (19 Dec 2026):**
- The panel flow is Cart → Lists and preferences → Sync seller stock → Plan → Seller walk → Verify and lock in. The optimizer runs before the seller walk; the walk only executes the plan's add rows. A plan with add rows stays on the walk on every page until "Done adding, check my cart" (2.2.1).
- The side panel never fetches Cardmarket pages: a fetch from the panel gets HTTP 403 (tested by Kevin). Captures keep running in content scripts on Cardmarket tabs (step 8).
- A seller page visibly changes after an add (toast, header cart count, row), so a live "In cart" badge is feasible (step 5b). The cart re-read stays the final check.
- At most two wants lists: the first is required, the second is always a pickup list and stays hidden until step 10 (step 6).
- The floating wants-page box goes; only the row marks stay (step 5b).
- Headroom shows in the sync step's seller ranking; 25 EUR / 100 EUR warnings in the plan and lock-in steps (step 7).

## State on 25 Dec 2026

Checked against `main` at 3.2.0 (commit 804fe85) during the audit of roadmap step 11.

**On `main`:** 3.0.0 three-step panel (Cart, Plan with the seller check, Apply; shipments, Swap, Keep, Undo, "Plan without this offer", planning again with cards in the cart), 3.1.0 price history and card pictures, 3.2.0 Price Guide screens. The GitHub Pages website was retired on 24 Dec 2026; KAIKATA is the extension only.

**In open pull requests, not merged:** 139 first (this audit as 3.2.1: ten fixes, the 23 Dec 2026 capture as fixtures), then 135 (cleanup, shorter CLAUDE.md; takes 3.2.2), 136 (3.3.0 "Before you buy" in Plan), 137 (3.4.0 sudden price jumps), 138 (3.5.0 both Cardmarket buttons open the panel).

**Steps that differ from the table's original plan:**
- Step 13 was built before step 10. The flow-spec decisions below describe six steps; the panel has three since 3.0.0, and the seller walk is the Apply list.
- Step 7 exists only as the saving against the Wizard result. There is no headroom calculation in `src/`.
- Step 10 (pickup list, second wants list) is not started. Wants-list cards outside the cart are listed, not optimized.
- The "Watchlist and alerts" track: A1 to A4 are built. A5 and A6 were not checked in this audit.

**Audit of 25 Dec 2026 (step 11).** Five reviewers that had not seen the code being written tried to break the optimizer, seller stock and demand fill, the plan choices, the Apply list and the price screens. Every finding was run again before it counted. Fixed in PR 139, each with a test that fails without the fix:
1. "Show" on a card to keep opened `/Users/undefined`.
2. The Plan screen waited forever when a saved shipment count was out of reach after the offers were read again.
3. The extra shipment of a swap was lost when the card was swapped a second time.
4. The Undo of a message brought back a plan with a sold offer.
5. The Apply list named a card to remove as the next press.
6. No price alert before the new daily file arrived (guide prices now count for 36 hours).
7. A price alert on the trend, and two alerts for one card on one day (now the lowest offer only).
8. The trustee fee was one cent too high on some values (112.00 € at 0.5 %).
9. A want that must not be signed or altered rejected every plain stock offer.
10. A wants row without a usable quantity or printing took its card out of the plan and showed its price as a saving.

**Open after the audit, each needs a decision before more is built on it:**
- Cheapest plan: with several copies per card the search still misses plans (worst case found 16.75 € on 182.80 €), and the order of the sellers can change the total. An exact calculation now runs after the search and takes over when it finds a cheaper plan (`src/exact-plan.mjs`, version number open).
- Shipping: when two sellers of one country show different prices for one method, the higher price is used for both, so a plan can come out dearer than the cart (0.61 € in the failing cart).
- (Solved in 3.2.2: the Wizard's shipping price includes the trustee fee, so an unchanged Wizard parcel gets none on top.)
- A stock offer without a product ID joins the last cart version of its card whatever its name (Swamp V.1 offer counted as V.3). Documented as intended; the audit shows the wrong plan it gives.
- (Done after the audit, Kevin's decision of 25 Dec 2026.) A listed card that the Wizard result lacks completely was not counted as missing. It is now named, and the plan stays incomplete until a seller's page shows a copy or the row is left out in Cart.
- The limit of three versions per card and seller can drop the listing that covers the wanted copies.
- For a row whose minimum condition the user chose, a proven sale is neither applied nor named.
- The figure beside a swap is often not what the press does (never too low, up to 22 € too high).
- "Done" and "Check out" can come from a cart reading that is older than later additions.
- A planned article whose price moved may not be recognized in the cart, which would lead to a duplicate (needs a live check).
- Watchlist: "price hit" means three different things across notification, Home and row; a collector-edition watch shows three prices; editing a watch alerts again the same day; muting during a drop swallows the alert for good.
- Tests that cannot fail: `optimizer-exhaustive.mjs` compares the exhaustive search with itself; the "finished cart" case of `plan-hold.mjs`; no Node test covers `KAIKATA_FIND_OFFER`.

**Only a check in a real browser on live Cardmarket can confirm:**
1. The three-step flow from a real cart and from a real Wizard result to the last press of Apply. It was never run live since 3.0.0.
2. "Show" in Apply: a card to keep, and sellers or cards with a comma, an apostrophe or "(V.2)" in the name.
3. What the cart shows after a planned article changed its price, and after the last copy of an offer went into the cart.
4. One article ID in two cart rows (part of a listing in the cart).
5. An offer on page 2 of a seller's page: does "Show" say "Not found"?
6. The background worker waking up and a real desktop notification for a price alert.
7. When Cardmarket publishes the daily price file, measured over several days.
8. Confirming a plan while the shipment search is still running.
9. Whether saved personal filters show in the seller page's filter form.
10. The price alert at 36 hours on a morning before the new file is there.

The automated browser tests are paused (local note in `AGENTS.md`); this audit ran the Node tests only (104 of 104 pass).

## Watchlist and alerts

Proposed independent track for [E9](overhaul-backlog.md#e9-watchlist-and-price-alerts). Existing steps retain their priority. A1–A3 deliver a single-card guide alert on refresh. A4 can proceed after A1 independently of guide ingestion.

Use GPT-5.4 in Codex at standard speed. Medium reasoning suits local state and UI work. Use high reasoning for matching, financial comparisons and service design because false alerts, incorrect totals and data exposure carry higher risk.

Paste this shared prompt with one task row below.

```text
Read AGENTS.md, CLAUDE.md and E9 in docs/overhaul-backlog.md. Check the current extension and static app against the roadmap before starting. Complete only the selected E9 task and its acceptance criteria. Reuse existing helpers, keep uncertain data visible, and avoid live marketplace automation. Add deterministic fixture tests, run the relevant repository checks and report results and any unverified browser behavior.
```

| Task | Requires | Reasoning | Task prompt |
| --- | --- | --- | --- |
| A1 | Existing Wants capture | Medium | Implement local watch rules and entry points. Verify persistence after reload, duplicate handling, distinct printings and no-cart use. |
| A2 | A1, step 9 | Medium | Implemented 20 Dec 2026: evaluate exact-printing low and trend thresholds in integer cents, keep foil metrics separate, reject stale or missing prices, and return structured market signals with guide dates. |
| A3 | A2 | Medium | Implemented in 2.6.0. [Local alert history and optional desktop notifications](watchlist-a3.md) consume A2 and A4 results. |
| A4 | A1 | High | Match user-captured offers against saved rules. Test partial quantities, unknown filters and stale captures. Connect to A3 when available. |
| A5 | A4, shipping model and optimizer | High | Calculate delivered and combined opportunities. Test unchanged shipping, a tracking threshold crossing, trustee changes and incompatible comparison baskets. |
| A6 | A3, A4 for listing alerts | High | Write a feasibility note only. Compare authorized feeds and delivery channels, verify terms and coverage, and document failure handling and privacy. Do not deploy or send messages. |

A1 foundation is implemented in `src/watchlist.mjs` with persistence and validation tests in `tests/watchlist.mjs`. A1b adds the modular management view and Cardmarket Wants/product-page entry points in `src/watchlist-ui.mjs` and `extension/watchlist-content.js`. It keeps the A1 saved rule contract and does not add alerts, price ingestion or optimizer behavior.

A2 is implemented in `src/watchlist-signals.mjs`. It reuses Step 9's cache and lookup, requests exact watched product ids, and returns per-entry threshold outcomes with guide date and freshness. Paused rules, delivered-total targets, stale data, unknown dates, and missing or zero metrics cannot trigger. These are aggregate market signals; seller filters and delivered costs remain unsupported until later work.

## How to use the prompts

Start a new session per step on an up-to-date `main`, paste the shared preamble followed by the step prompt. The prompts for later steps were written before the earlier ones landed: the preamble tells the session to check them against the repo and report contradictions before coding.

### Shared preamble (paste before every step prompt)

```text
You are working on KAIKATA, a Cardmarket cart optimizer (vanilla JS ES modules, no build step, GitHub Pages web app + MV3 Chrome extension).

Before anything else:
1. Read CLAUDE.md, docs/overhaul-backlog.md and docs/implementation-roadmap.md.
2. Branch from the latest main. Run `bash tests/run-all.sh` and confirm it is green.
3. Compare this prompt with the repo. If files, functions or earlier steps differ from what the prompt assumes, list the differences and propose an adjusted plan before writing code.

Rules for every step:
- No build step, no new runtime dependencies. Logic goes into pure modules under src/ or extension/ with Node tests; UI code stays thin. Do not add logic to src/app.mjs.
- Tests never load Cardmarket. Use the fixtures in tests/fixtures/ (pages-2026-12/, real-cart-2026-*.txt, price-guide-2026-12.json). New captures go to _private/ and through scripts/anonymize-page.mjs before commit; never commit raw pages.
- Add every new test file to TEST_FILES in tests/run-all.sh.
- Existing snapshots (real-cart.mjs 211.69 EUR, optimizer-seller-moves fuzz) must stay identical unless the step says otherwise; any change must be explained in the PR.
- Anything that loads Cardmarket pages must be user-triggered, sequential, 2–4 s apart, and stop on 429/login/challenge.
- When done: update CLAUDE.md (status, tests, file structure) and add a dated entry to the backlog's revision log; commit, push, and open a PR to main describing what changed, the test results, and anything left open.
```

### Step 0 — Merge Phase 0

No session needed: open a PR from `claude/practical-fermi-r7f7s3` to `main`, check that the new Tests workflow runs green, merge.

### Step 1 — Shipping model correctness (S4.0)

```text
Task: make KAIKATA's per-seller shipping and trustee costs match what the seller actually offers (backlog S4.0).

Context: tests/real-cart-2026-12.mjs logs two known gaps on a real cart:
- Seller06 (Italy) offers only "DPD EXPRESS A0" tracked parcel 8,80 EUR in its cart dropdown, but the model prices it with the table's "Postapriority Internazionale" letter (4,88 EUR, 6,17 EUR at 21 cards). Cause: src/shipping-calibration.mjs buildSellerShippingRecords keeps all table rows for every seller ("Table rows stay in every list"), and calculateShippingCost picks the cheapest eligible row.
- Seller10 (Netherlands, "Brievenbuspakje met Track & Trace", 34,99 EUR) pays 0,35 EUR trustee in the cart; the model gives 0,18 (src/shipping.mjs calculateTrusteeFee: 0.5% tracked, 1% registered). Seller06 pays 0,05 EUR trustee on 9,03 EUR, below the 25 EUR threshold the model assumes.

Do:
1. When a seller's dropdown was read (seller.observedShipping), restrict that seller to the methods its dropdown lists (selected method + category options). Table rows remain the fallback only for sellers whose dropdown was not seen and for card counts/values outside what the dropdown shows (the dropdown reflects the current cart weight; keep table rows for heavier subsets only if the dropdown cannot say). Write down the rule you choose and why in the module header.
2. Investigate the trustee mismatches from the two fixtures' rawText (and tests/fixtures/real-cart-2026-09.txt). Derive the rule from evidence, not guesses; if the evidence does not determine it, prefer the observed fee for the cart's own selection and report the open question.
3. Turn the logged gaps in tests/real-cart-2026-12.mjs into assertions (model = cart for all 10 sellers on the cart's own selection).

Acceptance:
- real-cart-2026-12: all 10 sellers' shipping, method and trustee equal the cart.
- real-cart.mjs (2026-09) total and seller set unchanged, or the PR explains each difference with the seller's dropdown as evidence.
- shipping-calibration.mjs tests cover: dropdown-only seller, seller without dropdown, heavier subset than the cart, threshold offers still ignored.
```

### Step 2 — Plan the app.mjs split

```text
Task: produce docs/app-split-plan.md, a plan to split src/app.mjs (≈3,100 lines) into modules of under 800 lines each, as the first part of backlog S1.2. Do not move code in this step.

The plan must:
1. Map every top-level function and state object in src/app.mjs to a target module, grouped by responsibility (state, import/review, optimization orchestration, result rendering, plan confirmation/bridge, formatting helpers). Name each module and its exports.
2. Separate pure logic (testable in Node, reusable by the extension side panel) from DOM code. List logic that should move into existing pure modules (optimizer-search, plan-cuts, candidates, shipping*) instead of new ones.
3. Define how `__testing` exports stay available so existing tests keep working unchanged (tests import `__testing` from src/app.mjs today).
4. Order the moves into small commits, each leaving tests green, starting with leaf helpers.
5. Note what the side panel (step 4) will need: which modules it imports, which DOM pieces it replaces, and how state moves from module globals to a store that can be backed by chrome.storage.local.
6. List risks (circular imports, implicit globals, event wiring) and how each commit is verified.

Acceptance: the plan accounts for every function in app.mjs (include the inventory as a table); no code changes besides the new doc.
```

### Step 3 — Execute the split

```text
Task: split src/app.mjs following docs/app-split-plan.md, with no behavior change (backlog S1.2).

Do the moves in the plan's commit order; after each commit run `bash tests/run-all.sh`. Keep src/app.mjs as the entry point that wires modules together and re-exports `__testing` with the same members.

Acceptance:
- `app.mjs` and every module the split creates are under 800 lines. `src/parser.mjs` (1,312 lines) is out of scope; a parser split is a separate, later step.
- All tests pass with unchanged snapshots (real-cart 211.69 EUR, fuzz results, plan snapshots).
- index.html works served statically (`python3 -m http.server`): paste a fixture from tests/fixtures/, optimize, and compare the result strip before and after the split; include a screenshot pair in the PR (Playwright is preinstalled).
- No new logic. If you find bugs, note them in the PR and leave them.
```

### Step 4 — Side panel foundation

```text
Task: host KAIKATA in the extension's Chrome side panel (backlog S1.1, S1.3, S3.2, S7.1 for the cart page).

Do:
1. extension/manifest.json: add the "sidePanel" permission and a side_panel default_path; the toolbar action opens the panel on cardmarket.com pages (chrome.sidePanel.setPanelBehavior). Bump the extension version.
2. The panel page loads the same src/*.mjs modules as the web app (copy step or relative path: pick the simplest approach that keeps one source of truth without a build, and document it). The GitHub Pages app keeps working unchanged.
3. Cart read in place (S3.2): a "Read cart" button asks the content script on the active cart tab for extractCartPayload (message passing, not the URL hash). Page fetching stays in content scripts; the panel never fetches Cardmarket itself.
4. One versioned state store over chrome.storage.local (S1.3). Migrate existing cartforge* keys once; plan schema v1 and v2 still load. Web-app localStorage plans are not migrated (documented loss).
5. Page health (S7.1, cart): the cart extractor checks its anchors (section[id^="seller"], article rows with data-article-id) and reports "Cardmarket page changed" instead of partial data.
6. The panel shows the recognized page type (wants list, Wizard results, seller offers, cart, other) from the active tab URL.
7. Confirming a plan in the panel stores it where content-script.js reads it, so cart row marks keep working.

Tests: Node tests for the store (migration, versioning) and page-type detection; a Playwright check that loads the unpacked extension in Chromium against tests/fixtures/pages-2026-12/cart.html is welcome if it works headless, otherwise document a manual test script in the PR.

Acceptance: a full run (read cart → review → optimize → confirm → row marks) works in the panel without opening the web app; the web app still passes all tests.
```

### Step 5 — Demand model: per-product demand and multi-offer fill

```text
Task: fix two demand-model limits found in tests/real-cart-2026-12.mjs, before wants lists build on them.

Problem:
- buildOfferGroups groups offers by getComparableDisplayName, which strips a trailing "(...)", so Swamp (V.1)/(V.2)/(V.3) become one "Swamp" demand.
- The optimizer selects exactly one offer per group (selection indexed by group), so a demand larger than any single listing cannot be met (21 Swamps, best listing has 7). Default desired quantity is 1 per card.

Do:
1. Introduce an explicit demand list: each demand has a key (idProduct when known, else the exact card name incl. version suffix, else the comparable name for legacy paste input), a quantity, and an offer filter (condition/language/foil/expansion). Keep the current behavior available for cart input where the user has not set variant preferences, and document exactly when versions merge.
2. Let one demand be filled by several offers (possibly several sellers), each up to its available quantity. Extend optimizer-search moves accordingly (move k copies, split/merge fills) without breaking the seller add/remove moves.
3. Keep scoring (shipping by weight and value per seller) unchanged.
4. Item-level productId: capture data-product-id in the extension cart extractor (extension/content-script.js extractItem) and carry it through the importer.

Acceptance:
- On real-cart-2026-12 with desired quantities equal to the cart, the plan covers 21 of 21 Swamps and equals the cart total (336,53 EUR after step 1's fixes).
- For inputs where every demand is satisfiable by one offer, results equal today's on the 300-cart fuzz set and real-cart.mjs (211.69 EUR).
- New fuzz: demands requiring 2–3 offers vs brute force on small instances; report the match rate.
- Performance: 35 cards / 150 offers / 6 sellers stays under 1.5 s in Node.
```

### Step 5a — Panel step shell (done 20 Dec 2026)

Built in PR 69 (2.2.0) with the review fixes in PR 71 (2.2.1); kept for reference.

```text
Task: turn the side panel into a step-by-step flow with one open step at a time (side panel flow spec, 19 Dec 2026). Build only the shell and route the existing views into it.

Steps: cart → lists (lists and preferences) → sync (seller stock) → plan → walk (seller walk) → verify (verify and lock in). Finished steps collapse to a one-line summary, upcoming steps are hidden, one sticky primary button per open step.

Do:
1. New pure module src/panel-steps.mjs:
   - deriveStep(state, pageType) returns the current step from existing state, no new source of truth: no parsed cart → cart; cart parsed but not yet accepted for the flow → lists; no usable captures → sync; captures but no confirmed plan → plan; confirmed plan with add rows and page type = seller offers → walk; confirmed plan and page type = cart → verify. A plan without add rows skips walk.
   - stepSummary(stepId, state) returns the summary line of a finished step, e.g. "Cart · 35 cards · 23 sellers · €336.53".
   - Reopening a finished step is UI state only; it never deletes captures, preferences or the plan.
2. Panel DOM, only when host.surface === "panel" (tab and website stay exactly as they are):
   - A step bar of 6 dots under the page chip (done / current / upcoming).
   - One card per step; finished steps render as a collapsed summary button (tap to reopen); upcoming steps hidden.
   - Move existing sections into the step cards instead of duplicating them: input/import → cart; desired-cards review incl. variant preferences → lists; wants-stock checklist and candidate status → sync; impact card, results and seller plan → plan; confirmed-plan add rows for the active seller → walk; cut lists and confirm → verify.
   - One sticky primary button at the bottom of the open card, existing button classes.
3. Wire deriveStep into rendering through ui.render() (never import render), and add the open step to kaikataPanelStateV1 so a reload returns to it.

Constraints:
- No changes to the optimizer, shipping, candidates, parser or extension content scripts.
- The panel never fetches Cardmarket (HTTP 403). Cart data only via host.readActiveCart().
- Existing styles.css tokens only (--accent, --status-positive, --text-muted, --bg-panel, --line); panel 360–450 px, single column.
- Escape all page/user text with escapeHtml / escapeAttribute.
- Out of scope: live "In cart" badge and wants-page box (5b), headroom (7), capture from the panel (8), pickup list (10).
- Bump extension/manifest.json to 2.2.0 with a CHANGELOG.md entry.

Files: new src/panel-steps.mjs, tests/panel-steps.mjs; change src/panel-flow.mjs, index.html (step containers, hidden outside the panel), styles.css, tests/run-all.sh, extension/manifest.json, CHANGELOG.md, CLAUDE.md.

Acceptance:
- In the panel exactly one step card is open; finished steps show a summary row; upcoming steps are hidden.
- With the 2026-12 cart fixture, after Read cart the panel opens lists with the summary "Cart · … cards · 10 sellers · €336.53".
- With a confirmed plan that adds cards at a seller, switching to that seller's offers page opens walk; switching to the cart opens verify.
- Reopening a finished step and going forward keeps captures, preferences and the plan; a panel reload restores the open step.
- Tab and website render identically to before (scripts/dom-snapshot.cjs --compare, local).

Tests: tests/panel-steps.mjs (pure): deriveStep for every step and page type, plan without add rows skips walk, stepSummary texts, reopen leaves derived data unchanged. Locally: node scripts/package-extension.mjs --no-zip && node scripts/panel-e2e.cjs.
```

### Step 5b — Live "In cart" badge, remove the floating wants-page box

Implemented in extension 2.3.0. The anonymized before/after captures are represented by `tests/fixtures/seller-additions-2026-12/`. A planned row changes to `In cart ×N` only after a user-initiated Cardmarket add causes that row's stock to fall and the cart indicator and total to rise. A disappearing row is not counted as zero stock. `cartforgeAddProgressV1` reports copies to the panel walk. Re-reading a cart with only confirmed additions at the planned article prices preserves the original plan; other row changes restart review. The floating wants-page box is removed, with ADD row marks retained. User-triggered single-seller stock loading and current-page capture are available from the panel Sync step; Step 8 remains the targeted multi-seller capture flow.

### Step 6 — Wants lists and Wizard reader

**Progress (20 Dec 2026):** 6A implements pure readers for the wants-list table, Move/Copy list discovery, and detailed Wizard results. The readers parse the 2026-12 fixtures (12 wants / 30 copies; 13 lists; 10 sellers / 30 copies; 276,83 € articles + 59,45 € shipping = 336,28 €), warn on missing data and reconciliation errors, and have Node regression tests. 6B now calls them through a DOM-only content-script reader and provides persistent panel review, list selection, read timestamps and 24-hour warnings. Captures remain separate from cart/plan state. 6C should apply want restrictions and quantities to the demand model and feed Wizard results into optimization. Other-list counts stay unknown until their pages are read.

```text
Task: read wants lists and Wizard results in the side panel (backlog S2.1, S2.2, S2.3, S3.1).

Fixtures: tests/fixtures/pages-2026-12/wants-list.html, wizard-results.html; facts are in tests/page-fixtures-2026-12.mjs and the backlog revision log.

Do:
1. Pure parser extension/cartforge-wantslist-parser.js (same tiny HTML tree as cartforge-wants-parser.js; parse by structure and attributes, not English labels where possible): list id and name, "N Wants - M Cards", per row amount, card name, idProduct (image path /1/<idExpansion>/<idProduct>/), expansion or Any (/Cards/ vs /Products/Singles/ link), languages, min condition, foil/signed/altered (Any/Yes/No), Buy Price, Email Alarm, idWant. Unparsed fields become warnings, never silent drops.
2. Other lists come from the Move/Copy dropdowns (names + ids, no counts); counts need the list page itself. S2.1 dropdown: name and card count where known, "not read yet" otherwise; last selection remembered.
3. S2.2: opening a wants-list page refreshes that list for free; "read 2 h ago" + Refresh; warning when older than 24 h.
4. Wizard reader (S3.1): pure parser over detailed-result-card blocks (seller link, item location, idArticle/amount inputs, card table); totals must match the summary strip within 0.01 EUR (fixture: 336,28 EUR). Never treat the logged-in user as a seller (the buyer appears under "Sellers with the Most Cards" on the wants page).
5. Wire into step 5's demand model: required demands come from the Wizard result or cart; the wants list supplies details and quantities per row (amount overrides the default of 1). An offer violating a want's details is never used for it.

Acceptance: parsers pass on the fixtures (12 wants / 30 cards; Wizard 10 sellers, 336,28 EUR); dropdown lists all 13 lists in the panel; Wizard result optimizes with no paste.
```

### Step 6B — Panel integration (20 Dec 2026, extension 2.4.0)

Built on both dependency PRs: #73 (`78d1eb4`, 6A parsers) and #74 (`6afb8d6`, 5B additions/manual stock capture). The merge preserves both CLAUDE.md updates; neither dependency PR is modified. Combined baseline: 44/44 test files.

The existing panel has an expandable “Wants lists and Wizard review” area. It reads the active detail/results page through content-script messaging, discovers all lists, distinguishes unread lists from known counts, remembers selection, and reviews parsed rows, costs and warnings. On panel startup it reads already-open wants-list pages; while open it reads newly loaded/navigated wants-list tabs. Refresh re-reads the current DOM, with no tab creation, reload, or fetch. Closed-panel navigation is read next time the panel opens. Errors keep previous successful captures. See [the implementation and handoff](step-6b-handoff.md).

### Step 6C — Demand and Wizard optimizer integration (completed 20 Dec 2026)

Recommended: **GPT-6 in Codex, standard speed, high reasoning**. Quantity mapping, restrictions, and observed shipping/trustee values can change correctness and financial comparisons; use deterministic fixtures and preserve legacy snapshots.

Original starting prompt (retained for scope and traceability; implementation is complete):

```text
Implement KAIKATA roadmap Step 6C. Read AGENTS.md, CLAUDE.md,
docs/overhaul-backlog.md, docs/implementation-roadmap.md and docs/step-6b-handoff.md.
Start from the reviewed combined 6A + 5B + 6B changes and confirm the full test baseline.

Connect the selected captured wants list (kaikataPageCapturesV1) to explicit
per-want demands, quantities and restrictions. Required cards still come from
cart or Wizard results; the wants list supplies their details and quantities.
Do not silently treat missing or unparsed restrictions as unrestricted. Preserve
printing/version distinctions and expose ambiguous matches for review.
Convert captured Wizard sellers/articles into the existing import/optimization
path. Preserve observed costs and missing trustee/shipping-method uncertainty;
do not invent zero fees or claim savings caused by model error.

Preserve the cart-only optimizer snapshots, website and standalone tab behavior,
panel step flow, Step 5B seller-walk progress and manual stock capture. No UI
redesign, pickups, background requests, or direct panel fetches to Cardmarket.

Add fixture and adversarial tests for quantities, ambiguous matching, all want
restrictions, malformed captures, Wizard intake and cart-only regressions.
Register new tests in tests/run-all.sh. Run the full suite, package the extension,
and run fixture browser integrations where available. Update docs/changelog/version.
Commit and push a new codex/ branch and open a draft PR. Report limitations and
what Step 7 can safely assume about Wizard costs.
```

### Step 7 — Headroom, flags, savings vs Wizard

```text
Task: show where extra cards are cheap without loading pages (backlog S4.1, S4.2, E8 "Savings vs Wizard").

Do:
1. Pure headroom(seller, plan) in a new module: cards and euros left before the next price step (weight brackets 4/17/40 cards and estimate above; value caps per method incl. 25 EUR and 100 EUR steps; uses the seller's own methods from step 1).
2. Flags (S4.2): headroom flags and consolidation flags (a seller supplying 1–2 cards whose shipping exceeds the price gap to buy those cards at sellers already in the plan). Rank by euros at stake; each flag states its euros and reason. No page loads.
3. Savings vs Wizard: when the input is a Wizard result, show plan total vs Wizard total on the same data; never show savings that come only from model error (test: the Wizard plan itself re-scored equals the Wizard total within 0.05 EUR per seller on the fixture).
4. Panel UI: seller rows show "+N cards, +X EUR before shipping goes up"; a ranked flag list with a disabled "Check offers" button (wired in step 8).

Acceptance: on pages-2026-12 (Wizard + cart) flags appear with euros at stake; headroom unit tests cover each bracket and value step; no fetch code added.
```

### Step 8 — Targeted capture

**Implemented in extension 2.8.0 (21 Dec 2026):** Until Step 7 flags exist, the panel checks every named seller from the cart or fresh Wizard result against the selected Wants list. It previews up to 40 pages and spacing time, then runs sequentially in an existing Cardmarket tab's content script. Fresh complete same-list captures and confirmed zero-hit captures are reused; partial captures are fetched again. A shared storage lock blocks a second run across tabs, heartbeats each page, and can be cancelled from the panel. Navigation or closing the Cardmarket tab reports how many sellers were saved. The existing optimizer receives only validated offers and keeps selected Wants restrictions in force. Manual single-seller capture remains available.

```text
Task: capture offers from all named cart or Wizard sellers in one bounded run until Step 7 flags exist (backlog S5.1, S5.2), extending walkWantsPages in extension/cartforge-wants-parser.js.

Do:
1. "Check offers" builds a fetch plan from every named cart or Wizard seller and the selected Wants list, using the "Articles on My Wants List" URL (?idWantslist=<id>&sortBy=name_asc). Show page count and estimated time before starting; budget default 40 pages. After Step 7 flags exist, limit the plan to flagged sellers.
2. Run it in the content script of an open cardmarket.com tab, sequentially, 2–4 s apart, cancellable, stopping on non-200/429/login/challenge and keeping what it got. Progress in the panel.
3. Results go into the existing candidates store (cartforgeCandidatesV1 or its step-4 successor) with the 24 h staleness rule, and into the optimizer via src/candidates.mjs (extend it to the step-5 demand model and to cards not in the cart when they come from a pickup list, tagged as optional for step 10).

Tests: walker with fake fetch/sleep (budget, cancel, 429 stop, partial results), plan building from flags, fixture seller-wants-view.html parse.
Acceptance: one budgeted, cancellable run over flagged sellers; no parallel requests; no background schedule.
```

### Step 9 — Price guide ingestion

```text
Task: ingest Cardmarket trend prices and expose a printing-specific lookup (backlog E8; format and rules documented there). This step does not change optimizer results or panel workflow.

Do:
1. `src/price-guide.mjs` joins `price_guide_1.json` and `products_singles_1.json`, retains requested products and their printings, and exports `lowFor({ idProduct, foil })`, `trendFor({ idProduct, foil })` and `printingsOf(idMetacard)`. Missing or zero prices are unavailable; do not substitute averages.
2. `loadPriceGuide` uses injected fetch and local-storage adapters, caches only requested products and printings under `kaikataPriceGuideV1`, refreshes after 24 hours or when requested coverage expands, and returns stale data plus a warning when a refresh fails. The extension manifest permits the two public downloads. No panel workflow or optimizer wiring is part of this step.
3. Deterministic tests use `tests/fixtures/price-guide-2026-12.json` (generated by `scripts/price-guide-subset.mjs`) and fake downloads/storage.

Acceptance: trend lookup for every referenced fixture product; missing and zero trends are unavailable; printing distinctions are preserved; cache is compact and deterministic; optimizer behavior is unchanged. The committed 233-product fixture subset is about 67.9 KB of product entries; a two-product request plus its related printing serializes to 357 bytes in the deterministic test.
```

### Step 10 — Pickup optimizer

```text
Task: add optional pickup cards under a price ceiling (backlog S2.4, S6.1, S6.2, S6.3; read "Optimization approach" and "Open questions" 5 in the backlog first).

Do:
1. Pickup lists: exactly one required list, any number of pickup lists; a card on two lists counts once with the stricter details.
2. Ceiling per pickup card: its Buy Price if set, else trend of the offered product + 0.40 EUR + 12% of trend (both settings); no ceiling → never taken.
3. Objective: cards + shipping + trustee − Σ ceilings of pickups taken; new moves add/drop pickup, swap a required card to a seller with headroom; seed with the Wizard plan.
4. S6.2 explanations per seller: pickups, prices, ceilings, added shipping and trustee for the set; rejected flagged cards with a reason. S6.3: prefer fewer shipments within X EUR (default 1 EUR).

Acceptance gate (all four, on real-cart fixtures and the 300-cart fuzz set): (1) no pickups → totals equal step 5's optimizer; (2) per seller, pickups' combined added cost ≤ sum of their ceilings; (3) removing any single pickup does not lower the score; (4) never worse than the Wizard seed. Add a test per point; include the six calibration scenarios A–F from open question 5 as unit tests of the ceiling rule.
```

### Step 11 — Independent audit (done 25 Dec 2026, see "State on 25 Dec 2026")

```text
Task: audit the optimizer changes from steps 5 and 10 for correctness. Read-only first: do not change code until you have reported findings.

Review src/optimizer-search.mjs, the demand model, the pickup objective and their tests against the backlog's acceptance gate. Look for: objective terms that double-count or miss shipping/trustee steps, moves that can violate available quantities or want details, cases where the Wizard seed is not preserved, non-determinism, and tests that cannot fail. Write adversarial cases (small enough for brute force) and run them.

Deliver: a findings list ranked by severity, each with a failing input or a reason it is only plausible. Then fix confirmed bugs in separate commits with a regression test each, and list the rest as open items in the backlog.
```

### Step 12 — Extras and language

```text
Task: implement one item from the backlog's E8/E7 list per session, chosen after real use: S7.3 language-independent parsing (needs a German capture: save the same four pages with Cardmarket set to Deutsch, anonymize, add a fixture test), seller exclusion list, shipping table staleness warning (>90 days since shipping_data.json _meta.updatedAt), plan history (last 5 confirmed plans). Keep each item to its own PR with tests.
```

### Step 13 — Guided-flow UI/UX overhaul (parked until step 10 is done)

Start this step only when steps 6 to 10 are merged. Everything the owner wants is written down in `docs/ui-journey-notes.md` (journey, critique of the first Figma draft, open questions) and `docs/designer-brief.md` (product and feature inventory); do not re-ask it.

```text
Task: turn the side panel into a guided flow (see docs/ui-journey-notes.md): empty start state that says what to do, wants-list selection, "data loaded, approve fetching", then a seller-by-seller walk whose content follows the active seller tab.

Do:
1. Re-read docs/ui-journey-notes.md and docs/designer-brief.md; compare the journey table with what steps 6-10 actually built and list the differences before coding. Ask the owner for the designer's frames if they exist.
2. Derive the phase from state (page type, cart loaded, lists chosen, capture status, plan), not from tabs. Pure module for the phase logic with tests; UI stays thin.
3. Seller walk: match the active tab's seller to the plan and show cards to add and remove at that seller; no automatic cart edits.
4. Decide the open questions in the notes with the owner first (tab navigation, what the walk shows, currency format, dark theme).

Acceptance: a first-time user can go from an empty panel to confirmed marks without a manual; phase logic tested on the 2026-12 fixtures; existing snapshots unchanged; real-browser check with scripts/panel-e2e.cjs extended for the new flow.
```

### Step 6C — Demand and Wizard optimizer integration (20 Dec 2026, extension 2.5.0)

`src/offer-demand-adapter.mjs` adapts `kaikataPageCapturesV1` into one explicit demand per captured want row, matching only cards already present in the cart or Wizard result. It applies quantity, product printing/expansion, language, minimum condition, foil, signed and altered constraints. Unknown or absent fields block affected offers and appear in the panel; a user can explicitly allow a row with unresolved fields. Wizard sellers/articles enter through the existing extracted-cart importer, and Wizard copy quantities are retained. The captured shipping price is carried as an observed fixed charge; trustee is explicitly unknown and excluded from known-cost subtotals. Savings are suppressed for Wizard plans with unknown trustee fees.

The cart-only flow and optimizer snapshots stay unchanged. `tests/offer-demand-adapter.mjs` covers the wants/Wizard fixtures plus adversarial missing fields, wrong printings and explicit overrides. The combined suite plus performance passed 53/53; extension packaging passed at 2.6.0 (78 files). Both Chromium panel fixture scripts passed in a separate checkout with cached Playwright. Live Cardmarket remains unverified. Step 7 should not compare savings against Wizard totals until trustee and changed-shipment costs are known or the comparison is limited to complete, equivalent baskets.

Recommended: **GPT-6 in Codex, standard speed, high reasoning** for further optimizer and cost work.

### A4 — Matching captured seller offers

Call `matchWatchOffers(entry, capture, nowMs)` from `src/watchlist-offers.mjs` with a validated A1 rule, one seller's Wants capture or parsed page and a clock in epoch milliseconds. The pure matcher reads no storage. Each row lists rejection and uncertainty reasons, available copies, seller, article, unit cents, capture time and link information. A product path identifies a printing. Only an explicit offer URL identifies a listing.

A match requires one listing covering the full quantity at or below the unit target. Condition and reputation are inclusive minimums. A matching product ID identifies the printing even when its parent metacard is absent. Metacard-only rules require metacard evidence. Older offers missing IDs need review or recapture. Current Wants pages do not supply a reputation percentage or metacard ID. The matcher accepts enriched sellerReputation (0–100) and idMetacard fields.

Check gaps even for matches. Partial pages cannot prove the absence of offers. Missing, future or 24-hour-old evidence cannot confirm a match. Verify stock and price again before buying. Paused and delivered rules do not signal. UI, notifications (A3) and combined or delivered costs (A5) remain separate. Run `node tests/watchlist-offers.mjs` for fixture and boundary cases.
