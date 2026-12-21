Warning: truncated output (original token count: 11110)
Total output lines: 353

# KAIKATA – Cardmarket Cart Optimizer: Development Guide

## Project Overview
A client-side web app that optimizes Cardmarket shopping carts for the lowest total cost by analyzing seller offers, shipping methods, and trustee fees.

**Tech Stack**: Vanilla JavaScript (ES modules), HTML, CSS
**Deployment**: GitHub Pages (static site)
**Latest Release**: v1.0 (May 2026)

---

## Current Status Assessment (updated Dec 19, 2026)

### What's Working Well
✅ **Core functionality**: Parser, optimizer, and shipping logic are solid and well-tested
✅ **Mobile support**: Mobile cart parsing with seller names and country aliases working
✅ **Security**: Proper input escaping (escapeHtml/escapeAttribute) prevents XSS
✅ **Test coverage**: 46/46 test files pass via `tests/run-all.sh`, which runs in CI on every PR (`.github/workflows/tests.yml`, Node 22). The Scryfall test runs the real module with a mocked `fetch`
✅ **UI/UX**: Mobile-responsive design with intuitive workflow
✅ **Card search**: Search functionality in review table (shipped in v1.0)
✅ **Result summary strip**: Final Total, Savings, Sellers Used, Item Count (shipped in v1.0)
✅ **Browser extension**: Extracts structured cart data from Cardmarket, opens in KAIKATA
✅ **Cart row marks** (extension 1.0.3): after a plan is confirmed, every article row on the Cardmarket cart gets KEEP / REMOVE / KEEP n OF m / REVIEW / ? (`extension/cartforge-matching.js`, pure, loaded before `content-script.js`). Rows are matched by card name + collector number + condition + price; unmatched rows are never marked REMOVE. The panel shows a live cut counter and an "All / Only removals" filter. `visibleText` strips mark text, so extraction reads the same data with or without marks
✅ **Wants-page candidates** (extension 1.1.0): `extension/wants-page.js` + pure `extension/cartforge-wants-parser.js` (tiny HTML tree parser + sequential page walker: 2–4 s pauses, ≤15 pages, stop on non-200/429/login/challenge) capture sellers' "Articles on My Wants List" into `chrome.storage.local` `cartforgeCandidatesV1`. KAIKATA fetches them via the bridge (`CARTFORGE_V3_GET_CANDIDATES`, not the URL hash) after a cart import. `src/candidates.mjs` merges them into the offer groups: only cards already in the cart, existing sellers keep their index/calibration, new sellers are appended, prefilter ≤3 per (card, seller) after variant preferences. Candidate offers have `source: "candidate"` and `itemIndex: "cand:<idArticle>"`. Confirmed plan schema v2 adds `decision: "add"` rows (cart fingerprint unchanged); the extension accepts v1 and v2. Cart-only plans are unchanged
✅ **Guided wants-stock flow** (extension 1.2.0): pure `extension/cartforge-wants-flow.js` (loaded on the cart page, the wants pages, and via `importScripts` in `background.js`). Cart extraction reads each seller's wants link (href `/Users/<seller>/Offers/Singles?…&idWantslist=<id>`, id taken from the link) into `seller.wantsUrl` / `seller.wantsListId` and `payload.wantsListIds`, and stores `cartforgeCartSnapshotV1` (card names = KAIKATA's `normalizeOfferKey`). Cart panel: **Wants stock** checklist (loaded X of Y, links, "Next seller →", extra sellers) + a send summary. Wants page: prompt → progress bar → result card with K (cart cards in stock) / J (cheaper than the lowest cart price), "Next seller →", "Back to cart"; "Reload" when loaded < 24 h. Transfer rule (`filterCapturesForTransfer`): captures < 24 h old whose `wantsListId` is in the cart's `wantsListIds`; the rest are counted as `excluded: { stale, otherWantsList }`; no ids → 24 h rule only (`fallback`). KAIKATA sends the ids with `CARTFORGE_V3_GET_CANDIDATES`. `src/candidate-impact.mjs` (pure, optimizer injected) runs cart-only and cart + stock, shows the stock plan only when strictly better (optimizer ranking: fewer unresolved sellers, then lower total), else the cart-only plan unchanged; impact card: improved (€D, adds, new sellers, removals vs the cart-only plan) / nothing better / none (tip). `optimizeCart` results now carry `unresolvedCount` / `resolvedTotal`. Second run on the real cart + 8 sellers / 1,480 offers: ~70 ms
✅ **Automated multi-seller stock sync** (extension 2.8.0, Step 8): “Check seller stock” derives sellers from the current cart or fresh Wizard result and the selected Wants list ID, reuses fresh same-list captures, and previews the seller/page budget and spacing time. One content-script run on an already-open Cardmarket tab sends sequential credentialed GET requests with 2–4 second spacing, a shared 40-page cap, cancellation, live progress, and immediate stop on login, challenge, or rate limit. Per-seller partial results stay in `cartforgeCandidatesV1` and flow into the existing optimizer. Selected Wants rules still filter fetched candidates; manual single-seller capture remains available. No form submission or purchase action is present.
✅ **KAIKATA inside the extension** (extension 2.0.0): `scripts/package-extension.mjs` copies the web app (`index.html`, `styles.css`, `src/*.mjs`, `shipping_data.json`, `sample-cart-mobile.txt`) into `dist/kaikata-extension/app/` next to the extension files and zips `dist/kaikata-extension-<version>.zip` (system `zip`; refuses without a `CHANGELOG.md` entry for the manifest version). Only the packaged `index.html` changes: Google Fonts → `../app-assets/fonts.css` (bundled Geist variable woff2, OFL; also resets Chrome's extension-page `body { system-ui; 75% }` default) and `<script src="../cartforge-wants-flow.js">` before `app.mjs`. `src/host.mjs` is the only transport `app.mjs` uses: on `chrome-extension:` it reads/removes `cartforgeIncomingCartV1`, filters `cartforgeCandidatesV1` with `CartforgeWantsFlow.filterCapturesForTransfer`, writes `cartforgeConfirmedPlanV3` (same envelope/validation as `background.js`), and listens to `storage.onChanged` (captures, new carts); on the website it keeps the URL hash + postMessage bridge + visibilitychange. The toolbar icon and "Transfer to KAIKATA" open or focus the app tab (`CARTFORGE_V3_OPEN_APP`, `runtime.getContexts`, no `tabs` permission); "Open on website instead" keeps the hash route. `?v=` imports work on `chrome-extension://`; Scryfall works via CORS (`*`), no host permission. The website is unchanged
✅ **Cut lists in the web app**: "Sellers not in plan" lists each dropped seller's cards; kept sellers show "Remove from this seller:" (`src/plan-cuts.mjs`, matched by itemIndex)
✅ **Extension + paste flows**: Both normalize into the same review and optimization model
✅ **Optimizer search** (`src/optimizer-search.mjs`): local search with single-card moves, seller removal and seller addition (addition is followed by a removal pass). Matches the brute-force optimum on ~99% of a seeded 300-cart fuzz set; 500-iteration safety limit
✅ **Optimizer performance**: per-seller costs are memoized per `optimizeCart` run (`src/optimizer-score-cache.mjs`). Shipping/trustee estimation was >95% of search time. Seeded random carts 15/60/4, 25/100/5, 35/150/6 run in ~0.06 / 0.26 / 0.9 s in Node. The UI yields a frame before optimizing so "Optimizing" and the disabled button paint
✅ **Shipping data** (refreshed 2026-09-24): 32 origin countries → Germany, with `_meta.updatedAt` shown in advanced details. Keys starting with `_` are ignored by `walkShippingData`. Weight model = Cardmarket's published limits (≤4 cards 20 g, ≤17 50 g, ≤40 100 g, above: `11 + 2.22 × cards` estimate). Known gap: Austria's 75 g tracked letter is only used up to 17 cards
✅ **Shipping calibration** (`src/shipping-calibration.mjs`, pure): the importer parses each seller's shipping dropdown into `seller.observedShipping` (selected method + Letter/Tracked Letter/Tracked Parcel category prices). Per `optimizeCart` run the table is calibrated: a selected method matching a table row updates that row's price for the whole country (disagreement → higher price); an unmatched selected method or a category cheaper than the table becomes a seller-only row. **Per-seller method list (S4.0)**: once a seller's dropdown was read, only its own methods (selected + category entries, at the dropdown's prices) are used; table rows of that country are `fallbackOnly` and count only when none of the seller's rows is eligible (heavier/more valuable subsets, e.g. wants-page candidates). Exceptions: table rows of an offered class with a weight limit below the cart's weight stay eligible (lighter bracket), and a dropdown read at ≥25 € that lists no untracked method leaves the table's untracked rows eligible (Cardmarket hides them from 25 €). Sellers without a dropdown or with only a threshold offer keep the plain table. Rule and reasons are in the module header; `calibration.restricted` lists restricted sellers. `calculateShippingCost` picks the cheapest eligible row by weight and value. The optimizer never gives a seller more cards than its cart holds (except via candidates). Threshold offers ("free over 100€", €0 prices) are ignored, since they would make smaller subsets free. Corrections are listed in advanced details
✅ **Duplicate extension rows**: the extension keeps the clean row of nested row elements; `dedupeItems` drops flattened copies (`^\d+x\S`, no newline) when a clean row for the same card + collector number exists, and only collapses exact repeats (never two different listings)
✅ **Unresolved sellers**: scores rank lexicographically by `unresolvedCount`, then `resolvedTotal`, then seller count, so an Unknown-country seller (total = Infinity) no longer stalls the search. `score.total` and the UI are unchanged
✅ **Default desired quantity = 1** per card; the collapsed row shows `· N in cart` when the cart holds more copies. The extension overlay shows `Keep X of N` when the plan keeps fewer copies than the cart row

