# KAIKATA – Cardmarket Cart Optimizer: development guide

A browser extension that lowers the total of a Cardmarket order: it reads the cart or a Shopping Wizard result, sellers' stock and the wants list, and plans which seller to buy each card from (cards, shipping, trustee fee).

**Stack:** vanilla JavaScript (ES modules), HTML, CSS. No framework, no build step.
**Product:** the browser extension only (`scripts/package-extension.mjs`). The GitHub Pages website was retired on 24 Dec 2026: do not build or test website behavior. `createWebHost` in `src/host.mjs` is an inert host for the page opened without the extension (Node tests, local browser checks).
**History and older notes:** `docs/history.md`. Read it for why something is the way it is; do not add new history here.

## Rules
- **Version:** every build the owner installs gets its own number (`extension/manifest.json` + a `CHANGELOG.md` entry, which packaging requires). First digit: a fundamental change. Second: a new feature. Third: fixes only.
- **One version per module:** one `?v=` specifier per module across `src/`, otherwise the browser loads two instances and `state` is duplicated. Change a module → bump its `?v=` in all importers. `tests/import-versions.mjs` also forbids import cycles.
- **Module size:** under 800 lines each (`tests/app-split.mjs`; `parser.mjs` excepted). Nothing new in `app.mjs`. Modules never import `render`; they call `ui.render()` (`app-context.mjs` holds `state`, `elements`, `ui`).
- **Page text** goes into the DOM through `textContent`; templates use `escapeHtml` / `escapeAttribute`. No `eval`.
- **No request without the user's press.** The one exception is the public price files (see Price history).
- **Cardmarket:** never load, press or navigate on checkout pages. KAIKATA changes the cart only after the user answered its question for that very run. Every rule: `docs/ux/three-step-panel/spec.md` section 7. Only `cart-press-content.js` presses, only Cardmarket's own buttons.
- **Figures:** an uncertain figure looks uncertain (Estimate, partly read, possibly sold). A saving that depends on unshown copies is never green.
- **Privacy:** no real seller names or data in the repo; use the fixtures. Raw captures go in `_private/` (gitignored) and through `scripts/anonymize-page.mjs` / `anonymize-cart.mjs`. The user's private repository name never goes into this public repo.
- **Change both sides together:** the shock-email list format (`src/shock-email-list.mjs` here, `src/watchlist.mjs` in the price archive).
- **Wire keys keep their old names** (`CARTFORGE_CART=`, `cartforge…V1` storage keys, `CARTFORGE_V3_…` messages): content scripts read them. Confirmed plan schema v1 and v2 both load.
- **Tests:** add new test files to `TEST_FILES` in `tests/run-all.sh`, or CI does not run them. Each file has a 15 s limit there; slow cases get their own file. Change an existing assertion only if the intended behavior changed, and say so in the PR.
- **Icons:** Lucide (`panel-icons.mjs`), never text symbols. Text contrast 4.5:1 in light and dark; widths 360 to 420 px.

## One surface
The side panel (`app/panel.html`, packaged from `index.html` plus a surface marker) is the only app page; the old tab page went with 3.3.0 (before that: `docs/history.md`). "Watch with KAIKATA" on product and wants pages stores the card (`kaikataWatchIntentV1`), then the worker opens the panel (`chrome.sidePanel.open`, which Chrome allows only if nothing is awaited before it). The panel reads it once, when it starts and while open. The cart page shows only the marks of a confirmed plan; the round logo with its box ("Transfer to KAIKATA", copy, wants stock, "Only removals") was removed. The panel still takes a cart from `cartforgeIncomingCartV1`, which only the browser checks write now. A handed-over cart counts like "Read my cart", so a confirmed plan is compared, not replaced.

`index.html` also holds two hidden parts: `#cartInput` (the cart JSON as saved) and the form for unknown shipping (`plan-unresolved.mjs`), which moves into Plan.

## Side panel
Design: `docs/ux/three-step-panel/` (`spec.md` decides behavior, the prototype decides looks). Steps `cart`, `plan`, `apply` (`panel-steps.mjs`); old saves with `lists`, `sync`, `walk` or `verify` still open. Always opens on Home. Home reads "done" only from the Check out press (`planDone`), never from a confirmation. "Start over" appears once there is a cart or stored plan and asks before clearing a confirmed plan.

