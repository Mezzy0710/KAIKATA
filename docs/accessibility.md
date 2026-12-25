# Side panel accessibility (WCAG 2.1 AA)

Audit of 25 December 2026, from the code. Checked with Node tests and once in a simulated page (jsdom). **No browser and no screen reader was used**, so section 3 is still open. Only the side panel was checked, not the marks KAIKATA draws on Cardmarket's own pages.

## 1. Contrast

Text needs 4.5:1; the shape of a control, a progress bar and the focus ring need 3:1.

| Pair | Light | Dark | Needed | Result |
|---|---|---|---|---|
| Text on card | 19.80 | 17.18 | 4.5 | passes |
| Gray text on card / on an opened row | 5.57 / 5.11 | 7.11 / 6.00 | 4.5 | passes |
| Accent button (`#C23F22` light, `#F0623F` dark) with its label | 5.21 | 6.15 | 4.5 | passes |
| Accent as a line or bar on card | 5.21 | 5.57 | 3 | passes |
| Green, orange and red marks, lowest value | 5.02 | 6.29 | 4.5 | passes |
| Condition pills, lowest value (PO) | 4.63 | 4.63 | 4.5 | passes |
| Focus ring on card | 6.70 | 8.27 | 3 | passes |
| **Border of input fields and lists, before** (`#D4D4D4`, `#404040`) | **1.48** | **1.73** | 3 | **failed** |
| Border of input fields and lists, now (`#8A8A8A`, `#737373`) | 3.45 | 3.78 | 3 | passes |

The new border is a token of its own, `--field`. The approved `--input` stays for buttons and dividing lines, which need no contrast because their text identifies them. The tests compute the figures from `styles.css`.

## 2. Fixed

| What was wrong | WCAG | Now |
|---|---|---|
| Field borders were too faint | 1.4.11 | `--field`, see above |
| The focus ring was cut off on rows that fill their box (Watchlist, folds, search results) | 2.4.7 | drawn inside the row |
| The keyboard lost its place when a screen was drawn again: always on rows that open, and when the pressed button went away or was disabled for a moment | 2.4.3 | `mountView` puts it back on the same control, otherwise on the next one |
| Home was built anew with every update, so a focused tile lost the focus | 2.4.3 | only when it says something new |
| Opening a screen left the focus on a hidden button | 2.4.3 | the new screen's heading gets it; Back returns to the card or button it came from |
| The message with "Undo" went away after 6 seconds in any case | 2.2.1 | it waits while the pointer or the keyboard is on it |
| Errors and notes were put into the page together with their live role (often not read) and read again with every redraw | 4.1.3 | two permanent regions; each text is said once |
| The whole Watchlist was one live region | 4.1.3 | removed |
| Not announced: reading, preparing, the finished plan, another number of shipments, cards done in Apply, a new step, number of search hits | 4.1.3 | announced |
| The optimizer had no heading; list titles were plain text | 1.3.1 | headings |
| "€213.63, 8, €2.79 saved, shipments" was the reading order of the key numbers | 1.3.2 | each number, then its words; the look is the same |
| Links that only say "Open" | 2.4.4 | name what they open and that it is a new tab |
| Condition buttons: the visible "EX" was not in the name | 2.5.3 | "EX for Sol Ring: Excellent or better" |
| Cameras were called "Show Sol Ring", like the button that opens the seller's page | 2.4.6 | "Show picture of Sol Ring" |
| The loading bar of the price history had no role or value | 4.1.2 | progress bar with a value |

## 3. Needs a real browser

About 20 minutes with the keyboard and VoiceOver (Cmd + F5), once in light and once in dark.

1. **Whole order by keyboard only:** Cart, Plan, Apply, a swap and its Undo, "Start over", a watch from start to end. Is the ring always visible, also under the sticky header and above the sticky footer? If a control hides there, `scroll-padding` on the page is the likely fix.
2. **VoiceOver speech:** are the announcements read, once and not too often? The most likely place for too much is the seller check, which speaks at every seller.
3. **Controls inside a row that opens:** in the Watchlist the camera and the card link sit inside the row's own button. Some screen readers hide such controls.
4. **Card picture on hover (1.4.13):** the pointer cannot move onto the picture without closing it. Clicking the camera keeps it open and Escape closes it. Making it hoverable changes how it feels, so it should be tried first.
5. **Explanations (tooltips):** is the text read when a control with a dotted underline gets the focus? The page name in the header and "estimate" can be focused but are no buttons.
6. **Zoom 200 % and 320 px width (1.4.4, 1.4.10):** seller rows and the seven condition buttons have fixed columns and may cut off text. Long card names end in "…"; the full name is only in a mouse tooltip.
7. **Tables:** shipping and total per seller are read with their words, but not as a table. Is that good enough by ear?
8. **Shipping form for an unknown country:** it is drawn anew after "Apply & Recalculate", which moves the focus. PR 138 rewrites this form, so it was left alone.

## 4. Rules for new screens

- Never put `role="status"`, `role="alert"` or `aria-live` on something that is drawn. `alertBox` in a `mountView` is announced by itself; anywhere else call `announce()` (`src/panel-a11y.mjs`).
- One line that sums up a screen: `announceSummary(root, words)`.
- Every button in a `mountView` gets a `key`, so the focus finds it again.
- A new screen has a heading with `data-screen`; call `focusHeading()` when the user opens it.
- A button that stays in the page and is disabled for a while: `setDisabled()`.