✅ **`app.mjs` split** (S1.2, 18 Dec 2026, `docs/app-split-plan.md`): `src/app.mjs` is now the entry point only (~150 lines: `boot`, `render`, `ui.render = render`, `__testing`). The one `state` object, `elements` and the `ui` bus live in `src/app-context.mjs`; modules never import `render`, they call `ui.render()`. Function bodies were moved verbatim, so behavior, snapshots and the DOM output are identical (local `scripts/dom-snapshot.cjs`, plus a before/after screenshot pair in `docs/screenshots/`). Every module is under 800 lines (`tests/app-split.mjs` enforces it, `parser.mjs` excepted). Import rule: **one specifier (`?v=`) per module across `src/`**, otherwise the browser loads two instances and `state` is duplicated (`tests/import-versions.mjs` also forbids import cycles). Bump a module's `?v=` in all importers when its content changes

✅ **Side panel** (extension 2.1.0, S1.1/S1.3/S3.2/S7.1 cart, roadmap step 4): the toolbar icon opens KAIKATA in Chrome's side panel (`sidePanel` permission, `side_panel.default_path: app/panel.html`, `setPanelBehavior({ openPanelOnActionClick: true })` in `background.js`; "Open in a tab" inside the panel keeps the tab route). `app/panel.html` is generated by `scripts/package-extension.mjs` from the packaged `index.html` plus `<meta name="kaikata-surface" content="panel">`: one source of truth, no copy to maintain; `src/host.mjs` reads the marker (`host.surface` = `panel` | `tab` | `web`). `src/panel-flow.mjs` (DOM + state; does nothing outside the panel): page-type chip from the active tab URL (`src/page-type.mjs`, pure), **Read cart** → `host.readActiveCart()` → `chrome.tabs.sendMessage(KAIKATA_READ_CART)` to the cart tab's content script (no hash, no fetch from the panel) → `importCartPayload` (same path as the storage hand-off). `src/store.mjs` (pure, storage injected) is the versioned store: `kaikataStoreV1` records the one-time migration (adopts the pre-store keys: drops unusable ones, adds a TTL to a plan envelope without one, never moves data; plan schema v1 and v2 still load), `kaikataPanelStateV1` = `{ schemaVersion, savedAt, state }` with the cart text + quantities + variant preferences + `wasOptimized`; the parsed cart and optimization are recomputed on restore. The wire keys content scripts read (`cartforgeConfirmedPlanV3`, `…CandidatesV1`, `…IncomingCartV1`, `…CartSnapshotV1`) keep their names. Persistence hooks into `render()` (`schedulePanelPersist`, 400 ms debounce) and the review area's change/click events; only the panel surface persists. **Page health** (`extension/cartforge-page-health.js`, pure + tested): `extractCartPayload` counts `section[id^="seller"]` and `[data-article-id]` rows and returns no sellers plus `health: { ok: false }` and a "Cardmarket page changed: …" warning if they disagree (rows without sections, sections without rows, rows outside sections); an empty cart is not a change. The old heuristic fallbacks in `findSellerSections` are therefore only reached when the anchors are healthy. A plan confirmed in the panel goes through the same `storeConfirmedPlan`; the cart content script now listens to `storage.onChanged` and shows the row marks on the open cart tab at once (a different plan replacing a live overlay reloads the page). Real-browser check: `scripts/panel-e2e.cjs` (local only, see Development Commands)