**How it is built:** each screen is a pure model plus a DOM builder (`panel-step-*.mjs`, `panel-view.mjs`: redraw only when the model changed). `panel-step-views.mjs` feeds them and routes actions; `panel-flow.mjs` is the controller and persists `kaikataPanelStateV1` (additive fields only).

- **Cart:** `panel-step-cart.mjs` joins cart and wants list (`panel-step-lists.mjs` is the list part). `cartTotalNow` (`seller-cost.mjs`) is the one "now". A want without a minimum condition can be given one (`choice:minCondition:EX` in `wantsApplied.overrides`); it never replaces a condition read from the list.
- **Plan:** shows the cart as it is until the seller check is done or skipped (`checkPhase`). Seller rows: `panel-plan-sellers.mjs` (row totals add up to the key number).
- **Figure beside a swap:** first the quick search's, never too low and shown as "up to" (`atMost`); then `exactFigures` (`exact-plan.mjs`) puts in what the press does, opened sellers first, closed ones for 60 s, only when no plan is being calculated. Its picks are the plan of the press (`planOf`).
- **Shipments, Swap, Keep, Undo:** `panel-plan-choices.mjs` (state), `plan-choice-engine.mjs` in `plan-choice-worker.mjs`, pure `plan-choices.mjs`. A chosen plan is a full optimizer result, completed by `finishPlan` like a normal run. A swap is found by seller and article ID after every new run, else dropped with a message.
- **Apply:** pure `applyStepModel` decides groups, order, states and the next press; `offer-search.mjs` does "Show" through `host.openPage` (one tab; cart, Wizard and seller pages only) and `KAIKATA_FIND_OFFER` in `wants-page.js`. In the cart = `planProgress(plan, cartRecord(...))`. "Check my cart" never re-imports the cart; only "Use this cart for a new plan" does, after a question.
- **KAIKATA changes the cart itself:** `panel-press-confirm.mjs` asks before every run → `cart-press.mjs` is the order of the work (cart read first and last, 2 to 4 s pause, one card at a time, stops at anything unexpected) → `host.pressCart` sends `KAIKATA_PRESS_CART` once → `cart-press-content.js` reads plan, consent (`kaikataCartPressV1`, also the lock) and cart record from storage itself and asks the pure `cartforge-cart-press.js`. A press without proof (`kaikataCartPressRecordV1`) is never repeated before a cart page opened later was read. A card is never added while the cart holds a copy of it from that seller that the cart page could not assign to the plan (`stray`: a lower price, another condition or printing). Adding goes through seller pages only, never the Wizard's buttons (never tested live). Removing takes plan rows marked REMOVE or KEEP n OF m, and only when every planned card is on that cart page (`planRemovals`).
- **Before you buy:** `panel-plan-buy.mjs` words and draws the facts of `card-check.mjs` (notes under planned cards and one block). Downloads only on its button; never advice, and "not checked" never reads as "nothing cheaper".
- **Planning again with cards in the cart:** `plan-hold.mjs` (`planBase` → `buildHold` → `setPlanHold`).
- **Bought cheaper than planned:** a cart row with the article ID of an offer the plan buys, no differing detail and a lower price is that planned row (`cheaperOwn` in `cartforge-matching.js`); with another article ID it stays unmatched. The same code decides removals: `tests/cheaper-than-planned.mjs`.
- **Another printing in the cart:** plan rows carry `anyPrinting` (`anyPrintingListings` in `confirmed-plan.mjs`) only when every wants row they serve takes any printing and the user chose no version. Then another printing with the same known condition, language, extras and price counts; any other stays unmatched and is named (`otherPrintingOf`).
- **Saving the panel state:** `createSaver` (`store.mjs`) saves 400 ms after the first change. It must not wait for redraws to end, because a calculation keeps them coming.
- **Accessibility** (`docs/accessibility.md`, `panel-a11y.mjs`): never put `role="status"`, `role="alert"` or `aria-live` on something that is drawn; an `alertBox` in a `mountView` is announced by itself, anything else through `announce()`. Field borders use `--field`, not `--input`.
- **English only:** `extension/cartforge-language.js` is the first script of every content script group and refuses pages in another language; `englishUrl` (`page-type.mjs`) is the panel's side. Why, and what full support would take: `docs/german-cardmarket-plan.md`.

