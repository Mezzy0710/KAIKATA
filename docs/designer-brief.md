# KAIKATA: design brief for the side panel

18 Dec 2026 · for the designer · status of every feature is marked **Built**, **Next** (planned, in the roadmap) or **Later** (idea, not committed)

## 1. The one-paragraph version

KAIKATA is a Chrome side panel that sits beside Cardmarket (the European marketplace for Magic: The Gathering singles) and answers one question: **"Given the cards I want, which sellers should I buy from so the whole order costs the least?"** Cardmarket sells cards from many small sellers, and every seller charges its own shipping and sometimes a trustee fee. Buying 12 cards from 12 sellers can cost more in shipping than in cards. KAIKATA reads the buyer's cart, searches for the cheapest split across sellers, shows the plan in euros, and then marks the Cardmarket cart rows (KEEP / REMOVE) so the buyer can carry it out by hand. KAIKATA never edits the cart or buys anything.

## 2. Who it is for and how it is used

- **Today: one power user** (the project owner), a Commander player who buys 10 to 60 cards per order, often several times a month. Comfortable with Cardmarket's vocabulary; wants speed and trust, not hand-holding.
- **Later: other buyers like them** via the unpacked extension. Do not design for first-time Cardmarket users, but do not use jargon that is not Cardmarket's own.
- **Device and surface:** desktop Chrome (and Edge). The panel is a narrow column next to the Cardmarket page, roughly **320 to 480 px wide**, full height, open for the whole shopping session while the user moves between Cardmarket pages. A second surface, the same app in a full browser tab (and as a website for pasting cart text, including from a phone), must keep working. Design the panel first; the tab is the same layout with more room.
- **Language:** English UI. Money in euros. Cardmarket writes `12,34 €`; KAIKATA's current UI writes `EUR 104.99` on rows and `€` in some copy. Decide one convention.
- **Session shape:** the user is mid-task on Cardmarket. The panel must be glanceable, never a wall of text, and must survive page navigation without losing state.

## 3. Cardmarket vocabulary the design has to carry

| Term | Meaning for the user |
| --- | --- |
| **Cart** | Cardmarket's shopping cart, grouped by seller. Each seller is a separate shipment with its own shipping price. |
| **Seller** | A private or professional seller. Has a country, a chosen shipping method, and a value of cards in this cart. |
| **Shipping method** | Letter, tracked letter or tracked parcel. Price depends on origin country, weight (card count) and order value. Cheaper letters disappear above 25 €. |
| **Trustee service** | A fee (about 0.5 to 1 %) Cardmarket adds on higher-value orders. Part of the estimate. |
| **Wants list** | A saved list of cards the user wants, with details (language, condition, foil, expansion, max price). |
| **Shopping Wizard** | Cardmarket's own optimizer. It sees the whole market; KAIKATA only sees what the user's pages show, so KAIKATA improves on the Wizard result rather than replacing it. |
| **Version "(V.1)"** | Some cards exist as several printings that Cardmarket names with a version suffix. Different products, same name. |
| **Article** | One seller's listing of one card (price, condition, quantity). |

## 4. The core flow (this is what exists today)

Updated 20 Dec 2026 for extension 2.2.0 ("side panel step flow"). In the **side panel** the app is already a guided, step-by-step flow: a panel bar (page-type chip) on top, a 6-dot step bar, and **one open step at a time**. Finished steps collapse to a one-line summary (tap to reopen), upcoming steps are hidden, and each open step has one sticky primary button. The step is derived from state (is a cart loaded, are lists accepted, is there stock, is there a confirmed plan, which page is open), never from tabs. The **app tab and the website** still show the older three-step layout (Import, Review, Optimize) and are unchanged. This 2.2.0 work is a **shell only**: the existing views were moved into the step cards, not redesigned, so the content inside each step is still the dense expert-tool UI. Screenshots (older, before the step flow): `docs/screenshots/side-panel-cart-page.png`, `docs/screenshots/side-panel-review.png`. Visual language: warm paper palette (`--bg-rice #F7F1E6`, `--bg-paper #FFF9EF`, ink `#1C1A17`, red-orange primary button), Geist font, pill badges, rounded cards. Treat it as a starting point, not a constraint.

