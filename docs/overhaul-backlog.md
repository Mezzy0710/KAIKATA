# KAIKATA overhaul backlog

Dec 17, 2026 · @Kevin Sula · revised Dec 18, 2026 after a repo check (see “Revision log” at the end)

## Summary

Move KAIKATA into a Chrome side panel inside the extension, keep the optimizer, and spend the overhaul on friction and on optional “pickup” cards, not on new algorithms. A large part of what the notes ask for already exists in `main` (extension 1.1.0). The real gaps are wants-list ingestion, a pickup objective with a price ceiling, and removing the paste/web-app round trip.

**Challenges to the starting assumptions**

- **Most of the optimizer already exists.** Shipping by weight bracket, value cap (tracked thresholds) and origin country is modelled, calibrated from the cart’s own dropdowns, and searched with seller add/remove moves that match brute force on about 99% of 300 fuzz carts. Rewriting it would burn limits for little gain.
- **“Look through the sellers’ other wanted cards” is also built**, as the per-seller “Articles on My Wants List” capture. Its limits are the problem: one seller at a time, by hand, and only for cards already in the cart.
- **“Pick up extra cards at a fair price” needs a definition of fair.** Adding any optional card always raises the total, so a cost-minimizer will never add one. Each pickup card needs a maximum price you’d pay (a fixed ceiling or a percentage over trend). Without it this feature cannot be built correctly.
- **Do not rebuild the Shopping Wizard.** It sees the whole market; KAIKATA can only see the pages it loads. Use the Wizard result as the seed and improve on it.
- **“Run in the background” conflicts with rate limits.** Fetching runs only on a click, within a page budget, and the optimizer runs on cached data instantly. Truly unattended crawling is out of scope.
- **A wants-list dropdown duplicates Cardmarket.** It is worth having only because the pickup feature needs the list contents inside KAIKATA. The dropdown is a by-product of ingestion, not a goal.

## Current state (repo `main`, last merge 24 Sep 2026)

| Area | What exists | Gap for the overhaul |
| --- | --- | --- |
| Surfaces | GitHub Pages web app plus extension 1.1.0; data moves through a bridge script and URL hash | Two tabs and a hand-off for every run |
| Cart input | Extension reads the cart page; paste fallback for desktop and mobile text | Wizard Results paste bug (“Wanted Articles” delimiter) is reported but not recorded anywhere in the repo; it needs a captured page that reproduces it |
| Shipping model | 32 origin countries to Germany, weight brackets (20/50/100 g), value caps, calibration from each seller’s dropdown | Destination fixed to Germany; manual quarterly refresh |
| Optimizer | Local search with card moves, seller add and seller remove; memoized; 35 cards/150 offers/6 sellers in about 0.9 s | Demand is fixed to the cart; no optional cards |
| Candidates | Per-seller “Articles on My Wants List” capture: 2 to 4 s per page, max 15 pages, stops on 429, login or challenge; 24 h cache | Manual, one seller at a time, one wants list, cart cards only |
| Execution | Cart row marks KEEP/REMOVE/KEEP n OF m; ADD marks and checkbox ticks on wants pages | Good enough; keep |
| Wants lists | Not read at all | Kevin’s user stories start here |
| Code health | About 9,000 lines; `app.mjs` is 3,083 lines; `tests/run-all.sh` (26 files) runs in CI on every PR since Phase 0; UI requires Cardmarket in English | Side panel move is the moment to split `app.mjs` |

## Architecture recommendation

**Pick: the extension’s Chrome side panel hosts the whole app; the GitHub Pages site stays as a paste fallback and test harness, built from the same modules.** The side panel stays open while you move between the wants list, the Wizard, seller pages and the cart, so the tool sits beside Cardmarket instead of in another tab. It fits the no-build rule: an MV3 extension can load the same `.mjs` files directly.

**Fetching stays in the content script.** The panel holds state and the optimizer; every Cardmarket page load is done by a content script on cardmarket.com, as the current walker does, so requests are same-origin in your logged-in session. The panel sends a fetch plan to the content script and receives parsed results. Fetching from the panel’s extension origin would look less like normal browsing (unverified, but no reason to take the risk).

| Option | Friction | Robustness | Effort | Verdict |
| --- | --- | --- | --- | --- |
| Today: web app + extension bridge | High: tab switch and hash hand-off each run | Bridge, storage keys and plan schema must stay in sync across two surfaces | None | Replace |
| Floating overlay injected into Cardmarket pages | Low | Fragile: Cardmarket CSS and re-renders fight the overlay; it disappears on navigation | Medium | Keep only for row marks, as now |
| **Side panel (chrome.sidePanel)** | **Lowest: persistent across page loads, one click** | **One state store (`chrome.storage`), one codebase** | **Medium: move UI, split `app.mjs`** | **Recommended** |
| Popup | Low | Closes on every click outside it; unusable for a multi-step flow | Low | Reject |
| Desktop app or server | High | Needs your Cardmarket login outside the browser; worse ToS position | High | Reject |
| Official Cardmarket API | Lowest | Best, if available | Unknown | Not a path: Cardmarket accepts no new API applications (confirmed 18 Dec 2026) |

**Trade-offs you accept with this pick**

- Chrome and Edge only. Firefox uses a different sidebar API; supporting it later is a small adapter, not a redesign.
- Distribution is an unpacked ZIP. The Chrome Web Store is deferred; you are the only target user for now.
- The web app no longer is the main product. Keep it deployable so paste-based and mobile-text flows still work, but stop adding features there.

## Optimization approach

Keep the current local search and extend it in three steps: flag sellers with no extra page loads, fetch only flagged sellers, then add optional pickup cards with a price ceiling. The problem is a shipping-aware set cover with optional items (NP-hard), so heuristics are the right call; exact solvers are not worth it at 30 to 60 cards.

**1. Demand model: required plus optional**

