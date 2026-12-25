# KAIKATA side panel: best-practice design spec

> Replaced on 24 Dec 2026 by the three-step design in `three-step-panel/` (`spec.md` and its prototype). Kept for the reasoning behind tokens and tone.

21 Dec 2026 · for Kevin, then Codex (C4/C9) · prototype: `ux/kaikata-side-panel-prototype.html` (open in a browser; the dark bar on top switches panel width and the simulated Cardmarket tab)

## 1. The decisions in one screen

1. **Stepper = counter + title + subline, segment bar below, detail on hover and focus.** "Cart Optimizer · Step 4 of 6", then "Buying plan" with a one-line subline "Check the cheapest split, then confirm it". Six thin bars with 12 px labels underneath (✓ for done). Hovering or focusing a bar, or the ⓘ next to the title, shows the long explanation. This is exactly your wish, and it is the pattern Baymard recommends for narrow layouts ("Step X of Y" text plus named steps).
2. **Only the current step's content is on screen.** No accordion of all six steps (that is what PR 101 does). Clicking a finished segment opens it read-only with a "Back to …" bar. With a current confirmed plan, the bar also offers "Change and re-plan"; it asks before clearing the shared plan and add progress, then opens that step editable and keeps the cart. One step, one question, one primary button.
3. **Footer = Back + one primary button.** From step 2 on, an outline **‹ Back** sits left of the primary and returns to the previous non-skipped step, editable while no current confirmed plan exists and read-only otherwise (the header's ⌂ goes to Home, so the two never mean the same thing). The primary is brand vermilion, named after where it leads ("Continue to seller stock", "Confirm plan"), never "Next". If it is disabled, a 12 px line under it says why.
4. **Home = three noun tiles.** Cart Optimizer, Watchlist, Price Guide (Coming later). Each tile: icon, name, one-line purpose, one live status line ("Step 3 of 6 · Seller stock", "1 price hit · 3 watches"). The tile that fits the open Cardmarket page gets a "Fits this page" badge and a vermilion outline.
5. **shadcn/ui structure, KAIKATA colors.** shadcn token names and component variants (button default/outline/ghost, badge, card, alert, accordion, tooltip, progress), rebuilt as plain CSS. Base colors: shadcn's warm *stone* neutrals instead of cold zinc, so the paper and vermilion brand still fit. Primary = `#C23F22` (5.2:1 on white). The logo's `#D84A2B` is never used for text or buttons, because white on it is 4.3:1 and fails AA.
6. **Smaller and calmer.** 14 px body, 12 px minimum, 16 px step title, 36 px buttons, 8–12 px radius. Your screenshot shows about 48 px pill buttons, 16 px+ labels, a 6-chip step row and a lot of padding, which is why it felt "way too large".
7. **Status is always icon + word + color.** Green ✓ Ready / Done / In cart, amber ⚠ Needs a look / Estimate, red ✕ Dropped / REMOVE, blue ⓘ Estimate / info. Never color alone (you asked for more color to tell OK from not OK; this adds it without failing color-blind users).
8. **Details live behind a labelled disclosure, never behind a bare arrow.** Each collapsible row says "Show ⌄" / "Hide ⌃" on the right, with a count ("2 to review", "10"). You did not see the old ▸ arrow on the left.

### Editing and clearing a plan (A1–A3, A5–A7 follow-up)

- Before confirmation, Back and the Part C "Adjust quantities or printings" action use `openPanelStepForEditing(step = 'lists')` from `panel-flow.mjs`. It dispatches `reopen` with the additive `editable` flag when `isPlanCurrent` is false. Continuing releases that override and derives the flow normally; existing quantity/printing handlers decide whether optimization is stale.
- Segments remain read-only views. A current confirmed plan always locks a reopened step, including an override created before a confirmation arrived. "Change and re-plan" requests the inline confirmation below, removes `cartforgeConfirmedPlanV3` and `cartforgeAddProgressV1`, clears saved panel state, then saves the retained cart and opens the requested step editable.
- "Start new cart" asks when either shared plan or add progress is present. The inline `role="alertdialog"` receives focus and reads: **Clear the plan for this cart? The marks on Cardmarket disappear.** Its buttons are **Clear plan** (destructive) and **Keep**. Escape means Keep; cancelling returns focus to the trigger and changes nothing. No native confirm/alert. Without either stored value, reset clears directly and toasts **Old plan cleared**.
- Editable reopening is transient UI state. Closing it, a primary action, changing page type, or a new cart clears the flag. Existing saved `openStep` values still restore as read-only views; no storage schema or wire-key changes.
- The panel context includes distinct cards and all cart copies, e.g. **Cart · 12 cards · 30 copies · 10 sellers · €336.53 · Read today**. Shared `stepSummary` output stays unchanged.
- Panel body transitions are disabled to prevent the legacy background flash. Disabled Home tiles have no chevron.

## 2. What the live test asked for (and where it lands)

| Your finding | Tag | Answer in this design |
| --- | --- | --- |
| No clear progress bar; "2/6 Lists" meant nothing | D1 | Counter + named title + subline + labelled segment bar (decision 1) |
| Font, buttons, assets far too large; want clean, minimal, expandable | D7 | Type scale and sizes in §5.2; one step on screen; disclosures with counts |
| Wants rows: good content, bad display; expand arrow not found | D2 | Compact rows: quantity pill, name, chips for condition / language / printing; unknown values as amber chips; "Show/Hide" on the right |
| Panel changing with the page is cool but may confuse new users | D2 | Keep it, but say it: a short toast "Cardmarket tab: Wants list. The panel updated", plus the page chip in the header |
| Want a second (pickup) list | D2 | Visible slot "Add a pickup list · Coming later" so the feature is discoverable; ships with roadmap step 10 |
| Seller stock: did not understand how to load it, previously one button | D3 | One button "Check seller stock" with a pre-run card (6 sellers · 14 pages max · ~45 s), live progress per seller, Cancel keeps results (needs PR 98 / Step 8) |
| After stock: highlight sellers with extra stock, "you can save money here", prepare the plan, option to adjust | D4 | Result screen: green "You can probably save about €12.40", sellers ranked by euros with "+3 cards", primary "Prepare buying plan", secondary "Adjust quantities or printings" |
| Could not clear the old plan | D10 | "Start new cart" link in the optimizer header on every step |
| Usually starts from the Wizard | D10 | Cart step offers both starts, Wizard first, and enables the one that is open in the tab |
| Product ID impossible to find; printing usually does not matter | D8 | Watch form searches by card name; "Any printing" is the default; condition and language are dropdowns |
| Price guide: unclear what it is; want an age indicator | D9 | Row "Daily prices · Cardmarket price guide · loaded yesterday" with ✓ Current / ⏱ Old badge and a refresh icon whose tooltip says what it downloads and why |
| Feature tiles with noun names, shadcn | close | Home tiles (decision 4), tokens (decision 5) |
| More bold words and color | D11 | Bold only on the fact that matters per sentence; semantic colors in §5.3 |

## 3. Patterns found, with sources

**Research limit, said plainly:** Mobbin refused every call ("Mobbin MCP requires a paid plan"), so there are no screens from shipped apps in this report. I used published design-system guidance and UX research instead, and I did not inspect Keepa or Honey screens; anything I say about them is general knowledge, not checked for this report.

| Pattern | Source | What we take |
| --- | --- | --- |
| Show all steps, highlight the current one, say how many; label steps descriptively; name the Next button after its destination; allow exit and resume | [NN/g, Wizards](https://www.nngroup.com/articles/wizards/) | Counter + named steps; destination-named primary buttons; state survives navigation (already true in 2.2+) |
| "Step X of Y" text for narrow layouts; match the real process; earlier steps clickable and returning with data intact; never color alone | [Baymard, Progress indicators](https://baymard.com/blog/progress-indicator-ui-ux) | Text counter + clickable done segments + ✓ marks + word labels |
| Step labels of 1–2 words; helper text for "optional" or errors; truncate with a tooltip; states: completed, current, not started, error, disabled | [Carbon, Progress indicator](https://carbondesignsystem.com/components/progress-indicator/usage/) | One-word segment labels (Cart, Lists, Stock, Plan, Add, Check); "Optional" in the Stock tooltip; skipped shown as a dashed bar |
| Titles 1–3 words, short descriptions without full stops; a popover on the step title when there is no room for a description; compact variant for tight spaces | [PatternFly, Progress stepper](https://patternfly.org/components/progress-stepper/design-guidelines) | ⓘ popover next to the step title; subline without a full stop |
| Status tags as short sentence-case text; "Completed" in plain text, incomplete things stand out | [GOV.UK, Task list](https://design-system.service.gov.uk/components/task-list) | Badges in sentence case; the thing that needs action (amber, red) is the loudest element |
| Hover/focus content must be dismissible (Esc), hoverable and persistent | [WCAG 1.4.13](https://www.w3.org/WAI/WCAG21/Understanding/content-on-hover-or-focus) | Tooltip opens on hover and keyboard focus, stays while the pointer is on it, Esc closes it; never holds information needed to finish the step |
| Side panel content should serve the single purpose and the current page; match the extension's logo, colors and fonts; teach the panel inside the extension | [Chrome, Side Panel API launch](https://developer.chrome.com/blog/extension-side-panel-launch) | Page chip + "Fits this page" tile; brand wordmark in the header; empty states that say what to open |
| shadcn token set (background, foreground, card, muted, accent, border, input, ring, primary, destructive, radius) | [shadcn/ui, Theming](https://ui.shadcn.com/docs/theming) | Same names in `:root`, stone values, brand primary |

## 4. Decisions and why

**4.1 Horizontal segments, not a vertical step list.** Carbon prefers vertical steppers because they read easier, but a vertical list of six steps takes 300+ px in a 390 px tall-and-narrow panel before any content. The segment bar takes 40 px and still names every step. The cost: step names must stay one short word. That is why "Seller walk" becomes **Add** and "Verify" becomes **Check**: the old words were internal jargon anyway.

**4.2 No accordion of all steps (rejects PR 101's layout).** An accordion repeats the stepper and pushes the current step's content down the screen. Finished steps are one click away on the bar instead, which also follows Baymard's "earlier steps clickable".

**4.3 Long explanations on hover and focus, never required.** Your wish, with one guard: the subline and the primary button must be enough to act. The tooltip explains *why* (e.g. what "Seller stock" does and how long it takes). This keeps WCAG 1.4.13 and works with the keyboard (Tab to a segment, arrow keys move between segments).

**4.4 Ask before loading pages, show the cost.** The Stock step shows sellers, maximum pages and time before the one button, and Cancel during the run keeps what was found. This is the approved Step 8 one-click check and the "never silent / calm around Cardmarket" principles from the designer brief.

**4.5 Savings only at plan level, always with a confidence badge.** The plan's hero shows the delivered total, "Save €12.40 vs €336.53 now" and a badge: **✓ Confirmed** (only after the user confirmed the plan, and every cost was read from Cardmarket; no badge before that), **ⓘ Estimate** (some shipping or trustee estimated; tooltip says which), or the saving is hidden and a **⚠ Needs review** badge says why. The Stock step may show "about €12.40" as a first estimate and labels it so.

**4.6 One sentence tells you what the plan means.** "Buy from 8 sellers: add 5 cards at 2 sellers, remove 6, and drop 2 sellers." Then a list of only the sellers that change, unchanged sellers folded into one line. That answers D5 ("what is this plan telling you to do?").

**4.7 The brand stays, the noise goes.** Vermilion is reserved for the one primary action per screen, the current step's bar, and the "Fits this page" hint. Everything else is stone neutrals plus semantic status colors. Your wordmark and K tile sit in the header at 24 px.

**4.8 Money format.** `€324.13` everywhere in the panel (one currency symbol, dot decimal, tabular numbers). Cardmarket's own `324,13 €` appears only in quoted Cardmarket text. This closes open question 7 of the designer brief; change it in one place if you prefer the Cardmarket style.

## 5. Component rules (for Codex)

### 5.1 Tokens (`:root`, plain CSS)

| Token | Value | Use |
| --- | --- | --- |
| `--background` | `#FAF9F7` | Panel background |
| `--card` | `#FFFFFF` | Cards, lists, header, footer |
| `--foreground` | `#1C1917` | Text, done segments |
| `--muted` / `--accent` | `#F5F5F4` / `#F0EEEB` | Chips, quantity pills, hovers |
| `--muted-foreground` | `#6B645D` | Secondary text (≥4.5:1 on white) |
| `--border` / `--input` | `#E7E5E4` / `#D6D3D1` | Hairlines / field and outline-button borders |
| `--primary` / hover | `#C23F22` / `#A93519` | The one primary button, current segment |
| `--brand` | `#D84A2B` | Logo only |
| `--success` | `#15803D` + soft `#ECF7EF` | Done, in cart, savings, fresh |
| `--warning` | `#B45309` + soft `#FDF4E7` | Needs a look, old data, unknown values |
| `--destructive` | `#B91C1C` + soft `#FDEEEE` | Remove, dropped, errors |
| `--info` | `#1D4ED8` + soft `#EEF3FD` | Estimate, how-to hints |
| `--radius` / `--radius-lg` | 8 px / 12 px | Buttons, inputs / cards, lists |


**Chosen default (Kevin, 21 Dec): shadcn Neutral base + Vermilion accent, with a light/dark switch** (moon/sun icon in the header; follows the system setting until the user picks, then remembered). **Themes (added 21 Dec, 23:20).** The prototype bar now switches the whole scheme: base palette (Stone, shadcn Neutral, Zinc, Slate, Paper = current KAIKATA), accent (Vermilion, none = shadcn black, Blue, Violet, Green, Rose) and Light/Dark. Each theme sets only the base values; hover, soft backgrounds, badge borders and the done-step gray are derived with `color-mix()`, so a new theme is about 12 lines of CSS. All light accents pass 4.5:1 with white text; dark accents use dark text. Screenshot: `screens/5-theme-options.png`.

### 5.2 Type and size

Body 14 px · secondary 13 px · minimum 12 px, chips included · step title 16 px semibold · home title 20 px · plan total 28 px · numbers use `font-variant-numeric: tabular-nums`. Buttons 36 px tall (30 px small), 14 px horizontal padding. Panel padding 16 px. Geist stays the font.

### 5.3 Status vocabulary (fixed words)

| State | Badge | Where |
| --- | --- | --- |
| Done, ready, fresh, in cart | ✓ green | Steps, wants rows, list freshness, Add step |
| Needs a look, old, unknown | ⚠ / ⏱ amber | Wants rows, price guide > 2 days, wants list > 24 h |
| Remove, dropped, error | ✕ / − red | Plan, Check step, page-changed error |
| Estimate, hint | ⓘ blue | Plan saving, instructions on Cardmarket |
| Not started, coming later, paused | muted grey | Pickup slot, Price Guide tile, paused watch |

### 5.4 Stepper

Markup: `<ol>` of six `<button class="seg">`, each with `aria-label="Step 4 of 6: Buying plan, current step"`, `aria-current="step"` on the current one, `aria-disabled` on upcoming ones. Bar colors: done = foreground, current = primary, upcoming = border, skipped = dashed, viewing a done step = foreground with a ring. Label: ✓ + word for done, bold word for current. Arrow keys move focus. Tooltip text = step title, status, one or two sentences. The `deriveStep()` logic in `src/panel-steps.mjs` stays the source of truth; only the rendering changes. Rename display labels only (`STEP_LABELS`), keep the ids.

### 5.5 Feature tile

Full-width button, 40 px icon square, name (noun) + optional badge, one-line description, one status line. States: default, hover (shadow), suggested (vermilion outline + "Fits this page"), disabled (`aria-disabled`, flat, "Coming later"). Use a one-column list, not a 2×2 grid: at 360 px a grid leaves no room for the status line.

### 5.6 Rows, disclosures, footer

- **Row:** `[leading: country code, quantity pill or action icon] [name + meta line] [trailing: price or badge]`, 10 px vertical padding, hairline between rows. A row that needs action gets a 3 px amber left edge plus its reason in amber text.
- **Disclosure:** native `<details>`; summary = label, count, "Show ⌄ / Hide ⌃". Open by default only when something inside needs action.
- **Footer:** sticky, white, hairline top; primary full width; optional ghost secondary under it; optional 12 px note ("Confirming puts ADD and REMOVE marks on Cardmarket. Nothing is bought.").
- **Alerts:** one per screen at most, at the top of the step, icon + bold first clause + plain rest.
- **Toast:** only for "something changed that you did not click" (tab changed, run stopped, plan confirmed). 2.6 s, `role="status"`.

## 6. Screens

| Screen | Shows | Primary | Notes |
| --- | --- | --- | --- |
| Home | "What do you want to do?", "You are on: Cart", 3 tiles | (tile click) | Footer line: KAIKATA only advises |
| 1 Cart, empty | Two starts: Shopping Wizard result (first), Cardmarket cart; the open one is marked ✓ Open, the other has "Open ↗" | Read this cart / Read this Wizard result | Disabled with reason on other pages |
| 1 Cart, read | ✓ "Cart read. All 10 seller blocks and 30 cards matched the page", 3 stats, sellers behind "Show" | Use this cart → | Answers D1: a confirm step, seller list on demand |
| 2 Wants list, unread | List name from the cart's seller links, "Open wants list on Cardmarket", pickup slot, "Continue without a wants list" | Read wants list | Disabled until the wants list tab is open |
| 2 Wants list, read | List card with ✓ Fresh, amber alert "2 cards need a look", rows with chips, Accept per row | Continue to seller stock → | Blocked until reviewed (existing override rule) |
| 3 Stock, ready | Pre-run card: sellers, pages max, time; why 4 sellers are left out | ▶ Check seller stock · ghost "Skip, plan with the cart only" | Needs Step 8 (PR 98) |
| 3 Stock, running | "Checking Seller01 · 2 of 6", progress bar, per-seller status | Cancel | Results kept on cancel or stop (429, login, challenge) |
| 3 Stock, done | Green "You can probably save about €12.40", sellers ranked by saving; column header "Saving on your total ⓘ"; each row "−€6.80" with "Move 3 cards here (€25.26), same shipping" so the saving is never confused with the cards' price. **Wording rule (Kevin, 21 Dec):** never say "cheaper copies"; a saving can come from a dearer card that lets another seller drop out. Headline "Stock at N of M sellers lowers your total"; each row names its reason: same shipping / fits in the same letter / "€0.80 dearer, but Seller10 and its shipping drop out". **Build note:** the plan-level saving exists (`src/candidate-impact.mjs`); per-seller savings and reasons are new: run the optimizer once per seller with only that seller's stock (6 × ~70 ms) and diff the plans. Per-seller savings do not add up exactly to the plan saving; the headline uses the full plan run | Prepare buying plan → · ghost "Adjust quantities or printings" | Answers D4 |
| 4 Plan | Total €324.13, "Save €12.40 vs €336.53 now" + ⓘ Estimate, the one sentence, changed sellers (+3 / −1 / ✕ Dropped) expandable, "4 sellers unchanged", "How this was calculated" | Confirm plan → | Incomplete plans: total shown, saving hidden, ⚠ badge, button disabled with reason |
| 5 Add | "Seller 1 of 2", "3 of 5 copies in cart" + bar, seller card with ADD ×N / ✓ In cart ×N, how-to alert when the seller page is open, "Open Seller04's page" when not | Next seller: Seller07 → / Done adding, check my cart → | Answers D6: progress header and next-seller link. Outline until the seller is done, then primary |
| 6 Check | "4 of 5 removals left" + green bar, groups per seller with ✕ Drop seller, rows REMOVE → ✓ Removed | Read cart again | Answers D7: marks on the cart and the list in the panel. Replaces "Send plan again" |
| 6 Done | "Your cart matches the plan · €324.13 from 8 sellers · €12.40 saved (estimate)", "Check out on Cardmarket as usual" | Done | Home tile then shows "Plan done · €12.40 saved" |
| Watchlist | Daily prices row with freshness badge and refresh; watches as disclosures (Price hit / Watching / Paused), hit opens by default with lowest offer, trend and where | + New watch | Watch button on Cardmarket pages prefills |
| New watch | Card name search, Printing: Any printing (default) / One printing, condition at least, language and foil dropdowns, price per card | Save watch | No product ID field |

## 7. Codex prototype v2 (PR 101): what to keep

PR 101 is a solid shadcn translation and gets several things right. Verdict: **use it as a parts bin, not as the layout.**

Keep:
- The feature tile anatomy (icon square, noun title, description, status line) and its one-column list.
- The token approach (shadcn names, 14/12 type, 36/32 px buttons, 8/12 px radius) and the success / warning / danger badge variants with icons.
- "Price guide · Last loaded … · Stale · 1 day" row in the Watchlist, and "Any printing" as the default.
- The footer line "KAIKATA never changes the cart or places an order".

Drop or change:
- **All six steps stacked as an accordion.** It is the old step shell restyled, not the stepper you asked for; the current step starts halfway down the screen.
- **Three controls above the steps** (Cart / Wizard tabs, Resume plan, Start new plan) plus an explanatory grey box. Source choice belongs inside step 1; "Start new cart" is one link.
- **Contradictory demo states on one screen:** a "High confidence" badge next to buttons "Savings suppressed" and "Needs review"; "Stock" shows number 3 but status Done.
- **Pure zinc palette:** loses the brand. Use stone neutrals + vermilion primary.
- **"FEATURE" eyebrows** and step names "Walk" / "Verify".

## 8. Where I push back or need your call

1. **WhatsApp or email alerts need a server.** KAIKATA is client-only with no backend, and that is a deliberate design choice (privacy, no hosting). Chrome notifications from the extension work without one. Options later: a tiny relay you host, or a mail-to link. I kept "panel + Chrome notification" in the prototype. Worth a separate decision, not a UI detail.
2. **The Stock step depends on PR 98 (Step 8).** The screen promises one click. If Step 8 slips, the old per-seller walk must not hide behind the same button; show "Open each seller's page" honestly instead.
3. **Tooltips are not where instructions live.** You asked for detail on hover; I did that, but only for "why" text. If a new user must read a tooltip to proceed, the subline or button is wrong.
4. **Unverified:** this has not been tried by anyone but you, and you are the expert user. The test script's D-tags are the yardstick: when the build lands, rerun steps 1–4 of the live test and compare Clarity scores (you gave 5, 2, 1 for Cart, Lists, Stock).

## 9. Handoff for Codex (C4/C9)

Build order: tokens and base components → stepper (rendering only; keep `deriveStep`) → home tiles → steps 1, 2, 4, 6 restyled with existing data → step 3 when PR 98 lands → step 5 with progress header → Watchlist. Acceptance: matches this spec at 360 and 420 px; every status has icon + text; tooltip opens on focus and closes on Esc; no text under 12 px; `scripts/dom-snapshot.cjs` regions for the tab and website unchanged (panel only); all tests pass.