## Calculation
- **Demands:** `offer-groups.mjs` merges all printings of a card unless one seller's cart holds several versions (then one demand each). `offer-demand-adapter.mjs` applies the wants list's rules per want; unknown fields block matching and are asked. Shared listing capacity: `optimizer-search.mjs` (`assertListingCapacity`). Incomplete plans cannot be confirmed and show no saving.
- **Stock offers** (`candidates.mjs`): one article is one listing; only offers really read count (`offer-check.mjs`); `stockCaptures()` in `candidates-flow.mjs` is the only source of captures. With a wants list only that list's stock counts.
- **The saving compares the same cards** (`same-cards.mjs`, `compareWanted` in `candidates-flow.mjs`): copies of the cart or Wizard result that no demand wants any more (quantity lowered, given up by the list) leave `comparisonTotal` and `comparisonShipments`, with the parcels only they needed. Of a card at several sellers the cheapest copies stay. A printing or copy that another one replaces stays in the comparison. Every Wizard result is trimmed the same way (`costOfWanted` in `bestSingleResult`).
- **Search:** `optimizer-search.mjs`, then `optimizer-refine.mjs` (never dearer), split copies only if cheaper. A heuristic, not proven optimal; `plan-choices.mjs` results stay `proven: false`. Loading more sellers or results never makes the plan dearer.
- **Exact calculation:** after the search, HiGHS as WebAssembly (`vendor/highs/`, update steps in its `README.md`; the manifest needs `'wasm-unsafe-eval'`) looks for the cheapest plan and proves it. `exact-model.mjs` reads every parcel cost out of `estimateSellerCost`, so shipping and fee rules are not written twice. The exception is a parcel a Wizard result showed (`boxesOf`, `boxCells`): change that together with `splitWizardCharge` and `observedElsewhere`. The model must never price a parcel dearer than the app, or a false "proven" is possible; `tests/exact-plan-wizard.mjs` (`ORDER_RUNS`, `ORDER_SEED`) compares with every possible plan. `exact-plan.mjs` solves up to four shipment counts (20 s each, 60 s in all), `exact-runner.mjs` starts one `exact-worker.mjs` per calculation. Not calculated: plans with missing copies or unknown shipping. "Proven" means with the loaded offers and KAIKATA's own estimates.
- **Offers without a product ID** join the cart version their name gives (`printingRule.version`); one without a version in its name joins the last version. A wants row that takes any printing takes them all.
- **Shipping:** a price seen at a seller is that seller's; for others in the country without one it is an estimate, the higher if they differ. `shipping_data.json` (to Germany; refresh about every 3 months with `scripts/shipping-refresh-snippet.js`), calibrated per cart from each seller's dropdown (`shipping-calibration.mjs`, reasons in its header).
- **At most 8 copies of one product from different sellers** (`product-limit.mjs`), more only from one seller. Only products an order could buy too often are marked (`limitedProduct`), so every other plan is untouched; a cart or Wizard result that itself holds more is taken at its word. Search, exact calculation and swaps share the mark.
- **Sellers that only ship tracked:** the sign on one offer (`trackedOnly`, `shippingSigns` in `cartforge-wants-parser.js`, only stored when seen) removes the untracked table rows of that seller; a price seen in the cart or the Wizard still wins. An offer marked `unavailable` (the seller does not ship here) is dropped in `stockCaptures()`.
- **Real parcels** (`plan-parcels.mjs`): "Check my cart" reads each seller's shipping and fee. A parcel that lies in the cart exactly as planned and costs over 0.50 € more is named, and one press plans again with that price for exactly that parcel (kept in the hold). Cards in the cart stay unless moving that parcel's cards saves more than 0.50 €; what is left over is listed to remove (`leftOver`).
- **Trustee fee:** the cart's own fee when a seller's selection is unchanged, else estimated from 25 € (or <5 sales): 1 % for tracked letters and tracked parcels whose table row ends at 150 € or less (`FULL_TRUSTEE_RATE_MAX_VALUE`), else 0.5 %. Cardmarket's fee table names 0.5 % to 1 % "depending on the selected shipping method", rounded up to the next cent; which method pays which is derived from receipts. No receipt seen for limits between 150 and 500 €. In whole cents (`calculateTrusteeFee`). A Wizard's shipping price already holds the fee: never add one on top of an unchanged Wizard parcel (`trusteeSource: "in_shipping"`); where the parcel changes, `splitWizardCharge` takes the old fee out first.
- **Wizard results** (`wizard-results.mjs`): all of the last 24 h; `baseResult` is imported and alone sets wanted copies, the others add offers. A newer reading decides price, copies and "sold"; a results page never proves that fewer copies are left. A card is gone only on a complete, unfiltered stock page read with an empty cart. Otherwise name it (`unshownCopies`), do not add rules about what a missing card proves.
- **Comparing with a Wizard result:** `bestSingleResult` prices each result at today's prices with the fee and shipping method of `estimateSellerCost` (`chargeToday`), as the plan does, or the identical order shows a difference.
- **Wizard left a card out:** a listed card the result lacks completely is a demand without offers (`adaptSelectedWants({ missingAsDemand })`, `missingFromResult`), so the plan names it and cannot be confirmed until a seller's page shows a copy or the user presses "Leave it out". A real cart never has to hold the whole list.
- **Missing list cards** (`missing-cards.mjs`, `addMissing` in the adapter): off for every new cart, on by the user's press, saved as `wantsApplied.addMissing` (the rows that press lifted, by row). They are demands without cart offers (`missingFromResult`). `newCard` ones do not count in the saving: `addedCost` (`separateNewCards` in `candidates-flow.mjs`) is their part of the total, so cart − saving + added cost = plan. A wanted printing that replaces the cart's other printing is no `newCard`.
- **Seller check:** user-started, sequential GETs from an open Cardmarket tab, 2 to 4 s apart, 100 pages shared, stops on login, challenge or 429 (`extension/cartforge-stock-sync.js`, `panel-step-stock.mjs`). First an equal share per seller, then the pages left over finish the sellers that were cut short (`resume` of `walkWantsPages`).
- **Refused pages** (`extension/cartforge-access.js`, all three readers): the first 401, 403, 503 or `cf-mitigated: challenge` ends the run and is stored in `kaikataRefusedV1` with its kind (check, blocked, unknown). No request goes out before a Cardmarket page opened normally in a tab after it; refused again after that, not for an hour. Never work around a check, also not by opening pages one after the other instead of fetching them. On 26 Dec 2026 both checks got 403 on their first page live, with the same request that worked on 23 Dec; the kind was not recorded then.
- **More sellers** (`moreSellers` in `panel-step-stock.mjs`): the same check with the sellers of the list's "Sellers with the Most Cards" table (`suggestSellers`), the order's open sellers first. The table is on the page only after its button was pressed and has no prices: never promise a saving. Reading it again (`readTopSellers`) must not apply the list again, or the user's quantities are lost.
- **Cheaper copies** (`panel-step-cards.mjs`, only while the plan is not confirmed and the stock is used): `dear-cards.mjs` picks the cards. Cost in the plan = price + what the parcel would cost less without the card; compared with the usual price plus the cheapest delivery, from 2 € on; parcels of 2 to 5 cards are looked at as a whole. `card-page-address.mjs` builds the address (countries, language, minimum condition), `extension/cartforge-card-sync.js` reads (same pauses, stops and lock as the seller check; at most 80 card pages, the rest of the 100 for up to 10 new sellers through `stock.checkFound`), `cartforge-card-parser.js` parses. Only the page's own `filterSettings` proves that a filter was used; every offer is checked again either way. Readings (`kaikataCardPagesV1`, 24 h) join the captures in `card-offers.mjs`. A card page proves that an offer exists, never that one is gone. The plan is also made without the card pages, so it cannot get dearer. "Nothing cheaper" needs proof: all offers shown, or the last one too dear with the cheapest delivery. The seller's comment goes into `note`, never into `comment` ("not signed" would read as signed).

