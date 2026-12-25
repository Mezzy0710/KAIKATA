# KAIKATA – Cardmarket Cart Optimizer: Development Guide

## Project Overview
A client-side browser extension that optimizes Cardmarket shopping carts for the lowest total cost by analyzing seller offers, shipping methods, and trustee fees.

**Tech Stack**: Vanilla JavaScript (ES modules), HTML, CSS
**Deployment**: browser extension only (`scripts/package-extension.mjs`). The GitHub Pages website was retired on 24 Dec 2026: no deploy, no URL-hash import, no postMessage bridge. Older entries below that mention the website describe the past. `createWebHost` in `src/host.mjs` is now an inert host for the same page opened without the extension (Node tests, local browser checks)
**Latest Release**: extension 3.2.1 on `main` (25 Dec 2026, live-tested with a real order). 3.2.2 holds the fixes from that test and the storage clean-up (PR 142). Pull requests 135 to 138, 140 and 141 follow it and take later numbers

---

## Current Status Assessment (updated Dec 25, 2026)

**Fixes from the first live order (3.2.2, 25 Dec 2026):**
- *Trustee fee of a Wizard result.* The Wizard's "Shipping Cost" is the cart's shipping plus its trustee fee, for every seller of the December pages and of the live order. `estimateSellerCost` (`seller-cost.mjs`) therefore takes an unchanged Wizard parcel as it is (`trusteeSource: "in_shipping"`, fee 0). Where a parcel changes or gets new prices, `splitWizardCharge` takes the old fee out and the rule adds the new one. Never add a fee on top of a Wizard shipping price. This replaces what older entries below say about an unknown or estimated trustee fee of Wizard sellers (`withEstimatedTrustee` only matters when the Wizard showed no shipping price).
- *Rate.* 1 % for tracked letters and for tracked parcels whose table row ends at 150 € or less (`FULL_TRUSTEE_RATE_MAX_VALUE` in `shipping.mjs`), otherwise 0.5 %. Derived from receipts, not from a published Cardmarket rule: Italy 0.72 € on 71.85 €, Spain 0.41 € on 41 €. No receipt was seen for limits between 150 and 500 €; those stay at 0.5 %.
- *Another printing in the cart.* Plan rows carry `anyPrinting: true` (additive, `anyPrintingListings` in `confirmed-plan.mjs`) when every wants row they serve takes any printing and the user chose no version. `matchRowsToPlan` then counts another printing with the same known condition, language, extras and today's price for what is still short. Any other printing stays unmatched and names the plan row (`otherPrintingOf`, `printing` in `cartforgeCheckProgressV1`); Apply lists it as "Another printing than planned". Without an applied wants list nothing counts. The live marks on a seller's page still know only the planned article.
- *Unreadable wants list.* `readErrors` of `panel-captures.mjs` are `{ url, text }`; only the tab in front gets the error, another tab a quiet note. Sleeping tabs (`discarded`) are not asked.
Tests: `trustee-fee.mjs`, `plan-progress.mjs`, `wizard-stock-match.mjs`, `panel-step-views.mjs`.

**Watchlist alerts (audit findings M10 to M13, rules decided by Kevin on 25 Dec 2026):**
- "Price hit" means one thing: the lowest offer known now is at or below the price of the watch. Only `priceHit` in `src/price-hit.mjs` decides it, for the Watchlist row and the number on Home; the alerts use its `guideOffer`. The guide counts for 36 hours, an offer read on a seller's page for 24. Any-printing watches have price hits too (cheapest playable printing). The row says "Offer seen" for an offer that was read and "any condition" for the guide.
- A collector edition, gold-bordered or oversized version never counts as a cheaper copy, but a watch on it shows its own price everywhere: pass its product ID to `printingIds`, `hasFoil`, `printingNames` (`asked`) and `opened` to `priceViewModel`.
- After an edit all prices are compared again, but only a changed price or condition may alert a second time about prices that were already there (`changes`, `wasTold` in `watchlist-alerts.mjs`). New prices alert as always.
- Unmuting compares at once and raises one alert if the price is still a hit, also when it had alerted before it was muted.

**Audit of 25 Dec 2026 (roadmap step 11, PR 139):** everything merged since 3.0.0 began was reviewed by five reviewers that had not seen the code being written; `docs/implementation-roadmap.md` ("State on 25 Dec 2026") has the fixes, the open findings and the list for a real-browser check. Rules that changed with it:
- Price alerts: a guide price counts for 36 hours (`GUIDE_MAX_AGE_MS` in `price-hit.mjs`; offers keep 24), because Cardmarket's daily file arrives during the morning. A guide alert is raised for the lowest offer only, never for the trend.
- Trustee fee: `calculateTrusteeFee` (`shipping.mjs`) multiplies in cents; 112.00 € at 0.5 % is 0.56 €.
- Wants rows (`offer-demand-adapter.mjs`): an offer read with an `extras` list, even an empty one, is known to be neither signed nor altered (`extras: null` = not read). A row that cannot be used (no quantity, unknown printing rule or ID) is named for review and its card stays in the plan as the cart has it (`notOnList`).
- Plan choices (`panel-plan-choices.mjs`): a saved shipment count that no plan reaches after a new reading is given up with a message; a message's Undo does nothing once the offers were read again (`run` in the snapshot).
- Apply: cart rows of a confirmed plan carry `sellerDisplayName`; the next press is never a card to remove.
- Fixtures `tests/fixtures/pages-2026-12-23/` (Wizard result and five seller pages, anonymized) with `tests/capture-2026-12-23.mjs`.
Known and open: the cheapest plan is still missed on some orders with several copies per card (worst found 16.75 €); the full list is in the roadmap. The three-step flow was tried on live Cardmarket with 3.2.1 (25 Dec 2026).

**3.0.0 three-step panel (being built, `docs/ux/three-step-panel/`: `README.md` has the order, `spec.md` the rules, one prompt per step):** steps 01 (frame), 02 (Cart), 03 (Plan with the seller check), 04 (choices) and 05 (Apply, pressed by hand) are done. Cart: `panel-step-cart.mjs` joins cart and wants list (`panel-step-lists.mjs` is its list part), `lists` is no longer a step, and `cartTotalNow` (`seller-cost.mjs`) is the one "now" (Wizard: estimated trustee fee). A want without a minimum condition can be given one (MT to PO); it is kept in `wantsApplied.overrides` as `choice:minCondition:EX` (`offer-demand-adapter.mjs`) and never replaces a condition read from the list. The user sees three steps (Cart, Plan, Apply). The steps are `cart`, `plan`, `apply` (`panel-steps.mjs`); old saves with `walk` or `verify` open Apply.
Plan (step 03): `planStepModel` shows the cart as it is until the check is done or skipped (`checkPhase(flow)`: before / done / skipped), then the plan. `panel-plan-sellers.mjs` builds the seller rows (`{ buy, gone, rest }`; row totals add up to the key number, shipping is that of the planned cards). A saving that depends on `result.unshownCopies` is never green.
Apply (step 05): pure `applyStepModel` (`panel-step-apply.mjs`) decides groups, order, states and the next press; `offer-search.mjs` does "Show" (filtered page, then the name alone, then sold) through `host.openPage` (one tab, cart / Wizard / seller pages only, never checkout) and `KAIKATA_FIND_OFFER` in `wants-page.js`. KAIKATA still presses nothing on Cardmarket.
What is in the cart = `planProgress(plan, cartRecord(plan, added, check))`: additions proven after the cart page was opened (`loadedAt`) count beside it, otherwise the cart page decides.
Planning again with cards in the cart: `plan-hold.mjs`. `planBase` (saved with each used plan) → `buildHold` → `setPlanHold` in `candidates-flow.mjs` → `carryProgress` written together with the new plan. The choices of step 04 go on with a hold: they calculate with the demands of `splitHeld` (copies in the cart are demands of their own, `heldFrom`), `finishPlan` turns the allocations back, a choice whose copies are all in the cart is dropped in silence, and `lastInputs()` holds every loaded offer, because a chosen one may be none the optimizer compared.
Choices (step 04): `panel-plan-choices.mjs` holds how many shipments and which offers the user chose (state only: `sync` before each drawing, `view` for the model, `planChoices` in the panel state). `plan-choice-engine.mjs` calculates in small steps inside the worker `plan-choice-worker.mjs`, or in the page if no worker starts; it posts searches, figures and swaps. A swap is found by seller and article ID after every new run, else dropped with a message. A chosen plan is a full optimizer result, and `finishPlan` in `candidates-flow.mjs` completes it exactly like a normal run. A search without swaps starts from the plan of the run alone, so a reload finds what was found before; known plans only compete at its end.
Known limits (Apply): when the last copy of an offer goes into the cart, its row leaves the seller's page and proves nothing, so the user presses "Check my cart" or goes on; not tried on live Cardmarket.
Parts for the next steps: `src/panel-icons.mjs` (Lucide icons, condition pills, seller flags from `extension/app-assets/flags/`), and in `panel-view.mjs` `fold`, `keyNumber`, `rowMark`, `sellerRow`, `showToast(text, undo)`. Never use text symbols as icons. The Watchlist and New watch screens of step 07 are built (`panel-watchlist.mjs`); the rest of 07 (old sections, unused code, this file) is still open. The Home footer says "Never changes your cart"; change that with step 06, when KAIKATA first does.
The panel is for the extension page only, always opens on Home, and Home reads "done" only from the Check screen (`planDone`), never from a confirmation. "Start over" appears once there is a cart or a stored plan and asks before it clears a confirmed plan.

