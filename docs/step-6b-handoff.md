# Step 6B implementation and Step 6C handoff

20 Dec 2026 · extension 2.4.0

## Branch and dependencies

`codex/step-6b-panel-integration` combines PR #73 (`78d1eb4`, Step 6A parsers) and PR #74 (`6afb8d6`, Step 5B live additions/manual stock capture). Merge commit `892e8df` preserves both CLAUDE.md updates. Neither dependency branch nor PR was changed. The combined baseline passed all 44 test files before Step 6B implementation.

The draft PR targets `main` and therefore includes both dependencies until they land. Review the Step 6B changes relative to `892e8df`; merge #73 and #74 first, then reconcile the draft with main if needed. Do not merge this PR as an independent replacement for either dependency.

## Behavior

- The existing panel has an expandable “Wants lists and Wizard review” area. It is absent from the website and standalone extension tab.
- Read active wants list / Read active Wizard sends `KAIKATA_READ_PAGE` through `src/host.mjs` to `extension/page-capture-content.js`. Parsing happens against that tab's current DOM with the Step 6A readers. There are no fetches, reloads, tab creation, cart edits, or optimizer calls in this path.
- On panel startup, all already-open wants-list detail tabs are read. While the panel is open, newly loaded/navigated wants-list tabs are read automatically. Tab activation alone does not refresh a capture timestamp. Wizard reading is always explicit.
- Move/Copy discovery produces all 13 lists on the fixture. The current list has 12 wants and 30 cards; the other 12 explicitly say “count unknown · not read yet.” A captured empty list displays 0 cards, not unread. Discovery never replaces a previously captured count with null.
- The selected list, its parsed rows, capture timestamp, and the most recent Wizard result persist independently of cart/plan state. Read time is shown as age and local date/time. At 24 hours, a warning appears in the review and the collapsed section heading; an age-only timer updates warnings without reading pages.
- Refresh selected list reads an already-open matching tab. If none exists, the panel asks the user to open it. This is a DOM refresh, not a server refresh: reload Cardmarket manually if server-fresh data is needed.
- Wizard review shows sellers, countries, article IDs, quantities, conditions/languages/expansions, unit prices, and reported seller/summary costs. The fixture has 10 sellers, 30 copies, €276.83 articles + €59.45 shipping = €336.28. Trustee is not separately reported and is not invented as zero.
- Page, seller, article, and want-row warnings are visible. Missing anchors produce a recoverable error and partial diagnostics, keeping the previous successful capture. Failed writes retain in-memory data with Retry saving; failed initial reads disable capture writes and offer Retry loading to avoid overwriting stored data.

## Storage contract

`src/page-captures.mjs` owns `kaikataPageCapturesV1`:

```js
{
  schemaVersion: 1,
  selectedListId: "90000001",
  lists: {
    "90000001": {
      id: "90000001",
      name: "List name",
      capture: { schemaVersion: 1, kind: "wants-list", sourceUrl, capturedAt, data }
    },
    // Discovered-only entries have no capture (null after restore).
  },
  wizard: { schemaVersion: 1, kind: "wizard", sourceUrl, capturedAt, data } // or null
}
```

`data` is the unchanged Step 6A parser result. Null fields and nested warning arrays are meaningful. Do not interpret them as relaxed restrictions or zero costs. Capture validity checks protect rendering; they do not certify completeness for optimization.

Writes are serialized within one panel and older capture responses cannot replace newer captures. This store does not touch `kaikataPanelStateV1`, `cartforgeConfirmedPlanV3`, `cartforgeAddProgressV1`, or candidate keys. Concurrent independent panel windows are not coordinated; the last whole review-state write wins. A future multi-window workflow should add coordinated updates before relying on concurrent edits.

## Verification

- Combined dependency baseline: 44/44 core test files passed.
- `bash tests/run-all.sh --perf`: 47/47 passed (46 core files plus the optional performance test). Step 6B core suite: 46/46 test files passed, including unchanged optimizer snapshots (real-cart €211.69, real-cart-2026-12 full quantities €336.53, seeded optimizer/fuzz snapshots).
- `tests/page-capture-content.mjs`: real wants/Wizard fixtures, malformed/missing anchors, wrong pages, retained diagnostics, manifest load order, fetch forbidden.
- `tests/page-captures.mjs`: discovery, unknown/zero counts, freshness boundary, selection/restart, invalid storage, ordered writes, write retry, older-response protection, plan/progress isolation. Both new test files are registered in `tests/run-all.sh`.
- Expanded `tests/panel-host.mjs` and `tests/package-extension.mjs` cover transport guards and packaged capture modules.
- `scripts/panel-captures-e2e.cjs` passed in Chromium with the unpacked extension: automatic existing/opened-page capture, all 13 lists, unread states, selection after restart, stale warning, Wizard review, malformed-page recovery, nested warnings, save/read failure recovery, standalone tab unchanged, no HTTP fetch/XHR or page errors.
- Existing `scripts/panel-e2e.cjs` passed: cart → lists → sync → optimize → confirm → marks, seller walk, Done adding, cut lists, reload and confirmed-plan continuity.
- Website `scripts/dom-snapshot.cjs --compare`: identical to combined baseline on 72 DOM regions across three fixtures.
- Packaging produces `dist/kaikata-extension/` and `dist/kaikata-extension-2.4.0.zip`; generated files are not committed.