1. **Cart** **(Built).** Page chip names the page (cart, wants list, Shopping Wizard, seller offers, other). Primary button "Read cart from this page" (enabled only on the cart). Fallback: paste cart text. Summary once done: "Cart · 12 cards · 10 sellers · €336.53".
2. **Lists** **(Built, but this is the review table, not wants-list selection).** One row per card: name, copies wanted (− / + stepper, default 1), status badge (Ready, only N available, reference price verdict), expandable printings with Prefer / Require / Exclude, search, summary pills. Primary button "Continue to seller stock". Choosing which Cardmarket *wants lists* to consider is **not built** (roadmap step 6).
3. **Sync / seller stock** **(Built, minimal).** Shows the existing wants-stock status (what was captured from sellers' "Articles on My Wants List" pages). Primary button "Skip seller stock" or "Continue to the plan". The capture checklist still lives in an overlay on the Cardmarket cart page; capturing from the panel is roadmap step 8.
4. **Plan** **(Built).** Summary strip (**Final Total, Savings, Sellers Used, Item Count**), warnings and notes, "What to buy from each seller" (per seller: country, shipping method and price, trustee fee, subtotal, cards), details and assumptions (collapsed). Primary button "Optimize your cart" / "Re-optimize", then "Confirm plan" (sends it to the Cardmarket cart tab).
5. **Walk** **(Built, basic).** When a confirmed plan has cards to add at a seller and the active tab is that seller's offers page, the panel lists that seller's add rows. A seller without add rows does not open this step. No progress tracking ("done at this seller") yet.
6. **Verify** **(Built).** On the cart page with a current plan: the cut lists ("Remove from this seller: ...") and dropped sellers, with marks on the cart rows. Primary button "Back to cart". The page overlay shows **KEEP**, **REMOVE**, **KEEP n OF m**, **REVIEW** or **?** per row, a live "cuts left" counter and an All / Only removals filter. This overlay lives on Cardmarket's page, not in the panel, but it is part of the same experience and should be styled consistently.

A plan counts as current only if its cart fingerprint matches, it has not expired and its total equals the plan on screen. Otherwise the flow returns to Plan. Reading a different cart restarts the flow.

## 5. Feature inventory

### Built

- Read the cart from Cardmarket in one click; paste fallback (desktop and mobile text).
- Per-card desired quantity, variant preferences, reference prices from Scryfall with a price verdict.
- Optimizer: lowest total across sellers including shipping (by country, weight, value) and trustee fee; results in under a second for 35 cards.
- **Wants-stock flow:** per seller, the user opens that seller's "Articles on My Wants List" page; KAIKATA captures it (paced, cancellable, stops on rate-limit) and shows whether cheaper stock exists. On the cart page a **Wants stock checklist** shows loaded X of Y sellers, links and "Next seller →". After the cart is sent to KAIKATA, an **impact card** says: improved (saves €D, adds N cards, new sellers, removals), nothing better, or no stock loaded (tip).
- Plan marks on the Cardmarket cart (above) and ADD ×N marks on wants-stock pages.
- Panel remembers cart, quantities and choices across navigation and reload.
- "Cardmarket page changed" error instead of partial data when Cardmarket's markup changes.
- Multi-offer fill: one wanted card (e.g. 21 Swamps) bought across several listings.

### Next (in the roadmap, in this order)

| Step | Feature | What the user sees |
| --- | --- | --- |
| 6 | **Wants lists in the panel** | A dropdown of all the user's wants lists (name, card count, "read 2 h ago", Refresh). Opening a wants-list page refreshes it silently. Each card's details (language, condition, foil, amount, max price) drive matching; offers that violate them are never used. Warning if a list is older than 24 h. |
| 6 | **Read the Shopping Wizard result in place** | No copy-paste. KAIKATA reads the Wizard page and uses it as the starting plan, then shows what KAIKATA saved on top of the Wizard. |
| 7 | **Shipping headroom and ranked flags** | Per seller: "+3 cards, +4.20 € before shipping goes up". A ranked list of sellers worth checking, each with the euros at stake ("Seller07: ~€2.10 possible"). No page loads needed. |
| 7 | **Savings vs Wizard** | A visible comparison with the Wizard's own total. This is the proof the tool earns its place. |
| 8 | **Targeted capture run** | One button, "Check flagged sellers": shows page count and estimated time first (default budget 40 pages, ~3 s each), a progress bar, cancel at any time, partial results kept, stops visibly on rate-limit, login or challenge. |
| 9 | **Trend prices** | Cardmarket's daily price guide gives a trend price per product; used for ceilings and to show whether an offer is fair. One user-clicked download per day. |
| 10 | **Pickup cards** | The user marks extra wants lists as "pickup". The optimizer adds optional cards only when the total extra cost (price + added shipping + trustee) stays under the card's ceiling (its max price, or trend + 0.40 € + 12 %). Each seller shows its pickups with price, ceiling and the shipping they added; rejected flagged cards say why. A setting prefers fewer shipments within X €. |

### Later (ideas, not committed)

Seller exclusion list; shipping-table staleness warning; plan history (last 5 plans); language-independent parsing; Firefox support.

## 6. Screens and states to design

Design these as a set, in the panel width, then show the tab layout:

1. **Panel shell:** the step flow exists (page chip, 6-dot step bar, one open step, one-line summaries of finished steps, one sticky primary button; see section 4). Redesign it visually and decide whether six fixed steps still fit once wants-list selection, flags, a budgeted capture run and pickups exist, or whether some steps merge or become optional.
2. **Empty / not on Cardmarket / wrong page:** what the panel says on a non-Cardmarket tab, on a cart page not yet read, on a wants-list page.
3. **Cart read:** loading, success (N sellers, M cards), failure, and **"Cardmarket page changed"** (a trust-critical error; must be unmistakable and must not look like an empty cart).
4. **Wants lists:** dropdown, freshness per list, refresh, stale warning, "required list" vs "pickup list" roles, per-card detail with "no ceiling" and parse-warning states.
5. **Review table:** dense card rows, quantity stepper, variant preferences (prefer / require / exclude), status badges, "N in cart" hint, search.
6. **Result:** summary strip, plan per seller, dropped sellers, warnings, assumptions. Must show the **why**: which cards moved, which sellers disappeared, what the shipping looks like.
7. **Flags and headroom:** ranked list with euros at stake and a clear next action.
8. **Capture run:** pre-run confirmation (pages, time, budget), running (progress, current seller, cancel), finished, aborted (429 / login / challenge), partial.
9. **Impact card:** improved / nothing better / no data, shown after stock is captured.
10. **Pickups:** per-seller pickup list, ceilings, accepted vs rejected, reasons.
11. **Confirm and handoff:** the confirm action, what happens on the Cardmarket page afterwards, and how the user knows it worked.
12. **On-page overlay (content script, on Cardmarket):** cart row marks, the cut counter, the filter, wants-page progress and result card, ADD marks. Cardmarket's CSS is hostile, so this must be compact, high-contrast and robust.

## 7. Information the UI must surface (and the order of importance)

1. The **total in euros** and the **saving** versus what the user would pay now.
2. **What to do next on Cardmarket** (which rows to remove, which to add), since KAIKATA only advises.
3. **How sure we are:** estimates are labelled estimates (trustee fee, unknown shipping country, heavy weight guess). Unresolved items must never look resolved.
4. **Data age:** "read 2 h ago" on wants lists and captured stock, a warning at 24 h.
5. **Cost of acting:** before any Cardmarket page load, say how many pages and how long.
6. The explanation of *why* a card moved or a seller dropped, available on demand, never in the way.

## 8. Principles for the design

- **Money first, explanation second.** Euros are the headline everywhere; reasoning is one tap away.
- **Never silent.** No partial data presented as complete, no stale data presented as fresh, no guess presented as a fact.
- **Calm around Cardmarket.** Everything that loads Cardmarket pages is user-triggered, sequential and cancellable. The UI should make that pacing feel deliberate and safe, not slow.
- **Resumable.** The user navigates away constantly. State survives, and the panel always shows where they are.
- **Dense but scannable.** A 40-card cart is normal. Prefer compact rows, progressive disclosure and good typographic hierarchy over cards-in-cards.
- **Same app, three surfaces.** Panel, tab and website share one layout system and one component set.

## 9. Constraints

- **Vanilla HTML, CSS and JavaScript, no build step, no framework, no new runtime dependencies.** Deliver design as Figma plus tokens (colors, type scale, spacing, radius) that can be written into `styles.css` custom properties. Components should map to plain markup.
- Side panel width is set by the browser and the user; design for 320 px up, and show 480 px and the tab.
- Chrome extension pages cannot load external fonts at will; the bundled font is Geist (variable woff2, OFL). A different typeface must be self-hostable.
- Accessible: keyboard operable, visible focus, contrast AA, state not conveyed by colour alone (the red/green status badges are a known weak spot).
- All user-provided and Cardmarket text is escaped; do not design for rich-text or HTML in names.
- Light theme only today. Say if a dark theme is worth designing now.

## 10. Open design questions for the designer

1. Is the current six-step flow (cart, lists, sync, plan, walk, verify) the right spine once wants-list selection, flags, capture and pickups are added, or should steps merge, become optional, or the panel be sectioned and always-on?
2. How should the panel show "what page am I on" and "what can I do from here" so the primary action is obvious on each of the five page types?
3. How do we show a result that mixes cart cards, wants-stock cards and pickups without confusing the user about what is already in their cart?
4. What is the best way to present a ranked list of sellers with "euros at stake" so the user trusts it and acts on the top item first?
5. How do we make a long-running, rate-limited capture feel safe (progress, cancel, partial result) in a 400 px column?
6. Should the on-page overlay and the panel share one visual system, or should the overlay be deliberately minimal?
7. A fixed currency and number format: `12,34 €` (Cardmarket) vs `EUR 12.34` / `€12.34` (current KAIKATA). Pick one.

## 11. What the designer can use

- Screenshots in `docs/screenshots/` (panel on the cart page, review step, before/after of the result strip).
- Current stylesheet and tokens: `styles.css` (`:root` block), markup: `index.html`.
- Anonymized real data to design with: `tests/fixtures/real-cart-2026-12.txt` (10 sellers, 24 rows, includes the 21-Swamp case), `tests/fixtures/real-cart-2026-09.txt` (23 sellers, 35 cards), and the saved Cardmarket pages in `tests/fixtures/pages-2026-12/` (cart, Wizard results, wants list, seller offers).
- The product backlog with all user stories and acceptance criteria: `docs/overhaul-backlog.md`; sequence and dependencies: `docs/implementation-roadmap.md`.
- To try the real thing: `node scripts/package-extension.mjs`, then load `dist/kaikata-extension/` as an unpacked extension in Chrome.