**Price history (3.1.0, 25 Dec 2026):** public price files (`PRICE_FILES_URL`, format in `src/price-files.mjs`) → `price-history-worker.mjs` runs `runPriceUpdate` (`price-history-store.mjs`) → IndexedDB `kaikata-prices`. Screens use only `src/price-history.mjs`: `historyFor(ids)` (last 120 days, euros, null = no price), `status()`, `update({ force })`, `open({ view, guide })`, `onChange`. It is the one thing that loads without a press: the first time when the Watchlist is open and card names are stored, then at most once an hour while today's file is not there; switch in `kaikataPriceFilesV1`. A whole month or day batch is one transaction; in the same one `storeDays` deletes the months that end before the first of the 120 shown days and moves `about.firstDay` on, so the history stays below about 17 MB.
**Today's price guide (since the storage clean-up, version number open):** one record in the same database (`price-database.mjs`), only through `createGuideStore({ storage })` (`guide-store.mjs`): `load()`, `update(change)`, `move()`. Never read or write the old key `kaikataPriceGuideV1` in chrome.storage.local: `load`, `update` and every start of the extension's worker move what an older version left there and delete it only once it is stored (until then it stays in use). After each write the small note `kaikataPriceGuideDayV1` changes; the panel and the alerts read the guide again on it. `unlimitedStorage` in the manifest shows no warning and keeps Chrome from clearing IndexedDB when the disk is full. Seller stock (`cartforgeCandidatesV1`) counts for 24 hours; `storeResult` in `cartforge-stock-capture.js` deletes captures older than a week when it stores a new one, never at another time.
One price everywhere: if the newest public day is newer than the stored guide, `extension/worker.mjs` writes its prices into the stored guide (`withPublicDay`), and the alerts check as after a refresh. Never read the guide again where it is in memory: it has 6 MB.
Known limits: the files begin on 22 Sep 2026, lowest offers on 21 Dec, 14 Oct is missing. Tests: `price-files.mjs`, `price-history.mjs`, `guide-store.mjs`, `scripts/price-history-e2e.cjs` (invented files).

**Price Guide screens (3.2.0):** Home's third tile. `panel-price-model.mjs` (pure) builds the price view, the Price Guide lists and the watch row's line; `panel-price-view.mjs` draws the view and the chart; `panel-price-guide.mjs` is the view `#guideView` with its Back (to the list, or to the Watchlist it was opened from) and the two switches. Today's numbers come from the stored price guide, older days from `price-history.mjs`; `withToday` makes the guide's day the end of the line. `insights.mjs`, `blips.mjs`, `market-stats.mjs` are the statistics: facts only, no advice.
For "any printing" the view, the Price Guide and the Watchlist row all use `guidePrices` (price-hit.mjs): the printing with the lowest offer, its usual price and its line; an offer above twice its trend only counts when there is no other. A printing without 30 days of history shows the cheapest of the others as its line and says so.
Tests: `price-statistics.mjs`, `panel-price-model.mjs`, `panel-price-guide.mjs`, `scripts/watchlist-entry-e2e.cjs`.

**2.9.0 panel redesign, part C1 (Cart, Lists, Watchlist):** each view is a pure model plus a DOM builder (`src/panel-step-cart.mjs`, `panel-step-lists.mjs`, `panel-watchlist.mjs`, shared helpers in `panel-view.mjs`: `textContent` only, redraw only when the model changed). `panel-step-views.mjs` feeds them and sends every action to an existing control; the old sections (`.forge-intro-panel`, `#desiredCardsSection`, `#panelCaptures` on these two steps, `.watchlist-panel`) stay in the DOM as hidden action targets. A read cart stays open until "Use this cart". `initPanelCaptures` reports its state and actions through `onChange(api)`; `wantsApplied` (`{ listId, overrides }`, or null without a list) in the panel state is additive. The price guide cache has an additive `names` map (idMetacard → card name) for the card search, so a guide saved before 2.9.0 must be refreshed once. Panel money is `€324.13` (`panelMoney`). `tests/panel-step-views.mjs` checks 4.5:1 text contrast from the tokens in both modes.
Known limits: sellers' offers are matched to a watch by product ID, so an any-printing watch gets price hits from the daily guide only; the product list has no set names, so printings read "Set no. N" unless a read page names the set; `offer-demand-adapter.mjs` compares the wants list's condition codes ("EX") with full names, so it flags "condition cannot be compared" on most rows. Plan, Add and Check are still to come (part C2b).

**Card pictures (3.1.0, `src/panel-card-picture.mjs`):** `cameraButton({ productId, name, set, key })` in a row, one controller for the whole panel (`initCardPictures`, delegated listeners). A plain `<img>` from `api.scryfall.com/cards/cardmarket/<idProduct>`, `no-referrer`, only on hover (120 ms), click or keyboard focus; never preloaded or stored; always the whole card (Scryfall's rule). The row is the closest `.o-row`, `.item` or `summary`. Switch in the Watchlist (`kaikataCardPicturesV1`, on by default; off hides the buttons through `body.pics-off`). Tests: `panel-card-picture.mjs`, `scripts/watchlist-entry-e2e.cjs`.

**Seller check (Stock step of 2.9.0, part of Plan since 3.0.0):** the end of a check (finished, stopped, lost tab) loads its stock and dispatches `finish-sync` by itself; `skip-sync` keeps saved stock out of the plan (`isCartOnly(flow)` → `setPlanCartOnly`). `syncDone` / `syncSkipped` are facts, no step; an old `openStep: "sync"` opens Plan. `src/panel-step-stock.mjs`: `reduceStockRun` (run events of the content script), `stockStepModel` (one count for every seller of the cart/Wizard result and every other seller whose stock the plan uses), `drawStockStatus`, `createStockStep` (start, stop, follow a run by its lock). `extension/` and the Step 8 limits are unchanged.
Known limits (Stock): Wants-list cards outside the cart are listed, not optimized.

**2.9.0 panel redesign, part C2b (Plan, Add, Check, Home; 23 Dec 2026):** `panel-step-plan.mjs` is a pure model plus DOM, connected in `panel-step-views.mjs`. **Cart against plan:** the cart's content script matches rows (`extension/cartforge-matching.js`, `buildCheckProgress`) and writes `cartforgeCheckProgressV1`; pure `src/plan-progress.mjs` compares quantities only. "Read cart again" in Apply never re-imports the cart, so the plan survives; only "Use this cart for a new plan" does, after the clear-plan question. "Done" is stored per plan (`planDoneFor` in the flow and `kaikataPanelStateV1`). **Plan step:** the plan is prepared automatically (`preparePlan` in `panel-flow.mjs`; one failed run is not repeated for the same inputs); `mergeCandidateOffers` returns `outcomes` with the reason per stock offer; in the panel a Wizard plan always uses the estimated trustee fee. The website's result sections stay in the page but hidden; only the country/shipping form is shown. **Lists:** `src/wizard-list-match.mjs` (pure) finds the stored list a Wizard result fits (one / several / none / old). `panel-captures.mjs` has no DOM any more: it reads, stores, scans and hands every failure to the step views. The panel always opens on Home (watch buttons still open the Watchlist).

**2.9.0 seller stock for a Wizard result (23 Dec 2026):** `buildOfferGroups` gives each group a plain `cardKey` and a `printingRule` (Wizard demand: exact `productIds` + `foil`; split cart version: `productIds` when all are known; otherwise null = any printing). `mergeCandidateOffers` tests an offer against **every** demand with its card key; one offer may join several demands (the optimizer shares its stock by `(sellerIndex, itemIndex)`), and it never changes `requiredQuantity`. An applied wants row replaces the printing rule with its own rules (`candidateOfferEligible`). `stats.otherPrinting` counts offers without an exact printing match. A cart-version offer without a product ID still goes to the last version, as before. `withEstimatedTrustee` (`seller-cost.mjs`) is used by `optimizeWithCandidates` for both runs when a Wizard seller's fee is unknown: `impact.estimate`, `result.estimated`; without a better plan the Wizard result is returned as without stock (fees unknown). Changed Wizard shipments (`observedShipmentChange`): same → observed price; only removed → observed price; added/swapped → max(observed, table); no table row → unknown. Removed and added/swapped shipments set `shippingEstimated`. `candidates-flow.mjs` remembers the applied list: a Wizard result uses only its captures (before a list is applied: the panel's selected list; none → no stock). `cartforge-stock-capture.js` saves the true reason of a partial capture; `cartforge-stock-sync.js` names the budget only for sellers it cut short.

