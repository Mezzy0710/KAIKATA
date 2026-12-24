# 00 Live test: does Cardmarket accept a press by a script?

By hand in Chrome, about five minutes. No Claude session needed. It changes the real cart by one card of at most €2 and removes it again. It never buys.

1. Start with an **empty Cardmarket cart**. Open any seller's Singles page that shows a cheap card.
2. Open the console: `Cmd + Option + J`.
3. Copy all of `live-test.js`, paste it, press Enter. If Chrome refuses, type `allow pasting`, press Enter and paste again.
4. A black box at the bottom right says YES or NO.
5. Open your cart and paste the same text again. It removes that card and says YES or NO.
6. Take a screenshot of the box.

**Optional, with your next Wizard run:** open the result and paste the text there. It unticks one card of a seller and presses that seller's button. Empty the cart by hand afterwards.

| Result | Consequence |
|---|---|
| Add YES, remove YES | Build `06-press.md` as written |
| Add YES, remove NO | 06 adds; removing stays a press of yours on Cardmarket |
| Add NO | Skip 06. 05 opens the right page and marks the card, you press |
| Wizard: unticked card was added too, or not tested | 06 uses the Wizard buttons only for sellers whose cards all stay |

A YES shows that it works technically. It says nothing about whether Cardmarket's rules allow it.