✅ **Live seller additions** (extension 2.3.0, roadmap step 5b): `extension/cartforge-additions.js` compares seller-page DOM snapshots after a user-initiated Cardmarket add. It confirms only a planned article whose stock fell while the cart indicator and total rose; a disappearing/unreadable row is not counted as zero stock. Partial/multi-copy progress is stored as `cartforgeAddProgressV1` for the panel walk. The row shows `In cart ×N` and any remaining `ADD ×N`; clicking ADD selects the row for Cardmarket's own submit button. The floating wants-page box was removed. `src/cart-change.mjs` lets a cart re-read preserve the confirmed plan when its observed additions have the planned quantities and unit prices; unrelated changes restart review. Fixtures from the two ano…4110 tokens truncated…shipping rates to Germany (`_meta` = capture date/source)
├── scripts/shipping-refresh-snippet.js  # DevTools snippet that regenerates shipping_data.json
├── scripts/anonymize-cart.mjs      # Turns a real CARTFORGE_CART= payload into a committable fixture
├── scripts/anonymize-page.mjs      # Turns saved Cardmarket pages into slim, anonymized HTML fixtures (shared seller aliases)
├── scripts/extract-cart-fixture.cjs  # Runs the real content script on a cart page fixture in Playwright → CARTFORGE_CART= payload
├── scripts/price-guide-subset.mjs  # Cuts Cardmarket's public price guide to the products of a set of page fixtures
├── scripts/panel-e2e.cjs           # Local Playwright run of the side panel in real Chromium (read cart → optimize → confirm → marks → reload)
├── scripts/dom-snapshot.cjs        # Local Playwright guard: hashes rendered regions on 3 fixtures (--write/--compare, baseline in _private/)
├── scripts/package-extension.mjs   # Builds dist/kaikata-extension/ (+ app/) and the versioned ZIP
├── CHANGELOG.md                    # One entry per extension version (packaging requires it)
│
├── src/
│   ├── page-type.mjs               # Tab URL → cart / wants list / Shopping Wizard / seller offers / other (pure)
│   ├── store.mjs                   # Versioned extension store: one-time migration, panel state envelope (pure, storage injected)
│   ├── panel-steps.mjs             # Side panel step flow: deriveStep, summaries, primary actions, flow flags (pure)
│   ├── page-captures.mjs           # Versioned wants/Wizard review store, list labels and freshness (6B)
│   ├── panel-captures.mjs          # Panel-only capture controls, open-page reads, warnings and review (6B)
│   ├── panel-flow.mjs              # Side panel: page chip, Read cart, step cards/bar, restore/persist panel state (DOM + state)
│   ├── app.mjs                     # Entry point: boot, render, ui.render wiring, __testing (imports the modules below)
│   ├── app-context.mjs             # The shared `state`, `elements`, `hasDom`, and the `ui = { render }` bus
│   ├── format.mjs                  # Money/country/field formatting and coercion (pure)
│   ├── offer-groups.mjs            # Demand model: cart sellers → offer groups (merge/split rule), variants, default quantities
│   ├── demand-fill.mjs             # Demands → search groups (single offer or unit slots), slot merge (pure)
│   ├── price-guide.mjs             # Cardmarket low/trend ingestion, compact cache, printing-specific lookup (step 9)
│   ├── watchlist-signals.mjs       # Exact-printing daily low/trend market signals for E9/A2
│   ├── price-guide-loader.mjs      # User-clicked download of price guide + product list → compact rows in kaikataPriceGuideV1 (pure, storage/fetch injected)
│   ├── price-guide-control.mjs     # "Load / Refresh price guide" row in the watchlist view (extension pages only)
│   ├── reference-prices.mjs        # Scryfall reference price lookups and formatting
│   ├── seller-cost.mjs             # Per-seller shipping + trustee estimate (S4.0 trustee rule)
│   ├── cart-optimizer.mjs          # optimizeCart: one optimization run
│   ├── candidates-flow.mjs         # Wants-stock candidates: context, run, load from the extension
│   ├── plan-confirm.mjs            # Confirmed plan building/sending, plan text
│   ├── input-flow.mjs              # Cart intake and reset: incoming cart, sample, parse, clear, Scryfall enrichment
│   ├── optimize-run.mjs            # Optimize action, preview refresh, result views, unresolved-seller handlers
│   ├── view-helpers.mjs            # Tiny shared DOM/template helpers, icons
│   ├── view-input.mjs              # Input step views: copy, stepper, extension import, summary strip
│   ├── view-review.mjs             # Desired-cards review templates: table, variants, reference/candidate status
│   ├── view-review-handlers.mjs    # Review area: renderDesiredCards, click/change handlers, seller breakdown
│   ├── view-results.mjs            # Result templates: summary, warnings, assignment, dropped sellers, advanced details
│   ├── view-seller-plan.mjs        # The per-seller plan card (add/cut lists, offer rows)
│   ├── host.mjs                    # Extension page vs website transports (cart in, candidates, confirmed plan)
│   ├── optimizer-search.mjs        # Local search (cost model injected) + scoring/assignment glue
│   ├── optimizer-score-cache.mjs   # Per-run memoization of per-seller cost
│   ├── parser.mjs                  # Cart text parsing, country inference
│   ├── shipping.mjs                # Shipping cost & trustee calculations
│   ├── shipping-calibration.mjs    # Cart-observed shipping → per-seller calibrated rows (pure)
│   ├── plan-cuts.mjs               # Which cart rows to remove/reduce per seller
│   ├── candidates.mjs              # Wants-page offers → extra optimizer candidates (pure)
│   ├── candidate-impact.mjs        # Cart-only vs cart + wants stock: which plan to show, impact card copy (pure)
│   ├── seller-savings.mjs          # Per-seller delivered savings and reasons from wants-stock captures (pure)
│   ├── scryfall.mjs                # Reference price lookups (external API)
│   └── price-verdict.mjs           # Price comparison logic
│
├── extension/                      # Browser extension (extracts from Cardmarket, marks cart rows)
│   ├── cartforge-matching.js       # Pure row ↔ plan matching, loaded before content-script.js
│   ├── cartforge-wants-parser.js   # Pure wants-page parser + sequential page walker
│   ├── cartforge-wantslist-parser.js # Pure wants-list rows, restrictions, Move/Copy list discovery (6A)
│   ├── page-capture-content.js    # DOM-only wants-list/Wizard message handler (6B)
│   ├── cartforge-wizard-parser.js  # Pure detailed Wizard sellers, articles, totals (6A)
│   ├── cartforge-stock-capture.js  # Manual and synchronized seller capture storage helpers
│   ├── cartforge-stock-sync.js     # Pure bounded multi-seller sync coordinator
│   ├── stock-capture-content.js    # Receives manual capture clicks on a Cardmarket tab
│   ├── stock-sync-content.js       # Runs the sync in an existing Cardmarket tab
│   ├── cartforge-page-health.js    # Pure cart-page anchor check: "Cardmarket page changed" instead of partial data
│   ├── cartforge-wants-flow.js     # Pure wants-stock helpers: wants links, cart snapshot, transfer filter, K/J
│   ├── wants-page.js               # Planned ADD / In cart marks, no floating panel
│   ├── app-assets/                 # Extension-only assets for the packaged app (Geist + fonts.css)
│
└── tests/
    ├── fixtures/                   # Sample cart data
    ├── correctness-*.mjs           # Functional tests
    ├── parser-mobile-*.mjs         # Mobile parsing tests
    ├── shipping-costs.mjs          # Shipping calculation tests
    └── price-verdict.mjs           # Price logic tests