## Watchlist, prices, pictures
- **Watchlist** (`panel-watchlist.mjs`): the card of a watch is fixed on edit; settings without a field are kept. "Any printing" can leave printings out (`printing.excluded`, product IDs, saved only when not empty; later printings count): every price a watch decides with must go through `guidePrices` or check it. The Price Guide shows all printings. **Shock emails** (`shock-email-list.mjs`, `panel-shock-emails.mjs`): a prefilled GitHub issue in the user's private archive; KAIKATA makes no request and holds no token.
- **Price hit** (rules decided by Kevin, 25 Dec 2026): the lowest offer known now is at or below the price of the watch, never the trend. Only `priceHit` in `price-hit.mjs` decides it, for the row and Home; the alerts use its `guideOffer`. The guide counts for 36 hours (`GUIDE_MAX_AGE_MS`, because the daily file arrives during the morning), an offer read on a seller's page for 24. A collector edition never counts as a cheaper copy, but a watch on it shows its own price everywhere (`printingIds`, `hasFoil`, `opened` of `priceViewModel`). After an edit only a changed price or condition may alert again about prices that were already there; unmuting alerts once if it is still a hit.
- **Price hits delivered** ("Check in Germany", decided by Kevin, 25 Dec 2026): `watch-check.mjs` (pure: next page, what the pages prove), `panel-watch-check.mjs` (words, DOM, the press). Worth it = a copy at or below the price of the watch that costs no more delivered than a copy from the user's country at that price. Up to 3 pages per card: all countries, then the own country, then those that could still be cheaper; 100 per press, through `cartforge-card-sync.js` with its pauses and stops. Only a proven "not worth it" (`dear`) ends a hit (`checkedHit`, for the row and Home); "open" leaves it. Readings are in `kaikataWatchPagesV1` (24 h, `target.store: "watch"`), apart from the plan's `kaikataCardPagesV1`. Runs are named `watch-…`, so the plan's card check does not follow them. The country (`kaikataHomeCountryV1`) only decides what is compared: delivery is always to Germany. Outside the EU import tax is unknown: such offers are shown, never counted. The notification still comes from the daily guide alone.
- **Price history:** public price files (`price-files.mjs`) → `price-history-worker.mjs` → IndexedDB `kaikata-prices`; screens use only `price-history.mjs`. Loads by itself: first when the Watchlist is open and card names are stored, then at most hourly while today's file is missing; switch `kaikataPriceFilesV1`. One price everywhere: a newer public day is written into the stored guide (`extension/worker.mjs`). Never read the 6 MB guide again where it is in memory. Months nobody can see (older than 120 days) are deleted when a new day is stored.
- **Today's price guide:** one record in the same database, only through `createGuideStore({ storage })` (`guide-store.mjs`). Never read or write the old key `kaikataPriceGuideV1` in chrome.storage.local (`move()` empties it). After each write the note `kaikataPriceGuideDayV1` changes, and the panel and the alerts read the guide again.
- **Sudden price jumps:** the detector runs outside this repo; KAIKATA only reads the public `jumps.json` (`price-jumps.mjs`, stored with the price history). The file has the card, days and reasons as fixed words; amounts come from the line on screen. A reason is "likely" or "possible", never certain; without one, say that about 1 in 4 was coincidence. A failed load of the jumps never shows as a price problem.
- **Price Guide** (`panel-price-*.mjs`, `insights.mjs`, `blips.mjs`, `market-stats.mjs`): facts only, no advice. "Any printing" uses `guidePrices` (`price-hit.mjs`) everywhere. The buying facts under a price are `panel-price-facts.mjs`: a new version (the stored Scryfall answer it shares with Plan, asked only on a press), the cost of one copy alone from a German seller at the usual price (marked as an estimate, the usual price is for all countries), lowest and highest of 90 days, foil beside non-foil. A printing without a price is listed with the reason; one that only exists in the other finish is not listed.
- **Card pictures** (`panel-card-picture.mjs`): from Scryfall, only on hover, click or focus; never preloaded or stored; always the whole card.
- `edition-names.mjs` is generated by `scripts/edition-names.mjs`; regenerate after a new set.