- Required cards come from the Wizard result or the cart, as today. This is the only source of required demand, so the Wizard seed and the demand always describe the same cards.
- The required wants list does not add or remove required cards. It supplies each card’s details (condition, language, finish, expansion), which constrain which offers may fill it.
- Optional cards come from one or more extra wants lists you pick. Each has a ceiling: its wants-list Buy Price if set, otherwise trend price plus an allowed markup. Allowed gap over trend = 0.40 EUR + 12% of trend, calibrated from your answers (open question 5). The gap counts the price difference plus any shipping and trustee cost the card adds.
- A card with neither a Buy Price nor a trend price has no ceiling and is never taken. Trend prices therefore are a Phase 5 dependency (see E8 price guide), not an extra.
- The score becomes: cards + shipping + trustee − Σ ceiling of each optional card taken. Minimizing this takes a set of pickups only when their combined added cost is below their combined ceilings. This is what makes “fair price” computable.
- **Added shipping is not per card.** Two pickups at one seller can cross a weight bracket or the 25 EUR step together, so “the shipping this card adds” depends on the order you count them. All checks and explanations therefore work per seller: the pickup set at a seller is compared with the plan without those pickups.

**2. Shipping marginal cost (already modelled, needs exposing)**

- Weight: brackets at 4, 17 and 40 cards (20, 50, 100 g); above that an estimate of 11 + 2.22 g per card.
- Value: each shipping method has a max value per country. The 25 EUR step (untracked limit and trustee fee of 0.5 to 1%) and the 100 EUR step (tracked-letter limit, parcel needed) are both already modelled in shipping.mjs. A pickup that pushes a seller’s order over 25 or 100 EUR carries that whole step cost, so it is usually rejected unless it saves elsewhere.
- Country: the per-origin table, overridden by the seller’s own dropdown prices from the cart.
- New helper: `headroom(seller)` returns cards and euros left before the next price step. This drives flagging and explains results (“2 more cards ship free”).

**3. Seller flagging before any fetch**

Flag a seller in the current plan when either holds:

- **Headroom**: 1 or more card slots and value room before the next shipping step.
- **Consolidation target**: another seller in the plan supplies 1 to 2 cards and their shipping is more than the price gap to buy those cards elsewhere.

Rank flags by the euros at stake and show them in the panel with a “Check offers” button. Fetching only these sellers is the page budget control.

**4. Search moves**

- Existing: move one card, remove a seller, add a seller.
- New: add optional card, drop optional card, swap a required card to a seller with headroom.
- Seed with the Wizard plan so the result is never worse than the Wizard on the same data.
- Tie-break setting “prefer fewer shipments within X EUR” (default 1 EUR), mirroring the Wizard’s two modes.

**Acceptance gate for the optimizer** (on the real-cart fixture and the 300-cart fuzz set):

1. With no optional cards, totals equal today’s optimizer.
2. Per seller, the pickups taken cost (prices + added shipping + added trustee, versus the same plan without them) no more than the sum of their ceilings.
3. Removing any single pickup from the result does not lower the score (no pickup is dead weight).
4. The result is never worse than the Wizard seed on the same data.

## Cardmarket scraping and rate-limit risks

The main risk is not speed but your account: everything that loads pages must stay human-triggered, sequential and paced, as the current walker already is. Budget about 3 s per page: 10 flagged sellers × 2 wants lists × 1 to 2 pages is 20 to 40 pages, so 1 to 2 minutes per run (estimate).

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Terms of service forbid automated access | Not explicitly covered; the terms route data access through the API, which is closed | Account warning or ban | Treat every extra page load as unofficial risk. Fetches stay user-initiated, one at a time, with no background schedule and no automated cart or account actions; reading pages you open yourself is the low-risk default |
| HTTP 429 or bot challenge | Medium at scale | Run aborts | Keep the existing stop-on-429/challenge rule; a hard per-run page budget (default 40) shown before the run; 24 h cache |
| Cardmarket changes its HTML | High over a year | Silent wrong data | Saved HTML fixtures per page type; a “page health” check that refuses to parse when expected anchors are missing and says so in the panel |
| Interface language not English | Low while you are the only user | Parser fails | Parse by structure and attributes, not label text; until then, detect language and show a clear message |
| Stale prices between capture and checkout | Medium | Plan total off by a few euros | Show capture age; re-read the cart before confirming; candidates older than 24 h are flagged, as now |
| Wants-list pages are paginated or large | Medium | Partial list | Walk all pages with the same pacing; show “read 312 of 312 cards” |

**Not recommended**: parallel fetches, crawling sellers who are not in the plan, and storing other users’ data beyond the 24 h cache.

## Epics and user stories

Eight epics; priority is MoSCoW (Must, Should, Could). Your four wants-list stories are in E2, merged into three: the dropdown is how the first one is done, not a separate story.

| Epic | Goal | Priority | Size |
| --- | --- | --- | --- |
| E1 Side panel foundation | One persistent surface beside Cardmarket | Must | M |
| E2 Wants-list ingestion | KAIKATA knows your lists and their card details | Must | M |
| E3 Paste-free input | Wizard results and cart read directly | Must | S |
| E4 Seller flagging | See where extra cards are cheap, with no page loads | Must | S |
| E5 Targeted offer capture | Fetch flagged sellers in one bounded run | Should | M |
| E6 Pickup optimizer | Add optional cards under a price ceiling | Should | L |
| E7 Robustness | Fail loudly, not silently, when Cardmarket changes | Must (spread over phases) | M |
| E8 Extras | Quality-of-life features | Could | S each |

### E1 Side panel foundation

**S1.1 Open KAIKATA beside Cardmarket** (Must). As a user I want KAIKATA in a side panel, so I never switch tabs.

- The toolbar icon opens the panel on any cardmarket.com page.
- The panel keeps its state when I navigate between Cardmarket pages or reload.
- The panel shows which page type it recognises (wants list, Wizard results, seller offers, cart, other).

**S1.2 Shared modules, no build step** (Must). As the maintainer I want the panel and the web app to load the same `src/*.mjs`, so logic is written once.

- `app.mjs` is split into UI modules of under 800 lines each; logic stays in pure modules.
- The GitHub Pages app still passes the existing tests and paste flows.

**S1.3 One versioned state store** (Must). As the maintainer I want all data in `chrome.storage.local` under versioned keys, so upgrades don’t lose plans.

- The extension’s existing `cartforge*` keys in `chrome.storage.local` are migrated once; old plan schema v1 and v2 still load.
- Plans saved by the GitHub Pages app live in that site’s `localStorage`, which the panel cannot read (different origin). They are not migrated; the web app keeps working with its own data. Accepted loss, since plans are short-lived.

### E2 Wants-list ingestion