```

---

## Next Steps

Follow the phase order in `docs/overhaul-backlog.md`. Roadmap steps 1, 3, 4, 5, 5a, 5b, 6A–6C, and 9 are implemented; E9/A1 storage, A2, A3 and A4 are implemented. Resolve the demand and cost audit findings before Step 7 savings comparisons. **The guided-flow UI/UX overhaul is deliberately parked as step 13**, to be started after step 10; the owner's notes are in `docs/ui-journey-notes.md` and `docs/designer-brief.md`. Do not restyle the panel before then. Cloud sessions need the "KAIKATA" environment, which allows `downloads.s3.cardmarket.com`. Raw captures go in `_private/` (gitignored) and through `scripts/anonymize-page.mjs` before commit.

---

## Known Limitations (By Design)

- **Destination country**: Fixed to Germany (can be changed in settings for v2)
- **Country inference**: Probabilistic, surfaces ambiguity — user must verify
- **Shipping data**: Static JSON, refreshed manually with `scripts/shipping-refresh-snippet.js` (see README "Refreshing shipping rates"). Refresh every ~3 months or when a cart shows shipping mismatches. `_private/` holds raw captures and is never committed
- **Reference prices**: Best-effort from Scryfall API (may be out of sync with Cardmarket)
- **Trustee fees**: The cart's own fee is read from the seller summary (`importer.mjs`) and used when a plan keeps a seller's cart selection unchanged. Otherwise estimated: ≥25 € article value (or <5 sales if known), 1 % for tracked letters, 0.5 % for tracked parcels (evidence: 2026-09 and 2026-12 carts). Open: below-25 € fees (Seller06) are unexplained

---

## Git routine

1. Work on a new branch from the latest `origin/main` (`git fetch origin && git checkout -b <branch> origin/main`).
2. When all tests pass (`bash tests/run-all.sh` and the `tests/*.mjs` loop without scryfall), commit. Never commit `.claude/` (local settings, worktrees), `_private/` or `dist/` — `.gitignore` covers them.
   Extension builds come from `node scripts/package-extension.mjs` (bump `extension/manifest.json` + add a `CHANGELOG.md` entry per release).
3. Push the branch (`git push -u origin <branch>`) and open a PR against `main` with `gh pr create`; if `gh` is unavailable, print the compare URL `https://github.com/Mezzy0710/KAIKATA/compare/main...<branch>?expand=1`.
4. Never push to `main`, never merge, never force-push, never delete branches.

---

## Development Commands

```bash
# Run all tests (same command as CI)
bash tests/run-all.sh

# Or individual files
node tests/correctness-parser.mjs
node tests/correctness-optimizer.mjs
node tests/shipping-costs.mjs
node tests/shipping-weight.mjs
node tests/shipping-calibration.mjs
node tests/real-cart.mjs
node tests/extension-row-matching.mjs
node tests/ui-dropped-sellers.mjs
node tests/wants-parser.mjs
node tests/candidates.mjs
node tests/wants-flow.mjs
node tests/candidate-impact.mjs
node tests/host.mjs
node tests/package-extension.mjs
node tests/offer-demand-adapter.mjs
node tests/price-guide.mjs
node tests/watchlist.mjs
node tests/watchlist-offers.mjs
node tests/watchlist-signals.mjs
node tests/watchlist-alerts.mjs
node tests/import-versions.mjs
node tests/page-type.mjs
node tests/store.mjs
node tests/page-health.mjs
node tests/panel-host.mjs
node tests/panel-steps.mjs
node tests/app-split.mjs
node tests/demand-model.mjs

# Extension build → dist/kaikata-extension/ + dist/kaikata-extension-<version>.zip
node scripts/package-extension.mjs

# New real-cart fixture (keep the raw capture in _private/, never commit it)
# node scripts/anonymize-cart.mjs _private/<cart>.txt tests/fixtures/<name>.txt
# New page fixtures (all pages of one capture in one call, so sellers share aliases)
# node scripts/anonymize-page.mjs --buyer <handle> --out tests/fixtures/pages-<date> _private/<capture>/*.html
node tests/page-fixtures-2026-12.mjs
node tests/real-cart-2026-12.mjs
# Cart page fixture → payload (needs Playwright; local only)
# node scripts/extract-cart-fixture.cjs tests/fixtures/pages-2026-12/cart.html tests/fixtures/real-cart-2026-12.txt
node tests/parser-mobile-country-aliases.mjs
node tests/optimizer-seller-moves.mjs
node tests/default-quantity.mjs

# Performance testing (large-scale)
node tests/performance-large-scale.mjs

node tests/scryfall-lookup.mjs   # mocked fetch, no network

# Side panel in real Chromium (local only; needs Playwright): builds, loads the unpacked extension,
# serves the cart fixture as www.cardmarket.com. E2E_BROKEN=1 breaks the anchors (page-health path),
# E2E_SHOT=<dir> writes screenshots.
# node scripts/package-extension.mjs --no-zip && node scripts/panel-e2e.cjs

# Wants-list/Wizard panel capture integration (local Playwright, intercepted fixtures only):
# node scripts/package-extension.mjs --no-zip && node scripts/panel-captures-e2e.cjs

# Ubuntu browser CI (GitHub Actions job "browser"): runs tests/run-all.sh --browser plus
# panel-e2e.cjs, panel-captures-e2e.cjs and watchlist-entry-e2e.cjs. It starts non-blocking;
# later, remove continue-on-error from that job and require the "browser" check in main branch
# protection.
# node scripts/watchlist-entry-e2e.cjs

# Local development
open index.html
# or: python3 -m http.server 8000
```

---

Last Updated: December 20, 2026 (Step 6C reconciliation with latest main, extension 2.6.0)
Branch: `codex/step-6c-optimizer-integration`


✅ **Step 6C demand and Wizard integration** (20 Dec 2026, extension 2.5.0): `src/offer-demand-adapter.mjs` consumes the selected `kaikataPageCapturesV1` capture through an explicit boundary. It creates per-want demands only for cards already in cart/Wizard input, with each row's quantity and restrictions (printing, language, minimum condition, foil, signed, altered). Unknown fields block matching and are listed in the panel; an explicit row override is required to proceed with unverified details. Wizard captures convert to the existing extracted-cart payload and preserve observed shipping charges and article quantities. Trustee remains unknown; known-cost subtotals are labelled and savings are suppressed. Changed Wizard shipment contents are identified as uncertain and suppress savings. Wizard imports skip Scryfall enrichment, preserving the no-background-request boundary. Website, standalone tab, cart-only optimizer snapshots, panel step flow and seller-walk progress remain covered. Against latest main, the suite plus performance passes 53/53 and packaging passes at 2.6.0 (78 files). Both Chromium panel fixture scripts passed in a separate checkout with cached Playwright. Live Cardmarket remains unverified.