## Known limits (by design or open)
- Destination is fixed to Germany. Country inference is probabilistic.
- The 8-copy limit was never seen on a saved page. The shipping signs were seen on a card's page only, not on a seller's page; without a sign nothing changes.
- Tried on live Cardmarket: the three-step flow with 3.2.1 (one Wizard order, 25 Dec 2026). Everything new in 3.3.0 and later was not.
- Card pages: 50 offers, the first page only, one minimum condition per card. The filtered address was seen to work on one page of all versions of a card (25 Dec 2026), not on the page of a single version. Without a wants list only the Wizard's exact version is looked for. "Check in Germany" was not tried live; it asks without a country filter first and with `isFoil=Y` for foils, both never seen on a saved page.
- Apply: the last copy of an offer leaves the seller's page. It counts as added only if the header's cart count rose by exactly those copies; otherwise the cart page decides. How the page looks after that press was never seen on a saved page. Automatic adding and removing were not tried live.
- Cardmarket gives copies a new article ID when part of a listing goes into a cart; read the seller again.
- With anything in the user's cart, KAIKATA cannot tell that a card was sold; it only warns. Only the last capture per seller is stored.
- A cart card that the applied list names only in another printing leaves the plan without a question until the user adds the list's missing cards. Its price is no saving.
- Without an applied wants list, another Wizard result only adds the exact printings of the base. Two real results of one list were never compared. A results page first read after the stock counts as newer. Whether Cardmarket's saved filters show in the filter form was never seen. The Plan step calls all these offers "seller stock". `plan-choices.mjs` results carry no `unshownCopies`.
- Parcel options: an offer with fewer copies than wanted gets no figure; `cheaperThanPlan > 0` means the screen shows `plans[0]`; 60 to 100 cards take 5 to 17 s, so it runs in slices.
- Contradicting Wizard readings can cost the proof of the exact calculation. Swap figures of orders around 65 cards mostly stay "up to" (about 5 s each).
- `offer-demand-adapter.mjs` compares the list's condition codes with full names, so it flags "condition cannot be compared" on most rows.
- Sellers' offers are matched to a watch by product ID, so an any-printing watch gets price hits from the daily guide only. The product list has no set names. Price files begin 22 Sep 2026, lowest offers 21 Dec; 14 Oct is missing.
- Wants-list cards outside the cart are optimized only after "Add them"; copies missing from cards that are in the cart are part of the plan anyway, and their price lowers the saving.
- Austria's 75 g tracked letter is only used up to 17 cards. Some below-25 € trustee fees are unexplained.
- Not used by any screen: `watchlist-opportunities.mjs`, the old loader in `price-guide.mjs`.

