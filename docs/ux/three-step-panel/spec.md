# Three-step side panel: the approved design

Approved by the owner on 24 December 2026. The clickable version is `prototypes/three-step-panel.html`; open it in a browser. It replaces the six-step design in `docs/ux/side-panel-design-spec.md`. Seller names and prices in the prototype are invented.

**Changed with 3.16.0** (owner, 26 and 27 December 2026): sections 1, 4, 5, 6 and the new section 10. The goal: someone who never used KAIKATA knows exactly what is happening. Where the prototype differs from these sections, the text decides.

If this text and the prototype disagree, the prototype decides how something looks and this text decides what it does. The gray "Later:" lines in the prototype are placeholders and are not built.

## 1. Principles
1. **Three steps: Cart, Plan, Apply.** What do I want, what should I do, do it.
2. **One key number per screen**, with the number of shipments on its right. Everything else is smaller.
3. **Same information, same place.** Every seller row has the same columns on every screen.
4. **Say it once, in few words.** No subtitles that repeat the title. An explanation opens at the figure it explains.
   - A line says the result ("14 sellers compared"), not the process ("Search finished").
   - Before a press the screen says what happens, how long it takes and that nothing is bought. After it a sentence says how it ended.
   - No button reads something again that cannot change the result.
   - Problems stand in one amber box at the top, one line each, every title visible, the first one open. A limit of the search is no problem: it stands at its card.
   - Lines the user opened stay open, also after a restart.
   - Every row of a card has the camera with its exact printing.
5. **The plan is free to change, the cart is not.** Plan never touches Cardmarket. Apply does, after a warning.
6. **An uncertain figure looks uncertain.** Estimates, partly read sellers and possibly sold cards are marked where the figure stands.

## 2. Building blocks
| Block | Rule |
|---|---|
| Colors | shadcn Neutral with Vermilion: `#C23F22` light, `#F0623F` dark. Take the values from `.panel` in the prototype. |
| Text sizes | 12, 13, 14, 18 px, key number 40 px. Nothing below 12 px. |
| Icons | Lucide, inline SVG, 16 px (14 small, 20 large). They replace the text glyphs in `panel-view.mjs`. An icon alone always has a text for screen readers. |
| Flags | Round, 20 px, from circle-flags (MIT), bundled. Only in seller rows. Unknown country: a neutral circle, never a guess. |
| Condition | 27 px pill with dark letters: MT `#14A2B8`, NM `#3BAF57`, EX `#82891E`, GD `#FFC105`, LP `#FD8B2B`, PL `#E56874`, PO `#DB3645`. |
| Seller row | Flag, name (cut with an ellipsis, full name as title), mark, shipping, total, chevron. 44 px high. Marks share one right edge. Shipping is gray and centered in its own column. |
| Marks | `+2` new, `−1` out, warning sign for partly read, package with `−1` for a saved shipment. |
| Fold | One line with label, count and chevron. Closed at first. |
| Footer | At most one filled button, Back to its left, one short note below. |
| Toast | Result of the last action with Undo, 6 seconds. |

Widths 360 to 420 px. Contrast at least 4.5:1 in light and dark. Everything works with the keyboard, focus stays visible, and motion stops with "reduce motion".

## 3. Header and Home
- Header: K logo, Home, Start over (once something was read), the open Cardmarket page, light/dark. Below it three labeled segments: done with a check mark, current in Vermilion, later ones gray and not clickable.
- Home: Cart Optimizer (status "Step 2 of 3"), Watchlist ("2 cards reached your price"), Price Guide ("Prices from today", "Prices from yesterday" (worded as on the Watchlist) or "No prices yet"; with a sudden move in the last 14 days: "1 card moved suddenly"). Footer: "Never buys. Changes your cart only when you press Add."
- The panel opens on Home, as today.

## 4. Cart
- **Nothing read:** what KAIKATA does in three numbered lines, then "Where are your cards now?" with the Shopping Wizard and the Cardmarket cart. The one open in the tab can be read, the other has a button that opens it.
- **Read:** key number = total now, "your Wizard result" or "your cart now", with "estimate" when a trustee fee is estimated. This total is the one the plan compares with.
- **Questions:** only what KAIKATA cannot read for certain, each with its own question ("which condition is still fine?") and "Any is fine". If the wants list is unknown or several fit, that is a question too.
- **Lines that open:** the cards to buy (camera, condition, price, number of copies to change), the sellers the cart buys from, the wants list.
- Footer: "Make a plan". It waits until the questions are answered.

## 5. Plan
From top to bottom:
1. **Key number:** total of the plan, what it saves, estimate mark, number of shipments. The sums behind it open at the figure.
2. **The amber box**, only with a problem: missing cards, copies that are no longer shown, a refused page, unknown shipping.
3. **The search.** Before: "Can this order get cheaper?" with the three things "Find a cheaper way" does, in this order: the sellers of the cart or Wizard result, the cards that cost the most, sellers with many of the cards. While it runs: what it is looking for, by name, the time left and "Stop". After: "14 sellers compared", with the names behind it. All three parts share 100 pages. "Skip" keeps the cart as it is.
4. **How many shipments** (only with more than one possibility): up to four choices, each with the extra cost. Never a second total.
5. **Your own choices** (only if there are any), with Undo.
6. **Buy from 8 sellers:** the total of a row includes shipping and fee.
7. **Lines that open:** "Save one more shipment", "Sellers leaving your cart" or "Wizard sellers left out", "Other sellers compared", "Other versions of your cards".