Browser checks use intercepted local fixtures only. Headless Chromium opens `app/panel.html` as a tab and pins the active-tab query; actual Chrome side-panel chrome and live Cardmarket sessions remain manual checks. Playwright and Chromium are local test dependencies, not runtime dependencies.

## Limits and next step

Step 6C is not implemented. Selecting a list does not apply its quantities/restrictions, and a Wizard capture does not replace the cart or enter optimization. This preserves current snapshots and the seller walk. Step 6 as a whole remains incomplete until 6C.

Other list counts require opening their detail pages. Overview pages are not parsed. There is no pagination fetch or full-account enumeration beyond discovered dropdowns. The parser warns about incomplete counts. Automatic reading runs while the panel is open; pages opened while it is closed are read next time it opens. Tabs opened before an extension install/update may require a manual reload to receive the new content script. Captures contain parsed data, not full raw/account HTML; failed-read diagnostics are session-only. English fixture coverage and the 6A restrictions/price limitations still apply.

6C should consume this storage contract through an explicit adapter, preserve ambiguity, apply per-want quantities and restrictions, and route Wizard sellers/articles into the existing import/optimization path. Required cards come from cart or Wizard; a wants list supplies their details. Wizard shipping methods and trustee are incomplete, so matching its totals without inventing costs is a separate correctness gate before Step 7 savings claims.

Recommended model for 6B follow-ups and 6C: **GPT-6 in Codex, standard speed, high reasoning**, because transport/persistence regressions and quantity/cost ambiguity need careful fixture-based checks.

The ready-to-paste Step 6C prompt is in [the roadmap](implementation-roadmap.md#step-6c--demand-and-wizard-optimizer-integration-next). For a Step 6B follow-up:

```text
Continue KAIKATA Step 6B from codex/step-6b-panel-integration. Read AGENTS.md,
CLAUDE.md, docs/overhaul-backlog.md, docs/implementation-roadmap.md and
this handoff. Inspect the worktree and confirm the test baseline. Keep changes
limited to wants-list/Wizard capture, review, persistence, freshness and error
recovery. Preserve Step 5B manual stock capture, seller-walk progress, website
and standalone behavior, and optimizer snapshots. No direct panel Cardmarket
fetches, automatic requests, UI redesign or Step 6C implementation. Add focused
regressions, run tests/run-all.sh, package the extension and run fixture browser
checks. Report any live-browser limits and update the handoff.
```


## Step 6C — completed implementation (20 Dec 2026, extension 2.5.0)

`src/offer-demand-adapter.mjs` consumes the selected 6B wants capture and adapts each row to existing required cart/Wizard offers. Demand is one row per want, preserving row quantity. Product wants are matched by `idProduct`; Any-expansion wants do not treat their thumbnail product ID as a restriction. Language, minimum condition, foil, signed and altered are checked against offer fields. Missing or unknown values remain blocking and visible in the panel. A checkbox records the user's explicit choice to allow that row with unresolved fields. Required demand still originates only from cart or Wizard.

The panel's `Import Wizard result into optimizer` button converts captured seller/article rows to the same extracted-cart payload used by the existing import flow. Wizard quantities are retained. Seller observed shipping prices are passed as fixed observed charges, with the original selected basket preserved. The Wizard does not expose trustee fees; these are represented as unknown, excluded from the known-cost subtotal, and prevent savings claims. If a seller's selected articles or value change, the Wizard's observed shipping amount may no longer apply, so the result is marked incomplete.

After integrating main, all 51 checks including performance passed and extension 2.5.0 packaged successfully. Both Chromium fixture scripts passed using the panel as an extension tab. The capture test sums the 30 copies from the quantity inputs, uses the visible step buttons and verifies no automatic HTTP fetches. Wizard imports skip automatic Scryfall enrichment. Native side-panel chrome and live Cardmarket remain unverified.

Step 7 is ready only for plan comparison that does not make savings claims against incomplete Wizard costs. Reconcile trustee fees and changed-shipment shipping, or limit comparisons to complete equivalent baskets first.
