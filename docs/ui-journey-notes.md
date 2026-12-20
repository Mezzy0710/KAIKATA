# UI/UX overhaul: owner's notes, parked until the features exist

18 Dec 2026 · owner: Kevin Sula · status: **parked on purpose**. The UI/UX pass is roadmap step 13 and starts only after the features it has to present exist (step 10 at the latest). Read this file, `docs/designer-brief.md` and `docs/screenshots/figma-first-draft-2026-12.webp` before starting it.

## What the owner wants (verbatim intent)

The current panel feels like an expert tool. It needs a **guided flow**:

1. KAIKATA starts as a more or less **empty pane** that says what to do when no Shopping Wizard has been run yet.
2. The user can tell KAIKATA **which wants lists to consider** (how to load and select them was left open).
3. After the user has run the Wizard on Cardmarket and put the cards into the cart, KAIKATA shows that the **current data loaded successfully** and that **fetching can now start**; the user approves it.
4. Once everything is loaded and extra cards from sellers are identified, the user goes through **the sellers one by one, and the panel changes dynamically with the seller**: it shows which cards to add (and remove) at this seller.

## What a first Figma draft taught us

The draft (`docs/screenshots/figma-first-draft-2026-12.webp`, generated from a 2,000-character prompt) is a dump of every feature as a screen. Do not reuse its structure:

- It keeps a three-tab Import / Review / Result stepper on top. The panel should pick the phase from state, not from tabs.
- A "landed cost" hero card on the first screen is marketing, not guidance.
- Too many numbers, chips and labels per screen. One question and one primary action per screen; shipping math, trustee fees and estimates go behind "why".
- The seller-by-seller walk is where the user spends their time. It must be the centerpiece, not one frame of eleven.
- Keep from the draft: the token set (it matches `styles.css`), the capture-run pre-approval card ("14 pages, ~45 s"), the "page changed" error, and the on-page overlay table.

Process rule: design the journey first as a state table (below), then run Figma **one phase per prompt**, not one prompt for everything.

## Proposed journey (state table, to refine in step 13)

Status: **Built** = exists in `main`; **Next** = a roadmap step; the panel must derive the phase from state, not from tabs.

| Phase | Panel shows | Primary action | Trigger to next | Status |
| --- | --- | --- | --- | --- |
| 0 Start | What to do: run the Shopping Wizard on your wants list, add the result to the cart | "Open the Shopping Wizard" | Cart page opened, or Wizard result page opened | Page-type chip built; guidance copy new |
| 1 Lists | The list the cart came from is ticked; other lists optional | "Continue" | Selection confirmed | Next (step 6); the cart's list id is already read from each seller's wants link |
| 2 Cart loaded | "10 sellers, 24 cards loaded 2 min ago" | "Check sellers' stock (14 pages, about 45 s)" | User approves | Cart read built; flags and budget are steps 7-8 |
| 3 Fetching | Progress, current seller, Cancel; partial results kept | "Cancel" | Done, cancelled, or stopped (429, login, challenge) | Walker built; budgeted run is step 8 |
| 4 Seller walk | One seller at a time: cards to add, cards to remove, euros at stake | "Next seller" | All sellers visited | Cart-only version possible now; pickups need step 10 |
| 5 Done | Marks are on the cart, total and savings | "Back to cart" | | Built (row marks, cut counter) |

Feasibility notes for the dynamic seller view: the panel already knows the active tab's URL and a seller-offers URL contains the seller name (`/Users/<seller>/Offers/Singles`), so the panel can match it to the plan. KAIKATA never edits the cart, so the user still clicks each Add; the page overlay shows ADD marks (exists on wants pages).

## Open questions for step 13

1. **Choosing wants lists.** List names and ids can be read from any wants-list page (its Move/Copy dropdowns); card counts need the wants overview page. Default the required list to the id found in the cart's seller wants links. Pickup lists are an optional later step, not part of first use.
2. **Does the panel move the tab?** Today it never navigates Cardmarket; "Next seller" is a link the user clicks. Navigating for the user needs the `tabs` permission or a content-script route. Decide deliberately.
3. **What does the seller walk show before step 10 exists?** Cart changes and cheaper wants stock only, or wait for pickups.
4. One currency format across the UI (`12,34 €` vs `EUR 12.34`).
5. Dark theme: yes or no.