**2.9.0 seller stock review fixes (23 Dec 2026):** `src/offer-check.mjs` decides whether an offer was read (`isReadableOffer`; the extension has its own copy in `cartforge-stock-capture.js`, a test compares them) and ranks conditions. In `mergeCandidateOffers` one article is one listing: a stock offer is the cart's own row by article ID, or, if one side has none, when all known details agree. A newer capture sets that row's price and quantity (`cartUnitPrice`, `cartQuantity` keep the cart's values, `currentUnitPrice` in the confirmed plan); `cartOfferGroups` is the cart at those prices, the baseline of every saving. `splitCartAdditions` turns the copies beyond the cart's into a `cand:` add row, so one cart row can carry a "selected" and an "add" row of the same article (`match.addRow` in `cartforge-matching.js`). The limit of three per (card, seller) counts versions; each keeps the cheapest listing and those needed to cover the wanted copies. `stockCaptures()` in `candidates-flow.mjs` is the only source of captures for a plan or the Stock step: with an applied list only that list's stock, checked at the moment of use. Without one, `wizardOfferEligible` limits a Wizard card to the languages, worst condition and signed/altered state the Wizard chose (`stats.otherCopy`). `adaptSelectedWants` keeps groups the list does not name (`notOnList`, "Swamp (V.1)" does not name "Swamp (V.2)"). `withEstimatedTrustee` marks every seller once one fee is unknown. Single-page captures add up by page (`pagesRead`, `offer.page`) and never count as complete.
Known limits: Cardmarket gives copies a new article ID when only part of a listing goes into a cart, so a capture made before that still counts them; read the seller again. Tests: `stock-listings.mjs`, `stock-rules.mjs`, `stock-estimate-labels.mjs`, `stock-property.mjs`, shared setup in `tests/helpers/december.mjs`.

**2.9.0 seller stock and the panel screens (24 Dec 2026):** `matchRowsToPlan` matches copies, not rows, and returns `parts` (`[{ planRow, quantity }]`) per cart row; the marks and `buildCheckProgress` both use it. Order: copies whose article ID the plan buys; then copies unknown by ID (exact price before an older or newer one); then copies whose own article the plan drops, only if the plan keeps some of that article or the row holds more copies than the plan knows. Cart and plan rows that agree in every known detail (version, condition, language, foil, signed, altered, price) are interchangeable; an article the plan drops completely stays REMOVE. Confirmed cart rows carry `foil`/`signed`/`altered` when read (additive). `topUpCartCopies` (`candidates.mjs`, called in `optimizeCart` before slots are merged) keeps cart copies and adds only the difference when a chosen listing equals them at today's price; only offers the demand allows (`eligibleByDemand`). `onlyExpectedAdditions` falls back to the same details when an ID changed. `result.comparisonTotal` is the cart at today's prices (`currentTotalToday` in `seller-cost.mjs`: `currentTotal` plus the price changes and what they do to those sellers' trustee fee and shipping) and the base of `result.savings`. Offer outcomes add `unreadable` and `otherCopy`. Tests: `stock-after-merge.mjs`, `stock-check-marks.mjs` (random plans; `CHECK_RUNS=1500` for a longer run).
Known limit: a cart card that the applied list names only in another printing leaves the plan without a question, and its price counts as a saving.

**Price against parcels, the calculation (24 Dec 2026, used by the Plan screen since 3.0.0 step 04):** pure `src/plan-choices.mjs`, fed by `currentPlanChoices()` in `candidates-flow.mjs` (null once the cart, wants, preferences or stock differ from the last run). `parcelPlans()` returns the cheapest plan found per lower number of parcels (`{ parcels, total, extra, estimated, result }`; `result` is a full `optimizeCart` result and can be confirmed); `parcelSearch().next()` runs the same search in slices of a few ms for the UI. `cards()` lists per card the offers used and every other loaded offer the rules allow, `switchCard()` the change of the whole total and of the parcel count when only that card moves. `swapCard()` is the figure beside a swap (the other cards may move too), `planFrom()` finds a plan again by its listings. `locks` keep a chosen offer and plan the rest again. A plan with missing copies or unknown shipping is never offered. `optimizeCart` takes `{ allows }` (offers left out, prices and comparison total still from all) and returns `allocations` (listing per demand); `mergeCandidateOffers` takes `everyOffer`. The search is a heuristic (`proven: false`): it ranks sets of sellers with a rough cost and lets the optimizer price the best ones. Copies may be split in every plan, as in the plan itself. Against brute force: 0 of 143 lower counts missed on the 140 carts below, 1 of 250 on 269 fresh ones (1.52 €).
Known limits: an offer with fewer copies than wanted gets no figure (`too-few-copies`). `cheaperThanPlan` is above 0 when the parcel search finds a better plan than the optimizer (2 of 120 random carts with 8–24 sellers, about 1 €): a screen must then show `plans[0]` as the plan, so the two never contradict each other. The table takes about 0.3 s for the September cart, but 5–17 s for 60–100 cards, so run it in slices.

**Second search pass (24 Dec 2026):** `src/optimizer-refine.mjs` runs after `improveSelection`. The first pass only takes steps that lower the total at once and stopped too early where 25 € per parcel changes shipping and fee. The second takes the best step even if the total rises for a moment (tabu search from three starts), then tries leaving out or bringing in whole sellers. The first pass's result is one of the starts, so a plan is never dearer than before. Against brute force on 140 random carts (7–12 sellers, 8–12 cards, up to 24 €) the cheapest plan was missed in 1 (0.44 €) instead of 37 (up to 3.89 €); on 269 fresh carts in 1 instead of 54. Both saved carts are unchanged. A trial budget (`MAX_TRIALS`) limits very large orders. Tests: `optimizer-refine.mjs`.

**More sellers per order (24 Dec 2026):**
*Several Wizard results.* `kaikataPageCapturesV1` keeps every result of the last 24 hours in `wizards` (additive, at most 10; `wizard` stays the latest), copied to `state.wizardResults`. `src/wizard-results.mjs` (pure): `baseResult` picks the one that is imported (same wants list or same cards; most copies, then cheapest). Only the base sets the wanted copies. The others become offers beside the seller stock (`withResultOffers`, called by `planCaptures()` in `candidates-flow.mjs`), so copies never double. Such an offer has `atLeast: true` (a Wizard page shows the copies it chose, not all there are). `wizardShipments` on a seller holds the shipping Cardmarket showed for exactly those articles; `observedElsewhere` in `seller-cost.mjs` uses it instead of an estimate. A plan "with the cart only" uses the other results too; a real cart uses none (article IDs can change there, so a copy could count twice). With stock on top, the plan without that stock is tried as well, so loading a seller never makes the plan dearer.
*Readings of different age (after the review of PR 115).* `replay` in `wizard-results.mjs` goes through Wizard results and stock pages from old to new; the newer one decides price, copies, "sold" and the shipping of an identical parcel. A result never proves that fewer copies are left. A stock page does only if its header showed an empty cart (`cartEmpty`), because copies in the user's own cart are missing from the seller's page. An article is gone only if that page was also complete, without a filter (`filtered: false`, from the address and the page's filter form) and of a stored wants list that could show it (`stockCovers`). `parseWantsPage` reads both facts (null = could not be read, proves nothing); `complete` needs the number of hits. The same results page with the same content keeps the time of its first reading for 24 hours (`firstReading`). Everything else stays in the plan, but `unshownCopies` (`result.unshownCopies`, Wizard plans only) lists the planned copies that a newer page of their seller, or a newer Wizard result, does not show, and the Plan step names them in a visible warning. Do not add more rules about what a missing card proves: name it instead. A proven sale ends articles of the imported result too (`soldOut` on a capture → quantity 0), never those of a real cart. `baseResult` ranks at today's prices and copies and hands over the newest shipping; `bestSingleResult` is what a Wizard saving compares with (none left → no saving). A parcel no result showed exactly is an estimate: not below what the seller charged for a parcel that needs no dearer method (`lowestCharge`).
*Results of other wants lists* add offers too: the applied row, or without a list the imported result's printing, language and condition, is checked on each offer. Quantities come only from the applied list or the base. Reading another result keeps the quantities the user changed (`userQuantities` in `panel-captures.mjs`) and the versions they excluded or preferred.
*More offers, never dearer.* `prefilter` and the second pass keep the listings of parcels with known shipping, `refineSelection({ parcels })` tries those parcels as a whole, and `optimizeWithResults` also plans from each result alone and without single readings (fewer in large orders, about 3 s). Random orders against plans from every part of the readings: 4 of 320 large ones (10 to 17 cards, up to 6 readings) still miss a cheaper plan, up to 3 €.
*Split copies.* `optimizeCart` plans with whole demands as before, then `splitWhereCheaper` (`optimizer-search.mjs`) searches again with one slot per copy (`buildDemandGroups({ splitCopies: true })`) and keeps the split only if it is cheaper; pointless splits are joined again. Skipped for `quick` runs.
*Seller table.* `cartforge-wantslist-parser.js` returns `topSellers` (`{ loaded, sellers: [{ sellerName, country, sellerType, copies, percent }], unreadRows }`) from "Sellers with the Most Cards"; it is only there after the user loaded it on the page, and `mergeCapture` keeps the last one for 24 hours (`readAt`). `suggestSellers` (`seller-stock-sync.mjs`) and `suggestedSellers()` of the panel captures API give the sellers to check next. No screen shows them yet; `buildSellerStockPlan` takes them as `sellers`.
Tests: `wizard-results.mjs`, `wizard-results-market.mjs` (`MARKET_RUNS=200`), `wizard-results-evidence.mjs`, `stock-proof.mjs`, `wizard-results-random.mjs` (`ORDER_RUNS=1000 ORDER_SEED=2`), `top-sellers.mjs`, `demand-model.mjs`.
Known limits: two real results of the same list were never compared (only one was saved so far), so the savings come from invented markets. Without an applied wants list, another result only adds the exact printings of the base. With anything in the user's cart, KAIKATA cannot tell that a card was sold; it only warns. Only the last capture per seller is stored, so reading a page again with something in the cart turns a proven sale back into a warning. `plan-choices.mjs` results carry no `unshownCopies` yet. A results page first read after the stock counts as newer, even if the Wizard ran before. Whether Cardmarket's saved personal filters show in the filter form was never seen on a saved page. The Plan step still calls all these offers "seller stock".

**Price shock emails (24 Dec 2026):** the panel's Watchlist has a section that hands the watched cards to the user's own private price archive, which checks them daily and emails through GitHub. Pure `src/shock-email-list.mjs` builds the list (active watches plus ticked, already read wants lists; no target price needed) and the address of a prefilled GitHub issue; `src/panel-shock-emails.mjs` is the section, drawn by `panel-watchlist.mjs`. KAIKATA makes no request and holds no token: the user presses Create. Settings: `kaikataShockEmailsV1` = `{ schemaVersion, repo, listIds, sent: { text, at } }`; `sent` is the list last opened on GitHub, not proof that it arrived. List format v1 (`product <idProduct> <finish> <name>`, `card <idMetacard> …`, `name <finish> <name>` when daily prices are not loaded; finish `nonfoil|foil|any`) is read by `src/watchlist.mjs` in the archive: change both together. The repository's name is typed by the user and never belongs in this public repo. Tests: `shock-emails.mjs`, `scripts/watchlist-entry-e2e.cjs`.

**Editing a watch (24 Dec 2026):** `panel-watchlist.mjs` uses the same form for a new and a saved watch (`formFromWatch`, `watchEdits`). The card is fixed; settings without a field (copies, delivered total, seller country, rating, paused) are kept. In `watchlist-alerts.mjs` each crossing stores the watch's `settings` (additive); which edits may alert again: see "Watchlist alerts" above.

**"Before you buy" check, calculation only (24 Dec 2026, no screen uses it yet):** pure `src/card-check.mjs`. `checkPlanCards({ rows: currentPlanChoices().cards(), groups: state.activeDemandGroups || buildOfferGroups(sellers), guide, upcoming, narrowed })` returns two facts per plan card, never advice. `cheaper`: other versions the list allows that usually cost less (trend, or the lowest offer if dearer), from the stored price guide; shown from 1 € and 10 % for all copies, before shipping; `not-checked` always has a reason and is not "nothing cheaper"; `outside-list` (from 5 €) names other versions of a card whose list row asks for exactly one version (Kevin's choice, 24 Dec), a quiet price comparison and never a replacement. `upcoming`: `coming` (a new version is announced) or `not-released` (the planned copy's set is not out). The guide has one price per version for all conditions and languages. `src/upcoming-printings.mjs` asks Scryfall one general question (which paper cards are not out yet), only from a click, so no card of the order is sent; stored under `kaikataUpcomingPrintingsV1` without prices. No new permission or service. `src/edition-names.mjs` is generated by `scripts/edition-names.mjs`: set names per Cardmarket edition, and the gold-bordered, collector and oversized versions that must never count as a cheaper copy. Regenerate it after a new set. Tests: `card-check.mjs`, `upcoming-printings.mjs`.

### What's Working Well
✅ **Core functionality**: Parser, optimizer, and shipping logic are solid and well-tested
✅ **Mobile support**: Mobile cart parsing with seller names and country aliases working
✅ **Security**: Proper input escaping (escapeHtml/escapeAttribute) prevents XSS
✅ **Test coverage**: all test files pass via `tests/run-all.sh`, which runs in CI on every PR (`.github/workflows/tests.yml`, Node 22). The Scryfall test runs the real module with a mocked `fetch`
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
✅ **Optimizer search** (`src/optimizer-search.mjs`): local search with single-card moves, seller removal and seller addition (addition is followed by a removal pass). A second pass (`src/optimizer-refine.mjs`) follows, see above. Together they match the brute-force optimum on all of a seeded 300-cart fuzz set with small, cheap carts; see above for dearer cards; 500-iteration safety limit
✅ **Optimizer performance**: per-seller costs are memoized per `optimizeCart` run (`src/optimizer-score-cache.mjs`). Shipping/trustee estimation was >95% of search time. Seeded random carts 15/60/4, 25/100/5, 35/150/6 run in ~0.2 / 0.8 / 2.5 s in Node (most of it the second pass). The UI yields a frame before optimizing so "Optimizing" and the disabled button paint
✅ **Shipping data** (refreshed 2026-09-24): 32 origin countries → Germany, with `_meta.updatedAt` shown in advanced details. Keys starting with `_` are ignored by `walkShippingData`. Weight model = Cardmarket's published limits (≤4 cards 20 g, ≤17 50 g, ≤40 100 g, above: `11 + 2.22 × cards` estimate). Known gap: Austria's 75 g tracked letter is only used up to 17 cards
✅ **Shipping calibration** (`src/shipping-calibration.mjs`, pure): the importer parses each seller's shipping dropdown into `seller.observedShipping` (selected method + Letter/Tracked Letter/Tracked Parcel category prices). Per `optimizeCart` run the table is calibrated: a selected method matching a table row updates that row's price for the whole country (disagreement → higher price); an unmatched selected method or a category cheaper than the table becomes a seller-only row. **Per-seller method list (S4.0)**: once a seller's dropdown was read, only its own methods (selected + category entries, at the dropdown's prices) are used; table rows of that country are `fallbackOnly` and count only when none of the seller's rows is eligible (heavier/more valuable subsets, e.g. wants-page candidates). Exceptions: table rows of an offered class with a weight limit below the cart's weight stay eligible (lighter bracket), and a dropdown read at ≥25 € that lists no untracked method leaves the table's untracked rows eligible (Cardmarket hides them from 25 €). Sellers without a dropdown or with only a threshold offer keep the plain table. Rule and reasons are in the module header; `calibration.restricted` lists restricted sellers. `calculateShippingCost` picks the cheapest eligible row by weight and value. The optimizer never gives a seller more cards than its cart holds (except via candidates). Threshold offers ("free over 100€", €0 prices) are ignored, since they would make smaller subsets free. Corrections are listed in advanced details
✅ **Duplicate extension rows**: the extension keeps the clean row of nested row elements; `dedupeItems` drops flattened copies (`^\d+x\S`, no newline) when a clean row for the same card + collector number exists, and only collapses exact repeats (never two different listings)
✅ **Unresolved sellers**: scores rank lexicographically by `unresolvedCount`, then `resolvedTotal`, then seller count, so an Unknown-country seller (total = Infinity) no longer stalls the search. `score.total` and the UI are unchanged
✅ **Default desired quantity = 1** per card; the collapsed row shows `· N in cart` when the cart holds more copies. The extension overlay shows `Keep X of N` when the plan keeps fewer copies than the cart row

✅ **`app.mjs` split** (S1.2, 18 Dec 2026, `docs/app-split-plan.md`): `src/app.mjs` is now the entry point only (~150 lines: `boot`, `render`, `ui.render = render`, `__testing`). The one `state` object, `elements` and the `ui` bus live in `src/app-context.mjs`; modules never import `render`, they call `ui.render()`. Function bodies were moved verbatim, so behavior, snapshots and the DOM output are identical (local `scripts/dom-snapshot.cjs`, plus a before/after screenshot pair in `docs/screenshots/`). Every module is under 800 lines (`tests/app-split.mjs` enforces it, `parser.mjs` excepted). Import rule: **one specifier (`?v=`) per module across `src/`**, otherwise the browser loads two instances and `state` is duplicated (`tests/import-versions.mjs` also forbids import cycles). Bump a module's `?v=` in all importers when its content changes

✅ **Side panel** (extension 2.1.0, S1.1/S1.3/S3.2/S7.1 cart, roadmap step 4): the toolbar icon opens KAIKATA in Chrome's side panel (`sidePanel` permission, `side_panel.default_path: app/panel.html`, `setPanelBehavior({ openPanelOnActionClick: true })` in `background.js`; "Open in a tab" inside the panel keeps the tab route). `app/panel.html` is generated by `scripts/package-extension.mjs` from the packaged `index.html` plus `<meta name="kaikata-surface" content="panel">`: one source of truth, no copy to maintain; `src/host.mjs` reads the marker (`host.surface` = `panel` | `tab` | `web`). `src/panel-flow.mjs` (DOM + state; does nothing outside the panel): page-type chip from the active tab URL (`src/page-type.mjs`, pure), **Read cart** → `host.readActiveCart()` → `chrome.tabs.sendMessage(KAIKATA_READ_CART)` to the cart tab's content script (no hash, no fetch from the panel) → `importCartPayload` (same path as the storage hand-off). `src/store.mjs` (pure, storage injected) is the versioned store: `kaikataStoreV1` records the one-time migration (adopts the pre-store keys: drops unusable ones, adds a TTL to a plan envelope without one, never moves data; plan schema v1 and v2 still load), `kaikataPanelStateV1` = `{ schemaVersion, savedAt, state }` with the cart text + quantities + variant preferences + `wasOptimized`; the parsed cart and optimization are recomputed on restore. The wire keys content scripts read (`cartforgeConfirmedPlanV3`, `…CandidatesV1`, `…IncomingCartV1`, `…CartSnapshotV1`) keep their names. Persistence hooks into `render()` (`schedulePanelPersist`, 400 ms debounce) and the review area's change/click events; only the panel surface persists. **Page health** (`extension/cartforge-page-health.js`, pure + tested): `extractCartPayload` counts `section[id^="seller"]` and `[data-article-id]` rows and returns no sellers plus `health: { ok: false }` and a "Cardmarket page changed: …" warning if they disagree (rows without sections, sections without rows, rows outside sections); an empty cart is not a change. The old heuristic fallbacks in `findSellerSections` are therefore only reached when the anchors are healthy. A plan confirmed in the panel goes through the same `storeConfirmedPlan`; the cart content script now listens to `storage.onChanged` and shows the row marks on the open cart tab at once (a different plan replacing a live overlay reloads the page). Real-browser check: `scripts/panel-e2e.cjs` (local only, see Development Commands)

✅ **Live seller additions** (extension 2.3.0, roadmap step 5b): `extension/cartforge-additions.js` compares seller-page DOM snapshots after a user-initiated Cardmarket add. It confirms only a planned article whose stock fell while the cart indicator and total rose; a disappearing/unreadable row is not counted as zero stock. Partial/multi-copy progress is stored as `cartforgeAddProgressV1` for the panel walk. The row shows `In cart ×N` and any remaining `ADD ×N`; clicking ADD selects the row for Cardmarket's own submit button. The floating wants-page box was removed. `src/cart-change.mjs` lets a cart re-read preserve the confirmed plan when its observed additions have the planned quantities and unit prices; unrelated changes restart review. Fixtures from the two anonymized seller captures live in `tests/fixtures/seller-additions-2026-12/`. The panel Sync step now starts a user-triggered stock load or current-page capture through the seller tab's content script; targeted multi-seller capture remains step 8.

✅ **Demand model and shared listing capacity** (roadmap step 5; Step 6C correction, 21 Dec 2026): `buildOfferGroups` merges every printing/"(V.n)" version of a card into one demand, except when one seller's cart holds several versions of it (`findSplitCardKeys`; Swamp (V.1)/(V.2)/(V.3) become three demands named with their suffix). `src/demand-fill.mjs` keeps a demand atomic when one eligible listing can satisfy it; otherwise it creates copy slots up to eligible stock, including partial shortages. Search groups keep a `demandId`; `optimizer-search.mjs` shares capacity by `(sellerIndex, itemIndex)` across all groups, assigns narrower overlapping demands first, checks every move against aggregate stock, and exposes `assertListingCapacity` for aligned selections and merged plan rows. Excluded variants never return through a fallback. `insufficientGroups` is based on actual per-demand allocation, the subtotal prices allocated copies only, savings (including candidate comparisons) are suppressed for partial plans, and incomplete plans cannot be confirmed. Extension 2.0.1 captures `productId` / `articleId` per cart item; the cart demand key remains the card name (candidates have no product id). Since 24 Dec 2026 a demand one listing can hold is split where that lowers the total (see "More sellers").

✅ **Side panel step flow** (extension 2.2.0, 19 Dec 2026): the panel is a step-by-step flow, one open step at a time: cart → plan (with the seller check) → apply. Pure `src/panel-steps.mjs`: `deriveStep(state, pageType)` (no cart, or "Make a plan" not pressed (`listsAccepted`) → cart; neither `syncDone` nor `syncSkipped` → plan, showing the cart; no current confirmed plan → plan; otherwise apply), `describeSteps` (status, hidden, open, summary per step), `stepSummary` ("Cart · 12 cards · 10 sellers · €336.53"), `primaryAction` (label/action per step), `reduceFlow` / `flowForCart` / `cartKeyOf` (UI flags: `listsAccepted`, `syncSkipped`, reopened step; a different cart restarts the flow), `summarizeConfirmedPlan`. A stored plan counts as current only if its cart fingerprint matches, it has not expired, and its `selectedTotal` equals the plan on screen. `src/panel-flow.mjs` draws it: step cards and the step bar (three steps since 3.0.0) are static markup in `index.html` (`#stepFlow`, hidden outside the panel); at init the panel **moves** the existing sections into the cards (input → cart, review → lists, summary/notes/breakdown/advanced → plan). The sticky primary button of a step clicks the app's own control (`#runOptimizationButton`, `#confirmPlanButton`, both hidden by CSS in the panel), no logic is copied. `renderPanelSteps()` runs from `render()` in `app.mjs` (one line) and after page changes; reopening a step is UI state only (`flow.open`), released by any primary action, a page-type change, or a read cart. Persistence: `openStep` (only a step the user reopened; the current step is re-derived on load), `listsAccepted`, `syncSkipped`, `flowCartKey` in `kaikataPanelStateV1` (additive; a pre-2.2.0 save that had an optimization restores as past lists/sync). Tab and website unchanged (`scripts/dom-snapshot.cjs --compare` identical on 72 regions). Not in this step: live "In cart" badge and wants-page box (5b), headroom (7), capture from the panel (8), pickup list (10)

**Roadmap 6B (20 Dec 2026, extension 2.4.0):** `extension/page-capture-content.js` reads wants-list/Wizard DOM through `KAIKATA_READ_PAGE`; no requests or page mutations. `src/page-captures.mjs` stores independent version-1 review data (`kaikataPageCapturesV1`: selected list, discovered lists with optional captures, latest Wizard). `src/panel-captures.mjs` adds panel-only review controls, startup/open-tab reading, manual refresh, unread/known counts, timestamps and 24-hour warnings. Failed reads retain the previous capture and show diagnostics; failed saves retain in-memory data with Retry saving. Selecting or reading never changes cart/plan/walk state. Wizard review is not an optimizer input until 6C. See `docs/step-6b-handoff.md` for boundaries and verification.

### Overhaul in progress

**Roadmap 6A (20 Dec 2026):** `extension/cartforge-wantslist-parser.js` and `extension/cartforge-wizard-parser.js` are pure HTML readers using the tree from `cartforge-wants-parser.js`. The wants-list reader returns the list ID/name/counts, all desktop want rows and restrictions, and the 13 discovered lists (other-list counts are null). The Wizard reader returns only sellers inside detailed result cards, their articles, quantities, costs and summary reconciliation, including a check that summary Wanted Articles matches parsed copies. Missing or uncertain fields appear in warning arrays. The fixture results are 12 wants / 30 copies, 10 Wizard sellers / 30 copies, and 276,83 € + 59,45 € = 336,28 €. **Handoff:** 6B wires page capture, panel review, selection, and freshness; 6C maps wants restrictions and quantities to demands and Wizard results to the optimizer. No UI or optimizer integration ships in 6A.
The side-panel overhaul is planned in `docs/overhaul-backlog.md` (epics, phases, acceptance gates). Read it before starting any phase; each phase gets its own prompt when it starts.

---

## Code Quality Assessment

### Security Review ✅
**Finding**: No XSS vulnerabilities detected
- escapeHtml() properly escapes: `&<>"'`
- escapeAttribute() uses escapeHtml()
- All innerHTML content uses escaping for user input (seller names, card names, etc.)
- No eval(), innerHTML injection from untrusted sources, or DOM clobbering

**Recommendation**: Maintain current escaping practices. Consider adding CSP headers in deployment.

### Performance Analysis
**File Sizes** (Dec 2026):
- app.mjs: ~150 LOC (was 3,179 before the split); largest new module `view-results.mjs` 573
- parser.mjs: 1,312 LOC
- styles.css: 3,698 LOC
- `src/*.mjs` + `extension/*.js`: ~9,000 LOC

**Performance Observations**:
- Parser handles 21 sellers in < 5ms (from performance-large-scale test)
- Shipping index build: < 1ms
- No obvious O(n²) bottlenecks in optimization loop
- Reference price lookups are async (Scryfall) — no blocking

### Technical Debt Identified (Prioritized)

1. **Scryfall error caching** — `getReferencePrice` caches transient failures (timeout, network error, 429) for the whole session, so one bad moment hides a card's reference price until reload
   - Impact: minor, reference prices are advisory

2. **Parser.mjs complexity** — ~1,312 LOC single file
   - Could split: tokenization, inference, item parsing into separate modules
   - Impact: Maintainability, not correctness

3. **app.mjs size** — resolved by the S1.2 split (18 Dec 2026)
   - New logic goes into the module that owns it, never into `app.mjs`; keep every module under 800 lines
   - Open: `optimizeCart` / `offer-groups` / `seller-cost` still read `state` fields (explicit demand context is roadmap step 5); view templates read `state`; known quirks left as they were (`state.showDebug` never declared, `scryallLookupInProgress` spelling, some functions unused since before the split)

4. **Internal protocol identifiers** — `CARTFORGE_CART=`, `#cartforge=`, storage keys, message types
   - Still use the pre-rebrand name for backwards compatibility with the extension protocol
   - Impact: Cosmetic; no functional issue

#### Missing v1 Features (Documented Out-of-Scope)
- ✓ Automatic cart editing on Cardmarket
- ✓ User accounts / data persistence
- ✓ Full customs/tax calculations
- ✓ Perfect country inference (intentionally fallback-based)

---

## Feature Wishlist for v1.1
(Document but don't implement until scoped and planned)
- [ ] Quantity adjustment with live optimization (currently requires rerun)
- [ ] Seller reputation/rating integration (requires Cardmarket API)
- [ ] Bulk duplicate detection ("Do I already have this card?")
- [ ] Save/export optimization as PDF
- [ ] Keyboard shortcuts (Cmd/Ctrl+K to search, etc.)

---

## Testing Strategy

### Current Test Coverage
- ✅ Step 6B capture integration: `page-capture-content.mjs` runs content-script handlers against real fixtures and malformed pages with fetch forbidden; `page-captures.mjs` covers 13 discovered lists, known/unread/zero counts, freshness, selection, restart, malformed storage, ordered writes, quota recovery, and plan isolation. `panel-host.mjs` covers capture messaging and page guards. Local browser integration: `scripts/panel-captures-e2e.cjs`.
- ✅ Seller check (`panel-step-stock.mjs`): the extension's own sync code on fake pages (13 sellers, cancel after 5, HTTP 429), every seller state, one count, cart-only plan, run control, DOM
- ✅ Side panel step flow (`panel-steps.mjs`): `deriveStep` for every step and page type, stale/expired/other-total plan is not current, `stepSummary` texts (incl. the 2026-12 cart: 10 sellers, €336.53), reopen leaves derived data unchanged, cart change restarts the flow, primary action per step, stored-plan summary, seller from the offers URL
- ✅ Seller stock vs a Wizard result (`wizard-stock-match.mjs`, anonymized December pages): 12 of 12 wanted cards match, three Swamp versions, no list applied, failed wants rules, estimated trustee and shipping (added / swapped / removed / no table row), estimate labels in every view, captures of the applied list only
- ✅ Side panel: page-type URLs (`page-type.mjs`), store migration/versioning/panel state (`store.mjs`), cart page health (`page-health.mjs`), panel host: active page, read cart, page-change events (`panel-host.mjs`), packaging of `panel.html` + manifest (`package-extension.mjs`)
- ✅ Module graph + split guards: one `?v=` specifier per module, no import cycles (`import-versions.mjs`); `__testing` surface, size limit, window hooks (`app-split.mjs`)
- ✅ Parser: basic, complex quantity, mobile
- ✅ Optimizer: correctness, quantity threshold logic
- ✅ Optimizer search (`optimizer-seller-moves.mjs`): seller-level moves vs brute force + old algorithm, fuzz, perf limits + plan snapshots on seeded random carts, unresolved-seller regression + fuzz. The large fixture has one offer per card, so it is only a parser smoke check, not a perf benchmark
- ✅ Default quantity: default of 1, "in cart" hint (`default-quantity.mjs`)
- ✅ Shipping: cost calculation, trustee fee logic
- ✅ Shipping weight tiers + refreshed prices (`shipping-weight.mjs`)
- ✅ Shipping calibration: dropdown parsing, price updates, seller rows, threshold offers, bracket dynamics, S4.0 restriction (dropdown-only seller, no dropdown, heavier subset, lighter bracket, untracked hidden ≥25 €, thresholds, trustee class) (`shipping-calibration.mjs`)
- ✅ Real cart (anonymized, 23 sellers / 35 cards): dedupe, calibration, optimize snapshot €211.69 (`real-cart.mjs`; was 211.69 before the S4.0 trustee rule), fixture `tests/fixtures/real-cart-2026-09.txt`)
- ✅ Country inference: aliases, mobile parsing
- ✅ UI: warning copy formatting
- ✅ UI: dropped sellers + seller cut lists (`ui-dropped-sellers.mjs`)
- ✅ Extension row matching vs the real-cart plan, twin rows, mark text stripping (`extension-row-matching.mjs`)
- ✅ Wants-page parser (synthetic fixture `wants-page-sample.html`) + walker limits with fake fetch/sleep (`wants-parser.mjs`)
- ✅ Wants-list and Wizard pure readers (`wantslist-parser.mjs`, `wizard-parser.mjs`): all fixture fields, 13 list IDs, seller/article totals, malformed fields, reconciliation, buyer regression
- ✅ Candidates: add at existing seller, ignored non-cart cards, new seller replacing small sellers, cart-only unchanged, calibration weight fallback, plan v2 add rows, 3×220 offers < 1 s (`candidates.mjs`)
- ✅ Real pages (`page-fixtures-2026-12.mjs`, fixtures `tests/fixtures/pages-2026-12/`, captured 18 Dec 2026): privacy (only Buyer/SellerNN, no tokens, fixture list/user/seller/shipment ids, redacted address), the wants-page parser on two real seller offer pages (20 offers each, identical to the raw capture) and on the wants-list view (`?idWantslist=`, 1 hit = the article the Wizard picked), cart structure (10 `section[id^=seller]`, 12 articles as `data-*` rows, each twice in the markup), Wizard results structure (10 `detailed-result-card`s, per-seller value + shipping = total, sums = summary strip 336,28 €), wants-list structure (12 wants / 30 cards, columns, move dropdown = 12 other lists, own account under "Sellers with the Most Cards"), wants ↔ Wizard card coverage, and the price-guide subset (`price-guide-2026-12.json`: every want/cart product has an entry; trend 0 = no data). Page facts: the idProduct is in product-image paths (`/1/<idExpansion>/<idProduct>/`) and cart `data-product-id`; an "Any expansion" want links to `/Cards/<name>`, a specific one to `/Products/Singles/<set>/<name>`; rarity is an `<svg>` tooltip
- ✅ Real cart 2026-12 (`real-cart-2026-12.mjs`, fixture `tests/fixtures/real-cart-2026-12.txt` = what the real content script copies from `pages-2026-12/cart.html`, regenerated with `scripts/extract-cart-fixture.cjs`, Playwright, local only): import, countries, shipping dropdowns, `currentTotal` = cart 336,53 €, per-seller model shipping/method/trustee = cart for all 10 sellers on the cart's own selection (via `scoreSelection`), the trustee rule alone matches 9 of 10 (open: Seller06 pays 0,05 € on 9,03 €, below the 25 € threshold; kept as the observed fee for the cart's own selection). Known gap, documented not fixed: Swamp (V.1)/(V.2)/(V.3) form one group served by one offer, so 7 of 21 are planned
- ✅ Scryfall: real module with mocked `fetch` (EUR/USD fallback, error mapping, normalized cache, invalid input, bulk dedupe)
- ✅ Wants flow: wants link from a cart seller block (fixture `cart-seller-block.html`), snapshot normalization = `normalizeOfferKey`, transfer filter + fallback, background `GET_CANDIDATES` via a fake `chrome`, checklist / next seller / send summary, K/J comparison (`wants-flow.mjs`)
- ✅ Host adapter: incoming cart read once, candidates identical to `filterCapturesForTransfer` and `background.js`, confirmed-plan envelope identical to `background.js`, storage-change and visibility listeners (`host.mjs`, fake `chrome.storage`)
- ✅ Packaging: file list, no tests/_private/.claude, no inline scripts or `on*=` in the packaged `index.html`, zip root, changelog gate (`package-extension.mjs`)
- ✅ Demand model (`demand-model.mjs`): merge/split rule, productId carried, multi-offer fill with capacity, insufficient case, fuzz vs brute force (99.3 %), perf 35/140/6; plus the 21-of-21 Swamp acceptance in `real-cart-2026-12.mjs`
- ✅ Candidate impact: real cart + one cheaper stock offer → improved (€8.10, add 1, remove 1), dearer stock → cart-only plan unchanged, no stock → €211.69 / 13 sellers, slow-run flag (`candidate-impact.mjs`)
- ✅ Per-seller stock savings (`seller-savings.mjs`, pure, merge + optimizer injected): delivered-total reasons include new-shipment and lowers-total; unused stock yields no-change, and row savings are independent of the full-stock plan saving. Wizard carts are flagged `estimate: true` when a parcel is not one the Wizard showed (headline adds "(estimate)")

### CI/CD
- ✅ `.github/workflows/tests.yml` runs `bash tests/run-all.sh` on every PR and push to `main`; the runner prints the last 40 lines of any failing test
- New test files must be added to `TEST_FILES` in `tests/run-all.sh`, or CI will not run them
- No bundle size checking
- No lighthouse/performance audit

---

## File Structure Reference
```
/
├── index.html                      # Main UI
├── styles.css                      # All styling (mobile-responsive)
├── docs/overhaul-backlog.md        # Side-panel overhaul: epics, phases, acceptance gates
├── docs/implementation-roadmap.md  # 12 steps with dependencies and a starting prompt per session
├── docs/designer-brief.md          # Product + feature brief for the designer (built / next / later)
├── docs/ui-journey-notes.md        # Parked guided-flow UI/UX notes (roadmap step 13)
├── docs/app-split-plan.md          # How app.mjs was split (executed 18 Dec 2026), module graph, function inventory
├── docs/screenshots/               # Before/after result strip of the split
├── .github/workflows/tests.yml     # CI: runs tests/run-all.sh on PRs and main
├── shipping_data.json              # Cardmarket shipping rates to Germany (`_meta` = capture date/source)
├── scripts/shipping-refresh-snippet.js  # DevTools snippet that regenerates shipping_data.json
├── scripts/anonymize-cart.mjs      # Turns a real CARTFORGE_CART= payload into a committable fixture
├── scripts/anonymize-page.mjs      # Turns saved Cardmarket pages into slim, anonymized HTML fixtures (shared seller aliases)
├── scripts/extract-cart-fixture.cjs  # Runs the real content script on a cart page fixture in Playwright → CARTFORGE_CART= payload
├── scripts/price-guide-subset.mjs  # Cuts Cardmarket's public price guide to the products of a set of page fixtures
├── scripts/panel-e2e-tools.cjs     # Shared by the panel browser scripts: cart fixture edits, screenshots + layout/contrast audit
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
│   ├── panel-captures.mjs          # Reads, stores, scans and applies wants lists and Wizard results for the panel (no DOM)
│   ├── panel-theme.mjs             # Pure theme resolution + injected store/system controller
│   ├── panel-tooltip.mjs           # Shared hover/focus tooltip, Esc dismissal, safe text content
│   ├── panel-home.mjs              # Home status helpers, local watch/guide adapter, feature tiles
│   ├── plan-choices.mjs            # Cheapest plan per lower parcel count, and what switching one card costs (pure, optimizer injected)
│   ├── plan-choice-engine.mjs      # The same calculation in small steps; starts the worker, or runs in the page
│   ├── plan-choice-worker.mjs      # Worker entry of the engine
│   ├── panel-plan-choices.mjs      # Shipments, Swap, Keep and Undo of the Plan screen (state, no DOM)
│   ├── card-check.mjs              # "Before you buy": cheaper allowed versions and announced new ones per plan card (pure)
│   ├── upcoming-printings.mjs      # User-clicked Scryfall list of cards not out yet (storage/fetch injected)
│   ├── edition-names.mjs           # Generated: set name per Cardmarket edition, collector and oversized versions
│   ├── plan-progress.mjs           # Confirmed plan vs what the cart holds by both progress records (pure)
│   ├── panel-step-plan.mjs         # Plan screen: total, saving, warnings, cart before the check (pure model + DOM)
│   ├── panel-plan-sellers.mjs      # Seller rows of the Plan screen: shipping, total, planned and other offers (pure model + DOM)
│   ├── panel-step-apply.mjs        # Apply screen: what is left, in order, and the next press (pure model + DOM)
│   ├── offer-search.mjs            # "Show": opens the seller's page for one card and judges the offer there
│   ├── seller-page-address.mjs     # Address of a seller's page filtered for one plan row (pure)
│   ├── plan-hold.mjs               # Planning again while part of a plan is in the cart (pure)
│   ├── wizard-results.mjs          # Several Wizard results: which one is imported, offers and shipping of the others (pure)
│   ├── wizard-list-match.mjs       # Which stored wants list a Wizard result fits (pure)
│   ├── panel-icons.mjs             # Inline SVG icons, condition pills, seller flags
│   ├── panel-shell.mjs             # Three-step bar and footer renderer, injected navigation (keeps flow under 800 lines)
│   ├── panel-view.mjs              # Panel DOM helpers: el, money, badge, alert, disclosure, mountView (2.9)
│   ├── panel-step-cart.mjs         # Cart step: model + DOM, cart re-read classification
│   ├── panel-step-lists.mjs        # Lists step: model + DOM (unread / read / without a list)
│   ├── panel-step-stock.mjs        # Seller check: run state, one count, status line, run control
│   ├── panel-step-views.mjs        # Feeds the Cart, Lists and Stock views, routes actions to existing controls
│   ├── shock-email-list.mjs        # Cards for price shock emails: list text and prefilled GitHub issue (pure)
│   ├── panel-shock-emails.mjs      # "Price shock emails" section of the panel Watchlist
│   ├── panel-watchlist.mjs         # Panel Watchlist: daily prices, watches, name-search form
│   ├── insights.mjs, blips.mjs, market-stats.mjs  # Price history statistics (pure)
│   ├── panel-price-model.mjs       # Price of a card, Price Guide lists, watch line (pure)
│   ├── panel-price-view.mjs        # DOM of the price view and the chart
│   ├── panel-price-guide.mjs       # Price Guide view: search, card, switches, Back
│   ├── panel-flow.mjs              # Side panel: page chip, Read cart, step cards/bar, restore/persist panel state (DOM + state)
│   ├── app.mjs                     # Entry point: boot, render, ui.render wiring, __testing (imports the modules below)
│   ├── app-context.mjs             # The shared `state`, `elements`, `hasDom`, and the `ui = { render }` bus
│   ├── format.mjs                  # Money/country/field formatting and coercion (pure)
│   ├── offer-groups.mjs            # Demand model: cart sellers → offer groups (merge/split rule), variants, default quantities
│   ├── demand-fill.mjs             # Demands → search groups (single offer or unit slots), slot merge (pure)
│   ├── price-guide.mjs             # Cardmarket low/trend ingestion, compact cache, printing-specific lookup (step 9)
│   ├── price-hit.mjs               # What a price hit is; lowest offer and usual price of a watch from the guide (pure)
│   ├── price-files.mjs             # Public price files: address, strict index, format, which files are needed (pure)
│   ├── price-database.mjs          # The one IndexedDB database (history and today's guide)
│   ├── guide-store.mjs             # Today's price guide: load, update, move from the old place
│   ├── price-history-store.mjs     # Loads the files, history records, deletes months nobody can see, writes the newest day into the stored guide
│   ├── price-history-worker.mjs    # Worker entry of the loading
│   ├── price-history.mjs           # Price history for the screens: historyFor, status, update, when it loads
│   ├── price-guide-loader.mjs      # User-clicked download of price guide + product list → compact rows (pure, guide store/fetch injected)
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
│   ├── host.mjs                    # Extension transports (cart in, candidates, confirmed plan); inert host without the extension
│   ├── optimizer-search.mjs        # Local search (cost model injected) + scoring/assignment glue
│   ├── optimizer-refine.mjs        # Second pass: steps through dearer plans, whole sellers in or out; never dearer (pure)
│   ├── optimizer-score-cache.mjs   # Per-run memoization of per-seller cost
│   ├── parser.mjs                  # Cart text parsing, country inference
│   ├── shipping.mjs                # Shipping cost & trustee calculations
│   ├── shipping-calibration.mjs    # Cart-observed shipping → per-seller calibrated rows (pure)
│   ├── plan-cuts.mjs               # Which cart rows to remove/reduce per seller
│   ├── offer-check.mjs             # Was the offer read (price, quantity)? Condition ranks (pure)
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
│   ├── app-assets/                 # Extension-only assets for the packaged app (Geist + fonts.css, flags, licenses)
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

Decide the open findings of the 25 Dec 2026 audit first (`docs/implementation-roadmap.md`, "State on 25 Dec 2026"). Roadmap steps 1 to 6C, 8, 9, 11 and 13 (as the three-step panel) are implemented, step 7 only as the saving against the Wizard result, step 10 not at all; E9/A1 storage, A2, A3 and A4 are implemented. Resolve the demand and cost audit findings before Step 7 savings comparisons. **The approved 2.9.0 panel shell is implemented as part A; part C will restyle the step contents and Watchlist**; the owner's notes are in `docs/ui-journey-notes.md` and `docs/designer-brief.md`. Follow the approved side-panel design spec for the remaining screen work. Cloud sessions need the "KAIKATA" environment, which allows `downloads.s3.cardmarket.com`. Raw captures go in `_private/` (gitignored) and through `scripts/anonymize-page.mjs` before commit.

---

## Known Limitations (By Design)

- **Destination country**: Fixed to Germany (can be changed in settings for v2)
- **Country inference**: Probabilistic, surfaces ambiguity — user must verify
- **Shipping data**: Static JSON, refreshed manually with `scripts/shipping-refresh-snippet.js` (see README "Refreshing shipping rates"). Refresh every ~3 months or when a cart shows shipping mismatches. `_private/` holds raw captures and is never committed
- **Reference prices**: Best-effort from Scryfall API (may be out of sync with Cardmarket)
- **Trustee fees**: The cart's own fee is read from the seller summary (`importer.mjs`) and used when a plan keeps a seller's cart selection unchanged. Otherwise estimated: ≥25 € article value (or <5 sales if known), 1 % for tracked letters and for tracked parcels with a table limit up to 150 €, 0.5 % for other tracked parcels (evidence: three carts, no published rule). Open: below-25 € fees (Seller06) are unexplained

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
node tests/trustee-fee.mjs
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
node tests/panel-card-picture.mjs
node tests/watchlist.mjs
node tests/watchlist-offers.mjs
node tests/watchlist-alerts.mjs
node tests/shock-emails.mjs
node tests/import-versions.mjs
node tests/page-type.mjs
node tests/store.mjs
node tests/page-health.mjs
node tests/panel-host.mjs
node tests/panel-steps.mjs
node tests/plan-choices.mjs
node tests/panel-plan-choices.mjs
node tests/panel-plan-swaps.mjs
node tests/panel-plan-reload.mjs
node tests/panel-plan-figures.mjs
node tests/card-check.mjs
node tests/upcoming-printings.mjs
node tests/price-files.mjs
node tests/price-history.mjs
node tests/guide-store.mjs
node tests/optimizer-refine.mjs
node tests/plan-progress.mjs
node tests/panel-plan-add-check.mjs
node tests/panel-step-apply.mjs
node tests/plan-hold.mjs
node tests/plan-hold-choices.mjs
node tests/seller-page-address.mjs
node tests/panel-captures.mjs
node tests/price-statistics.mjs
node tests/panel-price-model.mjs
node tests/panel-price-guide.mjs
node tests/wizard-list-match.mjs
node tests/panel-step-views.mjs
node tests/panel-step-stock.mjs
node tests/wizard-stock-match.mjs
node tests/wizard-results.mjs
node tests/wizard-results-market.mjs
node tests/wizard-results-evidence.mjs
node tests/stock-proof.mjs
node tests/wizard-results-random.mjs
node tests/top-sellers.mjs
node tests/app-split.mjs
node tests/demand-model.mjs
node tests/stock-after-merge.mjs
node tests/stock-listings.mjs
node tests/stock-rules.mjs
node tests/stock-estimate-labels.mjs
node tests/stock-property.mjs
node tests/stock-check-marks.mjs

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
# node scripts/price-history-e2e.cjs

# Local development
open index.html
# or: python3 -m http.server 8000
```

---

Last Updated: December 25, 2026 (fixes from the first live order, extension 3.2.2)


✅ **Step 6C demand and Wizard integration** (20 Dec 2026, extension 2.5.0): `src/offer-demand-adapter.mjs` consumes the selected `kaikataPageCapturesV1` capture through an explicit boundary. It creates per-want demands only for cards already in cart/Wizard input, with each row's quantity and restrictions (printing, language, minimum condition, foil, signed, altered). Unknown fields block matching and are listed in the panel; an explicit row override is required to proceed with unverified details. Wizard captures convert to the existing extracted-cart payload and preserve observed shipping charges and article quantities. Trustee remained unknown (since 3.2.2 it is part of the observed shipping price); known-cost subtotals are labelled and savings are suppressed. Changed Wizard shipment contents are identified as uncertain (since 2.9.0 estimated from the shipping table; unknown only without a valid row). Wizard imports skip Scryfall enrichment, preserving the no-background-request boundary. Website, standalone tab, cart-only optimizer snapshots, panel step flow and seller-walk progress remain covered. Against latest main, the suite plus performance passes 53/53 and packaging passes at 2.6.0 (78 files). Both Chromium panel fixture scripts passed in a separate checkout with cached Playwright. Live Cardmarket remains unverified.


### 2.9.0 panel review follow-up (PR 103, 22 Dec 2026)

A1–A3 and A5–A7: Back opens the previous non-skipped step editable before a current confirmed plan exists. Segment navigation remains read-only. `openPanelStepForEditing(step = 'lists')` is the Part C entry point for "Adjust quantities or printings". A current confirmed plan locks reopening and offers "Change and re-plan" with an inline confirmation. It removes the confirmed plan/add progress, retains the cart and opens editing. Start new cart uses the same confirmation when either shared value exists; Keep/Escape preserve state. The reducer's additive `editable` flag is transient and never changes step derivation or persisted wire keys.

Stock tooltip wording now describes a better price for a needed card. Panel context includes copies; disabled tiles omit their chevron; panel body transitions are off. Website/app-tab behavior is unchanged by these panel-scoped rules. Modules stay below 800 lines and import versions remain consistent.

CI verification: package at 2.9.0, then run `scripts/panel-e2e.cjs` (editable Back, skipped steps, confirmed read-only steps, Keep/Escape/focus, clear-and-replan retaining the cart, guarded/direct reset, progress-only confirmation), `scripts/panel-captures-e2e.cjs`, `scripts/watchlist-entry-e2e.cjs` and `tests/watchlist-browser.mjs`. Compare `scripts/dom-snapshot.cjs` with the pre-change baseline for website/app regression coverage. Ordinary verification: `bash tests/run-all.sh`, `node --check scripts/panel-e2e.cjs`, `node scripts/package-extension.mjs --no-zip`.

Validation for this follow-up: `bash tests/run-all.sh` passed 64/64; `node scripts/package-extension.mjs --no-zip` produced 2.9.0 (91 files). Node syntax validation of the CI script and `git diff --check` passed. Browser checks remain pending in CI.

Recommended Codex setup: GPT-6, standard speed, high reasoning effort for flow/storage changes because a navigation regression could discard a confirmed plan.

Ready-to-paste continuation prompt:

> Continue KAIKATA PR 103 on existing branch codex/ui-290-shell. Verify the Opus A1–A3/A5–A7 follow-up: editable Back before confirmation, read-only segments and confirmed steps, inline Clear plan/Keep with Escape and focus, re-plan retaining the cart, guarded Start new cart, accurate Stock copy, card/copy context, no panel background transition or disabled tile chevrons. Part C should call openPanelStepForEditing('lists') for Adjust quantities or printings. Keep changes panel-only, step ids/deriveStep/isPlanCurrent and cartforge wire keys unchanged, additive persistence only, one version per import, modules under 800 lines and no cycles. Run bash tests/run-all.sh and package-extension --no-zip at 2.9.0. Use CI for panel-e2e, panel-captures-e2e, watchlist browser checks and baseline DOM comparison. Never merge, force-push or push to main.
