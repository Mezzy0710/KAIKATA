# 06 KAIKATA presses Cardmarket's buttons
Model: Opus, because this is the first code that changes the real cart. Branch: `claude/three-step-press`.
**Do not start before the live test (`00-live-test.md`) said YES for adding.** Paste its result here:

> LIVE TEST: add = YES, remove = YES, Wizard = not tested (25 December 2026)

**Built in 3.7.0**, with two changes by the owner on 25 December 2026: one press for the whole plan instead of one per seller, and a question before every run. `spec.md` sections 6 and 7 hold what counts now. The Wizard's buttons (task 5) were left out.

If a value is empty, stop and ask. Build only the parts that worked; the table in `00-live-test.md` says what the others become.

## Context
Read `README.md` in this folder, `spec.md` sections 6 and 7 and the Apply screens of the prototype. The owner allowed changes to the cart on 24 December 2026, with a warning and without any purchase. Page facts, from `tests/fixtures/pages-2026-12/`:
- **Seller page:** each row `#stockRow<idArticle>` has its own form `data-ajax-action="ShoppingCart_Add_AddArticlesFromUserOffers"` with an `amount[<idArticle>]` field that is empty until Cardmarket's script fills it from the row's select. So set the select, send `change`, then click the row's button; do not submit the form directly. Never use `BuyAllForm`.
- **Wizard result:** one form per seller (`data-ajax-callback="AjaxActions.addToShoppingCart"`), with the articles as hidden fields and tick boxes `checkboxArticle[<idArticle>]` outside the form. Another form adds the whole result (`AjaxActions.addAllToShoppingCart`).
- **Cart:** one form `data-ajax-action="ShoppingCart_RemoveArticle"` per article, twice in the page, with `idArticle` and a select `amount-<idArticle>`.
- `docs/ux/three-step-panel/live-test.js` shows working selectors.

## Task
1. Write a pure module `extension/cartforge-cart-press.js` that, from a page and one planned row, returns either what to press or the reason why not: not found, dearer, other condition, too few copies, page not understood.
2. Write a content script `extension/cart-press-content.js` that receives one group from the panel. Before each press it reads the confirmed plan and the consent from storage itself and checks the row against them. The message alone must never be enough.
3. Show the warning of spec section 6. Save the consent with the plan's session id. A changed plan has a new id, so the warning returns.
4. Adding: open the filtered page, check, press, wait for the proof of `cartforge-additions.js`, pause 2 to 4 seconds, next card of the same seller.
5. Wizard: press a seller's button only when its form holds exactly the planned articles and copies, after unticking if the live test showed that this works. Everything else goes through the seller's page. Never add an article the plan does not keep.
6. Removing: only when all new cards are in, only rows the existing matching marks REMOVE or "KEEP n OF m", never one marked "?" or REVIEW. Read the cart again after each one.
7. Card states and Stop as in the prototype. "Add" replaces "Show" from prompt 05. If a press shows no proof after 15 seconds, stop, keep the row marked and let the user press.
8. Replace the old promise "never changes your cart" in `README.md`, `src/panel-home.mjs`, `extension/wants-page.js`, `docs/overhaul-backlog.md`, `docs/designer-brief.md` and `CLAUDE.md` with the new rule.

## Constraints
- All seven rules of spec section 7. No `fetch` for changes, no script in the page's own world, no new permission.
- The new script never matches checkout pages, and no address the panel opens contains "Checkout".
- Two panels or a double press never lead to two presses: one lock with a heartbeat, as in `extension/stock-sync-content.js`. A press without proof is never repeated by itself, also not after a reload.
- All rules in `README.md`.

## Files
New `extension/cartforge-cart-press.js`, new `extension/cart-press-content.js`, `extension/manifest.json` (content scripts only), `extension/wants-page.js`, `src/host.mjs`, `src/panel-step-apply.mjs`, `src/panel-step-views.mjs`, `src/panel-flow.mjs`, `scripts/package-extension.mjs` if it lists files, the texts above, tests.

## Acceptance Criteria
- Without consent, with the consent of another plan, or with a message for an article outside the plan, nothing is pressed.
- A dearer offer, another condition, a missing row, a login page, a challenge and HTTP 429 lead to no press and a clear reason.
- From a cart and from a Wizard result the test pages end with exactly the planned cart.
- Closing the panel or pressing Stop ends the work after the current card.

## Tests
- New `tests/cart-press.mjs`: the pure decision on the real December fixtures, one test per reason; consent, lock, double press, lost proof.
- `tests/extension-manifest.mjs`: every content script that can press excludes checkout pages in every language and host pattern.
- `scripts/panel-e2e.cjs`: test pages that count the presses, for both ways, a sold card and Stop.
- Afterwards the owner tries it live with one cheap card before a real order. Write those steps into the pull request.
