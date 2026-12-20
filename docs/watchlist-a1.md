# E9/A1 local watchlist foundation

`src/watchlist.mjs` provides the local data model and storage adapter for saved watch rules. It is intentionally independent of cart parsing and optimization, so a watch rule can exist with no cart and no account.

## Stored shape

The extension storage key is `kaikataWatchlistV1`. Its value is `{ schemaVersion: 1, entries: [...] }`. Each entry records a card name, printing identity (`productId` and/or `metacardId`, with optional printing/expansion labels), finish (`nonfoil` or `foil`), requested quantity, and a positive integer `targetCents`. `targetBasis` is required and is either `unit` or `delivered`; the latter is a user's delivered-total target, not a computed price.

Optional saved filters are condition, language, seller country and minimum seller reputation. They remain attached to the rule as criteria; no offer matching or price inference happens in A1. Entries also carry pause state, source (`wants` or `product`), and creation/update timestamps.

## API

- `createWatchlistStore({ storage, now, idFactory })` creates a store against an injected storage adapter.
- `load()` validates the schema and every entry. Unsupported versions, invalid entries and duplicate identities raise `WatchlistValidationError` so bad data is not silently discarded.
- `add(rule)` returns `{ entry, added }`. Adding the same printing and finish returns the existing entry and does not replace its target or filters. Different product IDs and foil/nonfoil rules are distinct.
- `update(id, patch)`, `setPaused(id, paused)` and `remove(id)` edit, pause/resume and delete local rules.
- `validateWatchEntry(entry)` performs strict normalization and validation before writes.

This foundation does not add UI entry points, price-guide ingestion, alerts, network requests, matching or optimizer integration. The A1 UI can call this adapter from Wants and product-page actions in a later UI task without changing the saved rule contract.

Run the model and persistence checks with `node tests/watchlist.mjs`; the test is also part of `bash tests/run-all.sh`.