**S2.1 Choose the wants list from a dropdown** (Must). As a user I want to pick which wants list drives card selection from a dropdown, so I can switch lists on the fly.

- The dropdown lists every wants list on my account with name and card count. Names and ids come free from any wants-list page (its Move/Copy dropdowns list all other lists); card counts need the Wants overview page or each list page.
- Changing the selection updates the card details used for matching (and the pickup lists in S2.4) without re-reading pages that are cached. Required cards still come from the Wizard result or cart (see Optimization approach, step 1).
- The last selection is remembered.

**S2.2 Keep the lists current** (Must). As a user I want to know the tool has my current lists, so I don’t optimize against an old version.

- Each list shows “read 2 h ago” and a Refresh button.
- Opening a wants-list page on Cardmarket refreshes that list automatically (it is already loaded, so this costs no extra request).
- A list older than 24 h shows a warning before optimizing.

**S2.3 Ingest card details** (Must). As a user I want each wanted card’s details read in, so offers are matched the way Cardmarket matches them.

- Read per card: amount, name (localized and English), expansion or “Any”, languages, minimum condition, signed, altered, foil and other finish flags, and Buy Price. Email Alarm is read but not used.
- An offer that violates a card’s details is never used for that card.
- Demand is per want row, not per card name: Swamp (V.1), (V.2) and (V.3) at 7 each are three demands of 7, never one “Swamp” demand. Today they collapse into one group that one offer serves (see the 2026-12 cart fixture: 7 of 21 planned).
- A want’s amount sets the desired quantity (overriding the cart’s default of 1 per card).
- Unparsed fields are shown as a warning, never dropped silently.

**S2.4 Multiple wants lists** (Should). As a user I want one main list plus optional pickup lists, so I can pick up extra cards when they are cheap.

- Exactly one list is “required”; any number are “pickup”.
- A card’s Buy Price is its ceiling; a card without one uses the markup rule from open question 5; a card with neither is shown as “no ceiling” and never taken.
- A card on two lists counts once, with the stricter details.

### E3 Paste-free input

**S3.1 Read Wizard results in place** (Must). As a user I want the panel to read the Wizard results page, so I skip copy-paste.

- Reading Wizard results never treats my own account as a seller (fixes the reported “Wanted Articles” delimiter bug). The HTML reader avoids the delimiter problem by design: each seller is a `detailed-result-card` with a seller link, item location, `idArticle`/amount inputs and a card table. Precondition: a captured Wizard results page that reproduces the bug, saved in Phase 0; without it this criterion cannot be tested.
- Results match the Wizard’s own totals within 0.01 EUR on two saved fixtures.

**S3.2 Read the cart in place** (Must). The existing cart extraction runs inside the panel with one click; the web-app hand-off is no longer needed.

### E4 Seller flagging

**S4.0 Respect the seller’s own method list** (Must, found in the 2026-12 cart). **Done 18 Dec 2026**, see the revision log. When a seller’s dropdown is read, only its methods are eligible for that seller; table rows are a fallback for sellers whose dropdown was not seen. Today a seller offering only a tracked parcel (8,80 €) is costed with a 4,88 € table letter, which understates the seller and would fake “headroom”. Also check the trustee rule against observed fees (one seller: 1% observed, 0.5% modelled).

**S4.1 Show shipping headroom** (Must). As a user I want to see, per seller, how many more cards ship at no extra cost, so I know where extra cards are cheap.

- Each seller row shows “+N cards, +X EUR before shipping goes up” from weight brackets and the untracked value cap.

**S4.2 Ranked flags** (Must). As a user I want sellers worth checking flagged and ranked, so I only check a few.

- Flags cover headroom and consolidation (a seller supplying 1 to 2 cards whose shipping exceeds the price gap elsewhere).
- Each flag states the euros at stake. No page is loaded to compute flags.

### E5 Targeted offer capture

**S5.1 Check flagged sellers in one run** (Should). As a user I want to capture offers from all flagged sellers with one click, so I don’t open each seller.

- The panel shows the page count and estimated time before starting; the budget defaults to 40 pages.
- Pages load one at a time, 2 to 4 s apart, from the content script on a cardmarket.com tab (not from the panel); the run is cancellable and stops on 429, login or challenge, keeping what it got.

**S5.2 Capture across lists** (Should). The run covers the required list and every pickup list, each counted in the budget. Cardmarket serves one wants list per seller-page request and caps a list at 150 cards, so each pickup list adds at least one page load per flagged seller. Default: at most 2 pickup lists, with the page count shown before the run.

### E6 Pickup optimizer

**S6.1 Optional cards under a ceiling** (Should). As a user I want the optimizer to add pickup cards only when they cost less than my ceiling, including the shipping they add.

- Passes all four points of the acceptance gate in the Optimization approach section.

**S6.2 Explain each pickup** (Should). Each seller with pickups shows the cards, their prices and ceilings, and the shipping and trustee the set added at that seller; each rejected flagged card shows why.

**S6.3 Fewer shipments within X EUR** (Could). A setting prefers plans with fewer sellers when the total differs by less than X (default 1 EUR).

### E7 Robustness

- **S7.1 Page health check** (Must): each page parser checks expected anchors and reports “Cardmarket page changed” instead of returning partial data.
- **S7.2 CI tests** (Must, done in Phase 0): a GitHub Action runs `tests/run-all.sh` on every PR; the Scryfall test runs the real module with a mocked `fetch`.
- **S7.3 Language-independent parsing** (Should): parsers rely on structure and attributes, not English labels; tested on a German fixture.

### E8 Recommended extras