**An opened seller:** the cards of the plan (kept or new), then its other offers against the plan's price with "Swap". Unused cards from the cart have "Keep". A swapped card has "Undo".

**Swap** changes the plan only. The rest is planned again around it and the toast says what happened: "Total +€0.80, 7 shipments instead of 8".

Footer: "Use this plan", with the note that the next step puts the cards in the cart. When the key number scrolls away, a thin bar with total, saving and shipments stays on top.

## 6. Apply
- Key number: changes left; on its right what is done; a progress bar.
- **KAIKATA adds the cards** is the first offer, with the time it takes. "Add them yourself" is the second: then every card has "Show", and the Wizard result can be opened.
- **From a cart:** first the cards to add, then "Remove". Removing starts only when all new cards are in.
- **While KAIKATA works:** the card, the seller, "3 of 11", the time left and "Stop".
- **Sold or dearer than planned:** nothing is added. "Find another seller" plans only that card again, "Buy without this card" plans without it. Cards in the cart stay either way.
- **Shipping dearer than planned:** "Plan again with €4.35" or "Keep it". A kept price is not asked again.
- **Finished:** total, saving and shipping compared with the plan, and "Check out on Cardmarket" with "You pay there. KAIKATA never does." The button only opens the cart page.
- **One Cardmarket tab:** KAIKATA opens at most one tab of its own and uses it again for the next card and seller.

### The question
Before every run that changes the cart, not only once per plan (owner, 25 December 2026). Nothing changes on Cardmarket before "yes".

> **Put 11 cards (12 copies) in your real cart?**
> Your whole order costs about €230.04 with shipping. KAIKATA buys nothing, you pay on Cardmarket yourself. Leave the Cardmarket tab alone while it works. You can stop at any time.
>
> **Only go on if you want to buy these cards.** Cardmarket may suspend accounts that fill carts without buying. Tools like KAIKATA are used at your own risk.
> [Not now] [Yes, add 11 cards]

The focus starts on "Not now". Escape means "Not now". Removing asks with a question of its own that names the cards.

## 7. Rules for changing the cart
Decided by the owner on 24 December 2026: KAIKATA may change the real cart, with a warning, as long as it never triggers a purchase. Released on 25 December 2026 after the live test (adding and removing worked, the Wizard's buttons were not tested). The owner knows that the risk is to their account.
1. Never load, press or navigate on checkout pages. No code path opens one.
2. One press in the panel handles all open cards of the confirmed plan, and only after the question above. Card after card, with a pause of 2 to 4 seconds. Never without a press, never in the background: "Stop" or closing the panel ends it after the current card. It never empties and refills the cart. Removing is a run of its own, once every new card is in.
3. Only an exact article ID of the confirmed plan, at no more than the planned price and copies.
4. Only Cardmarket's own buttons on a page open in the tab, an article's own button on the seller's page and on the cart page. Not the Wizard's buttons. No requests of our own that change something.
5. Stop at login, challenge, HTTP 429 or a page that is not understood, and say why. Stop as well at a sold, dearer or otherwise changed offer, because the plan may have to change first.
6. "In cart" only after the page proves it (`extension/cartforge-additions.js`) or the cart page shows it. Without proof the card stays open and is never pressed a second time by itself.
7. If a press does not work, the row stays marked on the filtered page and the user presses Cardmarket's button.

## 8. The address of a seller's page, filtered for one card
`/en/Magic/Users/<seller>/Offers/Singles?name=sol%20ring&idExpansions=2901&idLanguages=1&condition=2&isFoil=N&sortBy=name_asc` was tested live and showed exactly the one offer.
- `name`: without "(V.1)", which was not tested.
- `idExpansions`: leave it out when unknown.
- `condition` is the minimum: 1 MT, 2 NM, 3 EX, 4 GD, 5 LP, 6 PL, 7 PO.
- `idLanguages`: 1 English, 2 French, 3 German, 4 Spanish, 5 Italian, 6 S-Chinese, 7 Japanese, 8 Portuguese, 9 Russian, 11 T-Chinese.
- `isFoil`, `isSigned`, `isAltered`: Y or N, only when known.

The filter only brings the offer onto the page; article ID, price and condition are still checked. With no hit, open the page once more with the name alone. Only then is the offer sold.

## 9. Not part of this build
Suggested sellers, notes on cheaper versions, price jump emails in the new look, a pickup list, keep or avoid a seller. The calculations of the first three exist and must keep working.

## 10. Watchlist (3.16.0)
- **Groups by what they mean:** "2 cards reached your price", "Too dear with shipping", "Waiting for a better price", "Paused". A row: camera, card, worst accepted condition, price, a bar with the user's price as a mark, and how far apart both are in euros.
- **Still cheap with shipping?** stands under the first group, because the price list knows neither shipping nor condition. It says what it reads and how long it takes. Afterwards it closes to one line ("1 of 2 is still cheap with shipping") and the rows show price and shipping.
- **An opened row:** the copies with their shipping, 90 days of the usual price with the user's price as a dashed line, both prices of today with "What do these prices mean?", what the user accepts, and Prices, Edit, Pause, Delete. Delete asks first.
- **Watch a card:** which card, which printing, which copies, which price. Only the search shows until a card is chosen. The hint under the price says whether it is already possible. The button waits for a card and a price and says which is missing.
- **At the end:** emails about the cards, and where the prices come from.
