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

## A1b interface

The standalone Watchlist view uses the same adapter in a browser tab or extension side panel. It is available without a cart. Rules can be added manually or started from a Cardmarket product or personal Wants page using “Watch with KAIKATA”; those actions open a prefilled form, where the buyer sets the finish, quantity and target before saving. Printing identity comes from the Cardmarket product ID. Optional condition, language, country and seller-reputation filters use the A1 validator.

The target basis is shown as either a per-card unit price or the delivered total for the requested quantity. Delivered targets are stored as user-entered targets only; this interface does not calculate shipping or fees. Pause, resume, edit and delete use the A1 store methods. Extension state is kept in `chrome.storage.local`; standalone app state uses `localStorage` with the same versioned key.

This interface does not add notifications, price ingestion, matching, network requests or optimizer integration.

Run the model and persistence checks with `node tests/watchlist.mjs`; the test is also part of `bash tests/run-all.sh`.