## Rules from the audit of 25 Dec 2026
Findings, fixes and what is still open: `docs/implementation-roadmap.md`, "State on 25 Dec 2026". Rules that changed with it:
- Wants rows (`offer-demand-adapter.mjs`): an offer read with an `extras` list, even an empty one, is known to be neither signed nor altered (`extras: null` = not read). A row that cannot be used (no quantity, unknown printing rule or ID) is named for review and its card stays in the plan as the cart has it (`notOnList`).
- Plan choices (`panel-plan-choices.mjs`): a saved shipment count that no plan reaches after a new reading is given up with a message; a message's Undo does nothing once the offers were read again (`run` in the snapshot).
- Apply: cart rows of a confirmed plan carry `sellerDisplayName`; the next press is never a card to remove.

## Files
```
index.html, styles.css       the panel page
shipping_data.json           rates to Germany (`_meta` = capture date; `_` keys are ignored)
src/app.mjs                  entry: boot, render, __testing
src/host.mjs                 all extension transports
src/panel-*.mjs              side panel (see above); panel-shell, panel-theme, panel-tooltip, panel-home
src/input-flow, plan-unresolved, optimize-run   cart intake, one run, the shipping form
src/optimiz*, cart-optimizer, seller-cost, shipping*, demand-fill, candidate*, plan-*   calculation and plan
src/exact-*, vendor/highs/   exact calculation of the cheapest plan
src/parser.mjs, importer.mjs cart text and extension payload
src/page-captures, panel-captures   wants lists and Wizard results (stored, then applied)
extension/                   manifest, content scripts (cart marks, seller pages, wants/Wizard readers),
                             worker.mjs (watch alerts, price day), alerts page
scripts/                     packaging, fixtures, browser checks
tests/                       Node tests, fixtures (anonymized real pages in fixtures/pages-2026-12*/)
docs/                        history.md, ux/three-step-panel/, overhaul-backlog.md, implementation-roadmap.md
```

## Commands
```bash
bash tests/run-all.sh                    # all Node tests, as CI does; add --browser for the browser test
node tests/<file>.mjs                    # one file
node scripts/package-extension.mjs       # dist/kaikata-extension/ and the versioned ZIP (--no-zip: folder only)

# Browser checks (need Playwright; CI job "browser"; run packaging first). E2E_SHOT=<dir> saves screenshots.
node scripts/panel-e2e.cjs               # E2E_BROKEN=1 tries the "Cardmarket page changed" path
node scripts/panel-captures-e2e.cjs
node scripts/card-pages-e2e.cjs          # Look for cheaper copies
node scripts/watch-check-e2e.cjs         # Check in Germany
node scripts/watchlist-entry-e2e.cjs
node scripts/price-history-e2e.cjs
```

## Git routine
1. Branch from the latest `origin/main`.
2. When all tests pass, commit. Never commit `.claude/`, `_private/` or `dist/`.
3. Push the branch and open a draft PR against `main`.
4. Never push to `main`, never merge, never force-push, never delete branches. A session's own branch rules come first.
