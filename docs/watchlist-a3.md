# Watchlist alerts (A3)

Open **KAIKATA → Extension options** in Chrome. The history is local to this browser profile. **Check saved data** evaluates existing guide prices and captured listings without loading Cardmarket. The watchlist editor and the action that refreshes guide data are separate features. Without saved rules and fresh data there are no alerts.

Use **Enable desktop alerts** to request Chrome's optional notification permission. The desktop message can show the card name, finish, price and seller. Clicking it opens that history entry. Denial, revocation or delivery failure leaves the history intact. Disabling desktop alerts stops delivery without clearing the history. **Mark read** acknowledges only the selected entry. **Mute this watch** silences future history and desktop alerts for that rule until unmuted. Muted observations still update the crossing state. Unmuting compares the prices at once and raises one alert if the price is still a hit.

## Local integration

The packaged module worker imports the existing cart handlers and registers one writer for `kaikataWatchAlertsV1`. Changes to saved A1 rules, the Step 9 cache, or seller captures trigger evaluation. No timers, page requests or external notification services are added.

- The daily guide alerts on the lowest offer only, never on the trend (`guideOffer` in `src/price-hit.mjs`). It says nothing about condition, language, stock or delivery.
- A4 listings are tracked per rule and article ID. A listing needs the full requested quantity and all required attributes. Verify the listing again before buying.
- The first fresh observation at or below target fires. Only a newer eligible price above the target re-arms that signal. Unknown, stale, paused, unsupported or out-of-order observations do not re-arm it. After an edit the same prices are compared again; only a changed price or condition may alert a second time about prices that were already there.
- Local history retains the latest 200 alerts, independent of crossing state. Storage commits precede desktop delivery. A crash in between can skip a desktop message, but history survives and the message is not repeated.

For A1b, open history with `chrome.runtime.openOptionsPage()`. Extension pages can call `chrome.runtime.sendMessage({ type: "KAIKATA_ALERTS", action: { type: "read" } })` for `{ state }` or `{ error }`. Other actions are `check`, `acknowledge` with alert `id`, `mute` with `ruleId` and boolean `value`, and `enable` with boolean `value`. Permission requests belong in a user click handler. Reuse the worker to avoid competing storage writes.

Run `node tests/watchlist-alerts.mjs`, package the extension, then run `node scripts/alerts-e2e.cjs` with Playwright and Chromium. The browser test seeds local data. The unit test mocks desktop delivery and permission decisions. Native OS permission prompts and notification delivery require manual verification.
