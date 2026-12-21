# Step 7B — Wizard comparison safeguards

The Wizard comparison is rendered only for an imported Wizard basket. It shows the capture date, original and selected known amounts, and missing cost components. It displays a positive, zero, or negative difference only when both sides are complete and the same required copies remain selected.

`src/wizard-comparison.mjs` is a read-only guard around existing capture, seller-cost, and optimizer result data. It requires a fresh capture under 24 hours old, a complete Wizard summary, valid copy identity (product, finish, language, condition, signed and altered flags), and matching demand quantities. When active wants or variant restrictions exist, every original and selected listing must remain eligible exactly once. It re-scores article, shipping, and subtotal values for each original Wizard seller within €0.05; aggregate equality cannot mask opposite seller errors. Selected unknown shipping is excluded, and the original Wizard shipping amount is never carried to a changed shipment.

The Wizard reader still reports no trustee amount. The fixture therefore shows €276.83 articles + €59.45 observed shipping = €336.28 known subtotal, with trustee unknown and savings suppressed. Date and summary metadata are preserved additively through the Wizard adapter and importer. Cart-only rendering and scoring are unchanged.

## Verification

- Baseline at `7c25c8d`: `bash tests/run-all.sh --perf` passed 58/58.
- Added `tests/wizard-comparison.mjs` adjacent to `cost-baselines.mjs`; it covers the 2026 fixture, per-seller offsetting errors, quantity and identity mismatches, active restrictions, stale/partial captures, unknown trustee, changed shipping, and complete positive/zero/negative differences.
- `scripts/panel-captures-e2e.cjs` now asserts the comparison panel on the Wizard fixture and checks that unknown trustee fees suppress savings. The browser check remains unverified: Playwright resolved, but its local Chromium process aborted with `SIGABRT` before the fixture script began.

Known boundary: this comparison uses Wizard-captured sellers and the current optimizer result contract. Live Cardmarket behavior was not part of this fixture-only task.
