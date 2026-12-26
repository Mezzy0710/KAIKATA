# Three-step side panel: the approved design

Approved by the owner on 24 December 2026. The clickable version is `prototypes/three-step-panel.html`; open it in a browser. It replaces the six-step design in `docs/ux/side-panel-design-spec.md`. Seller names and prices in the prototype are invented.

If this text and the prototype disagree, the prototype decides how something looks and this text decides what it does. The gray "Later:" lines in the prototype are placeholders and are not built.

## 1. Principles
1. **Three steps: Cart, Plan, Apply.** What do I want, what should I do, do it.
2. **One key number per screen**, with the number of shipments on its right. Everything else is smaller.
3. **Same information, same place.** Every seller row has the same columns on every screen.
4. **Say it once, in few words.** No subtitles that repeat the title. Explanations sit behind an info button or a fold.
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
- Home: Cart Optimizer (status "Step 2 of 3"), Watchlist (price hits), Price Guide ("Prices from today", "Prices from yesterday" (worded as on the Watchlist) or "No prices yet"; with a sudden move in the last 14 days: "1 card moved suddenly"). Footer: "Never buys. Changes your cart only when you press Add."
- The panel opens on Home, as today.

## 4. Cart
- **Nothing read:** two sources, "Shopping Wizard result" and "Cardmarket cart". The one open in the tab says "Open", the other has a button that opens it. Footer: "Read this Wizard result" or "Read my cart".
- **Read:** key number = total now, "your Wizard result" or "your cart now", with "estimate" when a trustee fee is estimated. This total is the one the plan compares with.
- **Wizard results:** "1 Wizard result read" with "Add another".
- **Questions:** only cards that KAIKATA cannot read for certain, each with the question ("Foil or not?") and "Any is fine". No questions, no group.
- **Folds:** the wants list ("11 of 11 cards ready") and the sellers.
- Footer: "Make a plan". It waits until the questions are answered.
- If the wants list is unknown or several fit, the choice stands where the questions stand.

## 5. Plan
From top to bottom:
1. **Key number:** total of the plan, saving against now, estimate mark, number of shipments and "2 fewer".
2. **Price against shipments** (only with more than one possibility): up to four choices, each with the number of shipments and the extra cost, "cheapest" or "+€3.00". Never a second total.
3. **Your own choices** (only if there are any): "2 choices of yours, €1.20 above the cheapest" with Undo.
4. **Seller check:** seller being read and "4 of 9 read" with Stop; afterwards "13 of 14 sellers of your cart fully read" with "Read the last one". Other sellers whose stock is used are counted on a line of their own ("All 5 extra sellers read"). A seller whose pages were all read, but not every offer, is named with the reason and gets no button.
5. **Your 8 shipments +4 −4 | shipping | total:** the sellers to buy from. The total includes shipping and fee. Shipping is that of the planned cards and is marked if it is an estimate.
6. **Could save a shipment:** sellers outside the plan where one swap makes a shipment unnecessary, with the change to the total.
7. **Not needed any more** (Wizard) or **Leaving your cart** (cart): with the cost of keeping them.
8. **Folds:** "5 sellers without a better offer", "What the total includes".

**An opened seller:** first "In your plan" (Kept or New), a dashed line, then "Other offers, against your plan's price": cheapest printing per card, difference, mark for a saved shipment, "Swap". More printings sit behind "3 more printings". Unused cards from the cart have "Keep" instead of "Swap". A swapped card has "Undo".

**Swap** changes the plan only. The rest is planned again around it and the toast says what happened: "Total +€0.80, 7 shipments instead of 8".

**Before the seller check** the screen shows the cart as it is. Footer: "Look for better offers" ("Reads your 9 sellers' pages, about 1 min") and below it "Skip, take it as it is".
**After it:** "Use this plan", with the note "Your cart does not change until the next step".
When the key number scrolls away, a thin bar with total, saving and shipments stays on top.

## 6. Apply
- Key number: changes left; on its right what is done; a progress bar.
- **From a Wizard result:** "Unchanged" (the kept cards), then "New in your plan" by seller. Nothing has to be removed.
- **From a cart:** "New in your plan" by seller, then "Not needed any more". Removing starts only when all new cards are in.
- **Card states:** Add, Opening, Adding, In cart or Sold; Remove, Removing, Removed.
- Footer: "Add 11 cards", with the note "First says what will happen. Buys nothing". Below it the way by hand: "Show" for one card, or the Wizard result. While KAIKATA works: "Stop" and "Adding 3 of 11".
- **Sold or dearer than planned:** nothing is added. "Plan without this offer" keeps what is already in the cart and plans only that card again.
- **Finished:** "Your cart matches the plan", total and saving, and "Check out on Cardmarket" with the note "You pay there, not here". The button only opens the cart page.
- **One Cardmarket tab:** KAIKATA opens at most one tab of its own and uses it again for the next card and seller.

### The question
Before every run that changes the cart, not only once per plan (owner, 25 December 2026). Nothing changes on Cardmarket before "yes".

> **This changes your real cart**
> KAIKATA adds 11 cards (12 copies) from 5 sellers to your Cardmarket cart.
> - Your whole plan costs about €230.04 with shipping.
> - One card at a time with pauses, about 2 min. Keep this panel open and leave the Cardmarket tab alone.
> - It stops if a card is sold or dearer, or if a page looks different. You can stop it any time.
> - It never checks out and never pays.
>
> Only go on if you want to buy these cards. Cardmarket may suspend accounts that fill carts without buying, and tools like KAIKATA are used at your own risk.
> [Not now] [Add 11 cards]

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
