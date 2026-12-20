# E9/A2 daily price guide signals

`src/watchlist-signals.mjs` evaluates saved watch rules against a fresh Step 9 price-guide result. `watchedProductIds(entries)` returns the exact product ids needed by `loadPriceGuide`; rules that only identify a metacard cannot request a single printing price.

## Signal behavior

- The evaluator reads low and trend independently from the watched `idProduct`. Foil rules use `low-foil` and `trend-foil`; nonfoil rules use `low` and `trend`.
- Guide euro values are rounded to integer cents before comparison. A metric triggers when its cents are at or below the rule's unit target, including an exact boundary match.
- A paused rule, missing exact printing, missing product coverage, missing or zero metric, invalid guide date, or stale cached/source guide cannot trigger. Each result includes a status and reason codes.
- `targetBasis: "delivered"` returns `unsupported` until E9/A5. Aggregate guide prices never imply stock, seller eligibility, filters, shipping, trustee fees or delivered cost.

## Result contract

`evaluateWatchlistSignals(entries, guideResult, { now, maxAgeMs })` returns a versioned object with `checkedAt`, `guideDate`, `freshness`, `marketSignalOnly`, per-entry results and a flat `triggered` list. Each metric records its name, integer `valueCents`, `targetCents`, trigger state and reason. Callers can later build notifications from this structure without changing price evaluation.

`guideResult` is the result of `loadPriceGuide`, including `cache`, `lookup` and `freshness`. The evaluator independently checks both cache age and the guide's `createdAt` against the Step 9 24-hour age limit before evaluating any value.

Run deterministic checks with `node tests/watchlist-signals.mjs`; it is included in `bash tests/run-all.sh`.
