# Cheaper cards that do the same job

Shown when a card is opened in the Price Guide ("Is there a cheaper card like it?"). The list is `src/cheaper-cards-list.mjs`; `src/cheaper-cards.mjs` is pure and belongs to no screen, so other parts of KAIKATA can ask it too.

## Why a list and not a formula
On 28 Dec 2026 a formula (same tags and similar rules text) was tried on 37 of the cards. Its first suggestion was acceptable for 17 of them, by Claude's own judgment, and a high score did not mean a good suggestion. So a formula only collects candidates, and each card is read.

## What was checked
The 406 cards that cost €10 or more and were among the 3,000 most played in Commander on 28 Dec 2026: 226 have one or two cheaper cards, 180 have none that comes close. Claude read the cards and their candidates. The picks are judgments, not measurements.

## Rules for an entry
- Legal in Commander, and its colors fit into every deck that can play the expensive card. Exception: a colorless card may name a colored one if the sentence says which decks can use it and the third value names those colors.
- At most half the price. KAIKATA checks this again with today's prices and leaves out what has become too dear.
- One sentence that says what the cheaper card does worse, checked against the text of both cards. If it does nothing worse, say so. If only the cheaper one is on the Game Changers list, say that too.
- No prices and no advice in the sentence. No text, rank or label from Scryfall in the file: its data may not be republished.
- If the main job is lost, the card goes to `NOTHING`. An honest "nothing comes close" is better than a weak card.

## Adding cards
Add the names exactly as Scryfall writes them (two-sided cards with ` // `), set `CHECKED_ON`, and change `CHECKED_FROM_EUR` and the text in `panel-price-swap.mjs` if the price limit changes. `tests/cheaper-cards.mjs` checks the form of every entry, not whether it is a good one.

## EDHREC
EDHREC shows similar cards too. Its terms (section 3, read on 28 Dec 2026) forbid automated requests to the site, so KAIKATA does not ask for them or store them.