- **Savings vs Wizard** (Should): show what KAIKATA saved compared with the Wizard plan. This is the proof the tool earns its keep.
- **Seller exclusion list** (Could): never use these sellers.
- **Shipping table staleness warning** (Could): warn when `shipping_data.json` is older than 90 days.
- **Trend prices from Cardmarket’s daily price guide** (Must for Phase 5, moved out of extras; verified 18 Dec 2026). No login, no page loads:
  - `https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json` (Magic, ~27 MB, ~131k entries, refreshed daily): `{ version, createdAt, priceGuides: [{ idProduct, idCategory, avg, low, trend, avg1, avg7, avg30, avg-foil, low-foil, trend-foil, avg1-foil, avg7-foil, avg30-foil }] }`.
  - `https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_1.json` (~21 MB): `{ products: [{ idProduct, name, idCategory, categoryName, idExpansion, idMetacard, dateAdded }] }`. Names have no “(V.n)”: versions are separate products.
  - Join key `idProduct`: in wants, Wizard and cart pages it is in the product-image path (`/1/<idExpansion>/<idProduct>/`); cart rows also have `data-product-id`. `idMetacard` groups all printings (for “Any expansion” wants).
  - Rules for the markup ceiling: use the trend of the product actually offered (printings differ, e.g. 43,03 € vs 19,00 €); use `trend-foil` for foil wants; missing or zero trend means unavailable, with no `avg30` substitution and no ceiling.
  - Fetch: the panel downloads both once a day on a user click (or on first optimize of the day), stores only the products of the current lists in `chrome.storage.local`, not the 48 MB. Host permission `https://downloads.s3.cardmarket.com/*` is needed in the manifest.
  - Test fixture: `tests/fixtures/price-guide-2026-12.json` (233 products) from `scripts/price-guide-subset.mjs`.
  - **Implemented 20 Dec 2026 (roadmap step 9):** `src/price-guide.mjs` joins the two downloads, stores only requested products and related printings in `kaikataPriceGuideV1`, refreshes after 24 hours or when requested coverage expands, and keeps stale data available with an explicit warning after download failure. Lookup is by `idProduct`, with separate foil trend and `printingsOf(idMetacard)` helpers. Missing or zero trends are unavailable; `avg30` is not substituted. The 233-product fixture subset is 67.9 KB; a two-product request plus a related printing serializes to 357 bytes. The module is independent of optimizer and panel workflow.
- **Plan history** (Could): keep the last 5 confirmed plans to compare runs.

### E9 Watchlist and price alerts

