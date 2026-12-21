# E9/A5 delivered and combined watchlist costs

## Calculation entry points

`src/watchlist-opportunities.mjs` exports two pure helpers:

- `calculateWatchlistOpportunities({ entries, captures, existingSellers, shippingRecords, now })` evaluates standalone offers and produces one combined calculation per seller capture.
- `compareWatchlistBasketCosts(before, after, now)` returns a savings amount only when both dated baskets have complete cent totals and identical validated watch quantities and constraints.

Each capture is `{ seller, capture }`. `capture` uses the A4 shape: an `offers` array and optional `capturedAt`, `pagesFetched`, `totalPages`, `hits`, `stoppedReason` and `isChallenge` fields. `seller` supplies `sellerName`, `sellerCountry`, sales information and optional observed shipping. `existingSellers` may contain `{ seller, offers }`; the offers use the internal seller-cost shape. If omitted, the helper converts `seller.items`. Shipping input is the ordinary `shipping_data.json` array or a calibrated `Map` keyed by capture order.

## Result contract

The main helper returns `{ checkedAt, entries, sellers }`.

Each entry result includes its rule id, status (`opportunity`, `no-match`, `over-target`, `review` or `paused`), target basis, seller-level matches, selected listing evidence and reason codes. Cost values are integer cents. Unit rules keep A4's per-copy ceiling and require one listing to cover the full requested quantity. Delivered rules apply the cap to copies plus shipping and trustee cost for that seller.

Each combined seller result includes allocated rule ids, listing and quantity evidence, `before` and `after` cost breakdowns, `incrementalCostCents`, the meaning of that increment, target assessments, and reasons. `before` and `after` seller costs are each calculated once for the combined basket. Shared shipping and trustee amounts are therefore counted once. Existing quantities for an article are deducted from captured stock before allocating additions.

If multiple delivered-total rules share a shipment, the helper does not divide shipping or trustee cost between them. Their target assessments say `shared-delivery-cost-not-attributed`, and the group remains review-only. A combined basket with a single delivered rule compares that rule's cap to the standalone total or the incremental cost at an existing seller.

`compareWatchlistBasketCosts` accepts `{ capturedAt, totalCents, demands }` snapshots. `demands` are validated A1 entries. It ignores local rule ids and timestamps when comparing demand, but requires the same printing, finish, quantity, target basis, target amount and filters. A valid `savingsCents` is `before - after`; incompatible or undated inputs return `status: "review"` and `savingsCents: null`.

## Confidence rules and limits

- Unknown or invalid filters, stale or partial captures, missing article identity, conflicting duplicate article rows, uncertain stock, unresolved shipping and uncertain trustee fees cannot produce confirmed opportunities.
- A seller with an unknown completed-sales count and an article subtotal below €25 is review-only because the low-sales trustee trigger is unresolved.
- Each seller should have one complete capture in a call. Duplicate captures for the same seller are flagged because their listing stock could overlap.
- A watch must still fit within one listing, following A4. Across watches, the allocator uses a deterministic bounded search (10,000 states) to share each listing's available quantity. Exhausting the bound yields review, never a confirmed partial allocation.
- The layer reads only caller-provided captures and shipping data. It does not purchase, edit carts, fetch pages or send alerts.

## Verification

The dedicated regression coverage is `tests/watchlist-opportunities.mjs`, registered adjacent to `tests/watchlist-offers.mjs`. It covers delivered and unit targets, the 4/5-card weight bracket, the €25 tracking and trustee boundary, shared listing stock, one shared shipment, incremental seller cost, uncertain evidence and basket comparison compatibility.

The A4 offer matcher remains independently covered by `tests/watchlist-offers.mjs`; delivered targets there continue to return `delivered-unsupported`.