Proposed, unscheduled. A buyer watching one card should be able to set a target without building a cart. Keep Optimize available independently. Watchlist holds saved rules and Opportunities explains matches. See the [delivery plan](implementation-roadmap.md#watchlist-and-alerts).

| Story | Buyer outcome | Acceptance criteria |
| --- | --- | --- |
| A1 Local watchlist | Save a card from Wants or a “Watch with KAIKATA” action on a product page. | Add, edit, pause and delete without a cart or account. Persist printing, finish, quantity, target in cents and optional condition, language, seller country and reputation filters. Distinguish unit price from delivered total. |
| A2 Daily guide signals | See when a printing’s low or trend reaches my target. | Reuse E8 and show metric, finish and guide date. Missing, zero or stale values cannot trigger. Label as a market signal. Never infer stock, seller filters or delivered prices from aggregates. |
| A3 Browser notifications | Hear about a new match once. | Opt in, open the matching entry and mute it. Keep in-app results if permission is denied. Repeated imports and restarts do not repeat alerts. Re-arm after a fresh observation above target. |
| A4 Offer matches | Find qualifying listings in fresh Wants stock imports or offers on pages I open. | Check all requested filters and available copies. Flag unknown fields for review. Show seller, price, capture time and offer link when available. Explain coverage gaps and require a fresh check before buying. |
| A5 Buying opportunities | Find delivered-price matches, several watched cards at one seller, or additions to an existing cart with no extra shipping. | Recalculate shipping brackets and trustee fees before and after each change. Show incremental cost. Compare optimized Wants totals only for equivalent demand and constraints, with dated baselines. No automatic purchases or cart edits. |
| A6 Optional remote alerts | Receive messages while away from the browser. | Evaluate Telegram first, then email, Discord and web push. Document consent, unsubscribe, data retention, credential handling and costs. Unattended listing alerts require an authorized feed with sufficient coverage and freshness. |

**A2 implemented 20 Dec 2026:** `src/watchlist-signals.mjs` requests watched product ids, evaluates printing-specific low and trend metrics in integer cents, keeps foil/nonfoil metrics separate, and returns structured per-entry outcomes with guide date, freshness and explicit reason codes. Stale cache/source dates, missing or zero values, paused rules and rules without exact product ids cannot trigger. Delivered-total targets return unsupported until A5. Guide values are market signals only; seller filters and delivered costs are not applied.

Local checks run on refresh or capture. Show the last successful check and distinguish unavailable data from no matches. Verify usage terms before scheduled downloads or redistribution. Keep the static app usable without a service. Exclude centralized crawling and challenge bypass.

## Phase order

Seven phases (0 to 6), each shippable on its own; stop after Phase 4 and you already have a clearly better tool. The order puts cheap, no-fetch value first and the account-risk work after the ToS check.

| Phase | Scope | Exit criterion | Suggested model |
| --- | --- | --- | --- |
| 0 Baseline (done 18 Dec 2026) | S7.2 CI tests, HTML fixtures (wants list, Wizard results, seller offers, wants-list view, cart), calibrate the pickup markup (open question 5), verify the price guide download (works, see E8) | All tests green in CI; fixtures committed; price guide URL and format confirmed | Sonnet |
| 1 Side panel | S1.1, S1.2, S1.3, S3.2, S7.1 for the cart page | Full cart run without opening the web app | Opus for the module split plan, Sonnet to execute |
| 2 Wants lists | S2.1, S2.2, S2.3, S3.1 | Dropdown lists all wants lists; Wizard results read with no paste | Sonnet |
| 3 Flagging | S4.1, S4.2, Savings vs Wizard | Flags shown on the real-cart fixture with euros at stake | Opus |
| 4 Targeted capture | S5.1, S5.2 (extends the existing walker) | One budgeted run over flagged sellers, cancellable | Sonnet |
| 5 Pickup optimizer | S2.4, S6.1, S6.2, S6.3, price-guide trend prices | Acceptance gate in the optimization section passes | Opus to build, Fable or Opus to audit |
| 6 Extras and language | S7.3, remaining E8 items | Pick by real use after Phase 5 | Sonnet |

Phases 2 and 3 can run in either order. The session-by-session plan, with dependencies and a starting prompt per step, is `docs/implementation-roadmap.md` (18 Dec 2026). It splits Phase 1 into plan / split / panel, and adds two correctness steps found in the Phase 0 fixtures (S4.0 shipping, per-product demand with multi-offer fill) before the features that depend on them. Each prompt starts by checking itself against the repo, because earlier steps change the files later ones touch.

## Open questions

**Pickup markup rule (calibrated 18 Dec 2026)**

5. **Pickup markup rule.** Ceiling = trend + 0.40 EUR + 12% of trend, applied only when a card has no Buy Price. A single percentage cannot fit your answers (D needs 20% or more, F needs under 15%); a fixed allowance plus a smaller percentage fits all six. The gap includes added shipping and trustee cost, so crossing 25 or 100 EUR at a seller usually blocks a pickup. Both numbers are settings.

| Scenario | Trend | Offer | Gap | Allowed gap | Your answer | Rule says |
| --- | --- | --- | --- | --- | --- | --- |
| A | 0.08 EUR | 0.40 EUR | +0.32 EUR | 0.41 EUR | Yes | Yes |
| B | 0.80 EUR | 1.30 EUR | +0.50 EUR | 0.50 EUR (0.496) | Leaning no | No, borderline |
| C | 5.00 EUR | 5.40 EUR | +0.40 EUR | 1.00 EUR | Yes | Yes |
| D | 5.00 EUR | 6.00 EUR | +1.00 EUR | 1.00 EUR | Yes | Yes, borderline |
| E | 30.00 EUR | 32.50 EUR | +2.50 EUR | 4.00 EUR | Yes | Yes |
| F | 30.00 EUR | 34.50 EUR | +4.50 EUR | 4.00 EUR | No | No |

**Resolved (18 Dec 2026)**

- API access: not available to private users; architecture stays extension-based.
- Terms: no explicit rule on browser extensions; data access is framed around the closed API. Treated as unofficial risk; mitigations in the risks section.
- Wants-list fields: amount, name, expansion, languages, minimum condition, signed, altered, foil/finish, Buy Price, Email Alarm.
- Seller wants page: one wants list per request; lists cap at 150 cards.
- Audience: only you for now; destination stays Germany.
- Distribution: unpacked ZIP first.

## Revision log

**18 Dec 2026, after checking the repo**

- Phase 0 is smaller than planned. `tests/run-all.sh` already existed (26 files, all green); only the GitHub Action was missing and is now added. The Scryfall test previously tested a mock defined inside the test file; it now runs `src/scryfall.mjs` with a mocked `fetch`, which found and fixed a bug (a whitespace-only card name triggered an API call).
- The “Wanted Articles” Wizard bug is not recorded in the repo. S3.1 now requires a captured page that reproduces it.
- Required demand has one source (Wizard result or cart). The required wants list supplies card details only. This removes the conflict between S2.1 and the Wizard seed.
- The pickup acceptance gate works per seller, because added shipping is not separable per card.
- Trend prices became a Phase 5 dependency; without them, pickups are limited to cards with a Buy Price.
- S1.3 only migrates the extension’s storage; web-app plans stay in the web app.
- Page fetching stays in the content script; the panel never fetches Cardmarket pages itself.

**18 Dec 2026, page captures (Phase 0 fixtures)**

- Committed anonymized fixtures in `tests/fixtures/pages-2026-12/` (wants list, Wizard results for that list, two pages of one seller’s Singles), made with `scripts/anonymize-page.mjs` and covered by `tests/page-fixtures-2026-12.mjs`.
- The existing wants-page parser reads real seller pages correctly (40 of 40 offers, identical before and after anonymization). The captures are the seller’s general Singles view, not the “Articles on My Wants List” view (`?idWantslist=`); one capture of that view is still needed.
- Wants list: 12 wants / 30 cards; no Buy Price is set on any of them, so Buy-Price ceilings (S2.4) need another capture. Wants with “Any” expansion link to `/Cards/<name>`; specific ones to `/Products/Singles/<set>/<name>` — S2.3 must handle both.
- Your own account appears under “Sellers with the Most Cards” on your wants page. Any parser that collects sellers from a wants page must exclude the logged-in user; this is a likely origin of the “own account as seller” symptom.
- The Wizard page’s HTML holds everything S3.1 needs; its per-seller totals sum exactly to the summary strip (336,28 €).
- The “Wanted Articles” paste bug could not be reproduced from HTML (what a paste contains depends on Cardmarket’s CSS). With S3.1 reading HTML, the paste path only needs a regression test if you still paste; capture the pasted text once if so.

**18 Dec 2026, cart and wants-list view captures**

- Added `cart.html` and `seller-wants-view.html` to the page fixtures. The anonymizer now also redacts the cart’s shipping address and the buyer’s user id, and replaces seller account ids and shipment ids. The extension’s cart extraction, run on the fixture in headless Chromium, gives 10 sellers / 30 copies with no warnings (`tests/fixtures/real-cart-2026-12.txt`).
- The model reproduces the cart to the cent for 8 of 10 sellers, and KAIKATA’s “current” total equals the cart (336,53 €).
- Three findings change the backlog: variants of one card collapse into one demand (S2.3 now says demand is per want row); a seller’s method list is not respected (new S4.0, which must land before headroom flags); one trustee fee is off (S4.0).
- Because of the first two, KAIKATA reports a 12,82 € “saving” on this cart without changing a single seller. “Savings vs Wizard” must not ship before S2.3 and S4.0, or it will show savings that are model error.
- The wants-list view parses with the existing parser (1 hit, wants-list id read from the URL), and that hit is the article the Wizard picked at that seller.
- In this cart, one card was moved from the Wizard’s seller to another; it costs 0,25 € more than the Wizard’s choice (18,60 € vs 18,35 €).

**18 Dec 2026, price guide verified (Phase 0 closed)**

- Both public downloads work without login (format and rules under E8). Every product on the captured pages has an entry; product ids are recoverable from the pages, so trend lookups need no extra page loads.
- The anonymizer now keeps product-image tooltips, because they carry the `idProduct`.
- Still optional: a wants list with Buy Prices set, to test Buy-Price ceilings on real markup (synthetic tests can cover it until then).

**18 Dec 2026, S4.0 shipping and trustee (done)**

- A seller whose dropdown was read is restricted to the methods it lists; the country table stays as `fallbackOnly` rows. Exceptions, each from evidence in the fixtures: lighter weight brackets of a class the seller lists (the dropdown reflects the cart’s weight), and untracked table rows when the dropdown was read at 25 EUR or more (Cardmarket hides untracked methods from there; Seller09 in the 2026-09 cart). Rule and reasons are in the header of `src/shipping-calibration.mjs`.
- Trustee rate: every tracked letter paid 1 % (Seller10 “Brievenbuspakje” in the Tracked Letter category, Seller09 “Lettre Suivie”, Seller17/21 “Kompaktbrief + Einschreiben”), every tracked parcel 0.5 % (DHL Paket, Bpost, DPD, a 3 kg “registered” parcel). The model now uses 1 % for tracked letters, 0.5 % otherwise. The table data carries no registered flag, so the old flag never fired.
- The importer now reads the cart’s “Trustee Service” line; a plan that keeps a seller’s cart selection uses the observed fee. This exposed a latent bug: an unread fee (null) counted as 0 and was treated as exact.
- `real-cart-2026-12`: all 10 sellers equal the cart on the cart’s own selection (shipping, method, trustee). The rule alone, without the observed fee, matches 9 of 10.
- Snapshot change: `real-cart.mjs` and `candidates.mjs` 211.37 → 211.69, same 13 sellers, every shipping value unchanged. The +0.32 is trustee only: Seller17 0.14 → 0.28 (the cart charges 0,28 for the same method) and Seller04’s 12-card subset 0.19 → 0.37 (same Kompaktbrief + Einschreiben method as Seller17/21). The fuzz and plan snapshots are unchanged.
- **Open question:** Seller06 pays 0,05 EUR trustee on 9,03 EUR, below the 25 EUR threshold. Either “Use Trustee service” was switched on or the seller has fewer than 5 sales; the cart text shows neither. The model keeps the observed fee for the cart’s own selection and charges 0 for other subsets. A capture with the toggle state, or the seller’s sales count, would settle it.
- Not decided by the evidence: whether a registered parcel pays 1 %. The only registered parcel seen (Seller04, 2026-09) paid 0.5 %.

## Revision log — 18 Dec 2026 (merge of `main` into the Phase 0 / S4.0 work)

- `main` had moved on (extension 2.0.0: wants flow, host adapter, packaging, candidate impact). Merged into this branch; conflicts only in `.gitignore`, `CLAUDE.md`, `index.html`, `src/app.mjs` (importer import + cache-bust strings, now aligned in `app.mjs` and `host.mjs`).
- `tests/candidate-impact.mjs` came from `main` with the old trustee model: cart-only total 211.37 → 211.69 and the stock-plan saving 8.18 → 8.10 (203.19 → 203.59). Same cause as the `real-cart.mjs` change (tracked letters pay 1 % trustee); the plans themselves (add 1, remove 1) are unchanged.
- Roadmap: the 211.37 references in the preamble and steps 3 and 5 now say 211.69.

## Revision log — 18 Dec 2026 (roadmap step 2: app.mjs split plan)

- `docs/app-split-plan.md` added (no code moved): 123 functions of `src/app.mjs` assigned to 16 new modules plus `optimizer-search.mjs` (extended), 18 commits in dependency order, acyclic import layers, `ui.render` bus instead of direct `render()` imports, `__testing` kept at 22 members, side panel store design.
- Decided by the owner: step 3's 800-line criterion covers `app.mjs` and the modules the split creates; `src/parser.mjs` (1,312 lines) is out of scope and would be a separate step.

**18 Dec 2026, S1.2 module split executed (roadmap step 3)**

- `src/app.mjs` went from 3,179 to about 150 lines (entry point: `boot`, `render`, `ui.render = render`, `__testing`). The code now lives in 15 modules under 800 lines each (largest: `view-results.mjs`, 573). Function bodies were moved verbatim; only import/export lines and `render()` → `ui.render()` changed.
- Result is identical before and after: all tests and snapshots unchanged (`real-cart.mjs` 211.69 €, fuzz, plan snapshots), a local Playwright DOM hash of six regions on three fixtures (parse, optimize, expand a card, raise a quantity) is identical, and the result strip of the 2026-12 cart renders byte-identically (`docs/screenshots/app-split-before.png` / `-after.png`).
- Two deviations from `docs/app-split-plan.md`, both import-cycle fixes found while moving: `renderDesiredCards` (it attaches the Optimize button handler) lives in `view-review-handlers.mjs`, not `view-review.mjs`, because `view-review` ↔ `optimize-run` would be a cycle; `view-input.mjs` imports `clearInput` from `input-flow.mjs` (one-way). See the updated plan.
- New guards: `tests/import-versions.mjs` (one `?v=` specifier per module, no cycles), `tests/app-split.mjs` (`__testing` surface, size limit, window hooks), `scripts/dom-snapshot.cjs` (local only). `tests/correctness-ui-warning-copy.mjs` now reads the concatenated `src/*.mjs` source, since the UI copy it greps moved out of `app.mjs`; its assertions are unchanged.
- Found and left alone: `state.showDebug` is read but never declared; `scryallLookupInProgress` / `initScryallCache` keep their misspelling; unused functions that were already dead before the split (`sellerSummaryTableTemplate`, `sellerItemBreakdownTemplate`, `fieldTemplate`, `referencePriceDisplay`, `referenceDeltaDisplay`, `referenceSourceIcon`, `toReviewData`, `formatSavings`, `countryReviewTemplate`, three `*EmptyState` helpers, `sellerNameForCost`) moved along as they were.

**18 Dec 2026, side panel foundation (roadmap step 4, extension 2.1.0)**

- The panel is the existing app page, not a second UI: `app/panel.html` is the packaged `index.html` plus a surface marker, loading the same `src/*.mjs` (S1.2). The GitHub Pages app and the app tab are unchanged. The toolbar icon now opens the panel; "Open in a tab" in the panel and "Transfer to KAIKATA" on the cart page still open the tab.
- S3.2: "Read cart from this page" asks the cart tab's content script (message `KAIKATA_READ_CART`), enabled only when the active tab is the cart. Page fetching stays in content scripts.
- S7.1 (cart): the extractor checks `section[id^="seller"]` against `[data-article-id]` rows and reports "Cardmarket page changed" instead of partial data. The cart extraction of the 2026-12 fixture is byte-identical with and without the check. Side effect: the old heuristic fallbacks for other markup are no longer reached when the anchors are broken.
- S1.3, scoped down on purpose: the wire keys that content scripts and `background.js` read keep their names (they already end in a version), so the "migration" adopts and repairs them once instead of moving data; the new `kaikataPanelStateV1` holds what only the panel needs. Plan schema v1 and v2 still load. Web-app localStorage plans are not migrated (documented loss).
- The panel restores the cart text and the user's choices and recomputes the rest (re-parse, re-optimize if it had a result), so a new app version never reads stale derived data. Quantity edits that do not re-render are persisted through the review area's change/click events.
- Confirming in the panel stores the plan as before and no longer opens a cart tab; the cart content script now reacts to `storage.onChanged` and draws the marks on the open cart tab immediately.
- Verified in real Chromium with the unpacked extension (`scripts/panel-e2e.cjs`): read cart, optimize, confirm, marks on the cart tab, reload restores; broken anchors are reported and nothing is imported. Not verified: the real side-panel chrome (headless Chromium cannot open it), so the panel page runs as a tab with `chrome.tabs.query` pinned to the cart tab; and a live Cardmarket page (fixtures only).
- Page types are detected for wants list, Shopping Wizard and seller offers too (S1.1), but only the cart is read so far.

## Revision log — 18 Dec 2026 (roadmap step 5: demand model, multi-offer fill)

- **Versions merge or split by one rule** (`findSplitCardKeys`, `src/offer-groups.mjs`): by default every printing and "(V.n)" version of a card is one demand, so listings compete as alternatives. A card is split into one demand per version only when ONE seller's cart holds two or more different versions of it (Swamp (V.1)/(V.2)/(V.3) at Seller06). The split demands keep the suffix in their name. A plain "split every version" rule changed `real-cart.mjs` (35 → 40 groups, 211.69 → 271.87 €), because the 2026-09 cart lists "Sol Ring" and "Sol Ring (V.3)" at different sellers as alternatives; that is why the rule is conditional.
- **Demand key is the card name, not idProduct.** `productId` is captured (extension 2.0.1) and carried on offers, but wants-page candidates have none and match by name, so an idProduct key would have broken candidates and cross-printing alternatives. Wants-page candidates (`normalizeOfferKey`) still strip the suffix, so they only join merged demands. Revisit when step 6 reads wants lists with product ids.
- **Multi-offer fill** (`src/demand-fill.mjs`, `optimizer-search.mjs`): a demand that no single eligible listing can hold, but the eligible listings together can, is expanded into one unit slot per copy. The search never gives a listing more slots than its quantity (single move, seller removal and seller addition all check it), and the plan merges slots back to one entry per listing (`requiredQuantity` = copies). Scoring is unchanged. Demands one listing can hold stay single-offer, exactly as before.
- **Known limit:** a demand one listing can hold is never split across cheaper listings, even when that would be cheaper; that is what keeps single-offer results identical to before. Candidate for a later step.
- `insufficientGroups` is now per demand (eligible listings together fall short), and the cost note reads "could not be fully covered by the available offers".
- Real cart 2026-12 with the cart's quantities: 21 of 21 Swamps, plan 336,53 € = cart. The committed fixture was regenerated with `productId` / `articleId`; all other fields are identical to a fresh extraction.
- Results: `real-cart.mjs` 211.69 €, seller-moves fuzz 98.7 % (unchanged), new multi-offer fuzz (150 small instances needing 2–3 listings, brute force over all allocations) 99.3 %, 35 cards / 140 offers / 6 sellers in ~7 ms.

## Revision log — 19 Dec 2026 (roadmap step 5a: side panel step flow, extension 2.2.0)

- **Shell only.** The panel is now cart → lists → sync → plan → walk → verify, one open step, finished steps as a one-line summary (tap to reopen), upcoming steps hidden, one sticky primary button per open step. The existing views were moved into the step cards (input → cart, review → lists, wants-stock status → sync, results → plan, cut lists + dropped sellers → verify); nothing was duplicated and no optimizer, shipping, candidate, parser or content-script code changed. Website and app tab are unchanged (`scripts/dom-snapshot.cjs --compare`: identical on 72 regions against `origin/main`).
- **The step is derived, never stored** (`src/panel-steps.mjs`, pure). Two UI flags had to exist because the spec's wording needs "accepted" and "skipped": `listsAccepted` (set by the lists primary button) and `syncSkipped` (the sync primary button when no wants stock is loaded; with captures the flow passes sync by itself). Both belong to one cart (`cartKey` = hash of the canonical cart) and reset when another cart is read.
- **"Confirmed plan" comes from storage**, not from a new app state field: the panel reads `cartforgeConfirmedPlanV3`, keeps a summary (add rows, removal count, total) and follows `storage.onChanged`. It counts only if its cart fingerprint matches the parsed cart, it has not expired, and its `selectedTotal` equals the plan on screen; a stale or re-optimized plan sends the flow back to "plan" instead of showing Verify for numbers that are no longer the plan. Judgment call beyond the spec: on a seller's offers page the walk opens only if that seller has add rows; any other page with a current plan (wizard, wants list, other) stays on "plan".
- **Reload.** `kaikataPanelStateV1` gets four additive fields (schema stays 1): `openStep` (only a step the user explicitly reopened; the current step is re-derived on load so it cannot be stale after the panel was closed for a day), `listsAccepted`, `syncSkipped`, `flowCartKey`. A pre-2.2.0 save that had an optimization restores as past lists and sync. A reopened step is released by any primary action, a page-type change, or a read cart.
- **Primary buttons drive the app's own controls** (`#runOptimizationButton`, `#confirmPlanButton`, hidden by CSS inside the panel). Side effect to know: their busy/disabled state is not mirrored on the sticky button; the confirm status text still shows in the plan card.
- Verified in real Chromium (`scripts/panel-e2e.cjs`, updated to the step flow): read cart → lists opens with "Cart · 12 cards · 10 sellers · €336.53" → reopen cart and lists keep the cart → sync → plan → optimize → confirm → verify with the cut list, marks on the cart tab → a stored plan with an add row at Seller06: offers page of Seller06 opens walk and lists it, a seller without add rows does not, cart opens verify → reload restores a reopened step. Not verified: the real side-panel chrome (headless Chromium cannot open it, as in 2.1.0) and a live Cardmarket page.
- Open for later steps: the walk card has no progress tracking ("done at this seller") and no cart navigation beyond opening `cardmarketCartUrl` in a new tab (5b / 8); the sync card only shows the existing candidate status, the wants checklist stays in the cart page overlay.

## Revision log — 20 Dec 2026 (roadmap step 6A: wants-list and Wizard parsers)

- Pure readers in `extension/cartforge-wantslist-parser.js` and `extension/cartforge-wizard-parser.js` reuse the existing tiny HTML tree. The first reads the list ID/name/counts and each desktop want row (quantity, card/product ID, expansion or Any, languages, minimum condition, foil/signed/altered, Buy Price, Email Alarm, idWant), plus all 13 list IDs and names from Move/Copy. Other-list counts are unknown until their pages are read.
- The Wizard reader only accepts sellers inside `detailed-result-card` and `seller-name`, so the buyer profile elsewhere on the page cannot become a seller. It reads article IDs, quantities, names, product IDs, expansion, language, condition, extras and prices, plus each seller's country and costs. It reconciles seller and summary totals within 0,01 € and warns on missing or inconsistent data.
- The 2026-12 fixtures yield 12 wants / 30 copies, 10 Wizard sellers / 30 copies, 276,83 € articles + 59,45 € shipping = 336,28 €. Two new Node test files cover malformed input and regressions; the existing optimizer snapshots stay unchanged.
- 6B still needs content-script capture and panel review/selection/freshness. 6C still needs restriction-aware demand and Wizard optimizer integration. The image product ID on an “Any expansion” want identifies the thumbnail printing only; 6C must not treat it as a product restriction. The current fixture has no nonzero Buy Price or changed page language; capture those cases before relying on them for UI decisions.

## Revision log — 18 Dec 2026 (UI/UX parked as roadmap step 13)

- The owner wants a guided flow (empty start state, wants-list selection, "data loaded, approve fetching", a seller-by-seller walk that follows the active seller tab), but only **after** the features exist. Captured in `docs/ui-journey-notes.md`, with the product brief in `docs/designer-brief.md`, and added to the roadmap as step 13 (depends on step 10). A first Figma draft is kept for reference (`docs/screenshots/figma-first-draft-2026-12.webp`); its structure is not to be reused.

## Revision log — 20 Dec 2026 (roadmap Step 6B, extension 2.4.0)

- Combined #73 (`78d1eb4`, wants/Wizard parsers) and #74 (`6afb8d6`, live additions/manual capture); kept both CLAUDE.md conflict contributions. Confirmed 44/44 baseline before implementation.
- S2.1/S2.2 review and persistence now work in the existing panel: all discovered lists, known counts and explicit unread states, persistent selection, timestamps, manual current-DOM refresh and warnings at 24 hours. Startup reads all already-open wants detail pages; navigation while the panel is open reads new pages. No automatic requests or panel fetches were added.
- S3.1 now has content-script Wizard capture and seller/article/cost review with all parser warning levels visible. Failed reads preserve the previous capture and show partial diagnostics; save failures offer retry. The fixture has 10 sellers, 30 copies, 276.83 EUR articles + 59.45 EUR shipping = 336.28 EUR. Trustee is not separately available in this reader and is explicitly unknown.
- Captures live in `kaikataPageCapturesV1`, separate from cart, candidate, plan and seller-addition state. Step 6C now applies demand restrictions and routes Wizard results into optimization; Step 6 is complete.
- New fixture/malformed-input/persistence tests are registered in `tests/run-all.sh`; host and packaging regressions expanded. Browser checks and limitations are recorded in [the Step 6B handoff](step-6b-handoff.md).

## Revision log — 20 Dec 2026 (roadmap Step 6C, extension 2.5.0)

- Added `src/offer-demand-adapter.mjs` as an explicit boundary from `kaikataPageCapturesV1` into existing demand groups. A selected wants row constrains only required cart/Wizard cards; it cannot add demand. Quantities remain per row. Printing, language, minimum condition, foil, signed and altered are checked without defaulting unknown values to unrestricted. The panel exposes unresolved matches and an explicit per-row override.
- Wizard imports use the existing extracted-cart importer. Seller article rows and quantities are retained, and the Wizard observed shipping cost is preserved as an override. The Wizard does not report trustee fees; these remain unknown, are excluded from known-cost subtotals, and block savings claims. If a Wizard shipment's selected contents change, its observed shipping price is marked as a reference, because the new charge is unknown.
- `tests/offer-demand-adapter.mjs` adds adversarial and 2026-12 wants/Wizard fixture checks. After reconciling with latest main, the combined suite plus performance passed 53/53. Extension packaging passed at 2.6.0. Both Chromium panel fixture scripts passed in a separate checkout with cached Playwright. Live Cardmarket remains unverified.
- Step 7 readiness: do not claim savings against Wizard until trustee and changed-shipment costs are known, or constrain comparisons to complete equivalent baskets.

### Step 6C correctness follow-up

Reproduced against main at `56d2d9a`. The current fixtures pass, but the following cases still need regression tests and fixes before Step 7 savings comparisons.

- Preserve selected Wizard copies across sellers and distinct printing/finish identities. Block missing prices and quantities and retain nested warnings.
- Honor explicit exclusions, share capacity across overlapping wants and price only allocated stock. Keep shortages visible.
- Exclude uncertain shipping from known costs, preserve registered-mail status for manual shipping overrides and reject incomplete comparison baselines.
- The four-card search counterexample costs €40 versus an enumerated €37 minimum. Distinguish this search gap from infeasible allocations and the existing split-offer limitation.

## Revision log — 21 Dec 2026 (Step 6C listing capacity audit)

- Corrected three audited demand-allocation defects: all-excluded variants stay excluded; overlapping wants rows now share physical listing stock; short demands allocate only available copies and retain the unfilled quantity by demand.
- Initial assignment handles shared-listing groups narrow-first, prioritizes exact printings on ties, splits competing multi-copy rows and reassigns occupied copies along a path to spare stock, while search moves and merged result rows pass the same aggregate listing-capacity invariant. The ordinary single-listing demand rule and its price model remain intact.
- Partial subtotals include allocated copies only, savings are suppressed (including the wants-stock comparison), and the confirmed-plan path rejects incomplete demand. Candidate stock can be surfaced as a more complete plan without inventing a savings figure. `tests/listing-capacity.mjs` covers both wants-row orders, reassignment, search moves, result merging, exclusions, partial totals and confirmation.

- Capacity follow-up: verified both orderings of a two-copy flexible want competing with a one-copy exact want and compared all 343 three-row language combinations against a maximum-fill oracle. These tests establish allocation feasibility for those fixtures, not global cost optimality.
