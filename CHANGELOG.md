# Changelog

Versions follow `extension/manifest.json`. `node scripts/package-extension.mjs` refuses to
package a version without an entry here.

## 3.24.0

"Search for a reason" at every sudden price move.

- In the Price Guide, at a sudden move on the start and on a card: the button opens Claude in a new tab with the question already written: the card, the days, the size of the move and the rules (a possible reason is no proof, Reddit alone does not count, no advice). You press Send there. The answer stays in Claude and is not saved in KAIKATA.
- KAIKATA itself needs no key for it and sends nothing until you press.
- The daily search for reasons was stopped. Bans and new printings are still named as before, and reasons already found stay.

## 3.23.1

- My decks: every card in a deck has a camera with its picture beside its name, not only the cheaper card.
- The camera of a cheaper card stands right beside its name.

## 3.23.0

"My decks": paste a deck, see what it still costs, try cheap cards first, and copy the rest to Cardmarket.

- New on Home. Paste the text export of Archidekt or another deck site; KAIKATA uses the number and the name. Maybeboard, sideboard and tokens are left out, and every line it does not understand is named, with a field to fix it.
- The deck shows its cards by price, dearest first. Tick what you own. Everything else is on the shopping list unless you choose something else.
- For expensive cards KAIKATA names a cheaper one that does the same job, with its price and a camera for its picture. "Try it first" puts the cheap card on the list and keeps the original for later; "To test" then asks how it played.
- A press on a card opens its prices as in the Price Guide, with "What do you want to do?" on top: buy it, try a cheaper card, a card of your own choice or a proxy, or you own it.
- "Shopping list" copies the cards for "Add Deck List" on a Cardmarket wants list, with Cardmarket's own spelling and in parts of 150 lines.
- A deck pasted again keeps your ticks and choices.
- Decks stay in your browser. No new requests.

## 3.22.0

Prices by card language in the Price Guide and the Watchlist. "All" stays the general view.

- Price Guide: "Card language" with All, English and German at every card. A press on English or German reads one page of offers on Cardmarket and shows the lowest copy in that language, the lowest in Near Mint or better, the cheapest with shipping, and what the five cheapest cost. The next 24 hours it shows again without a request.
- Every card opens with All. Usual price, price line and printings stay for all languages together, because Cardmarket does not publish them per language; with one language chosen the screen says so.
- Watchlist: a watch can accept "English or German". Before it was one language or any.
- Watchlist: an opened card has "The copies you accept": one press shows the lowest copy in your condition and language, whatever the price list says. The two figures above now say that they are for all languages and conditions.
- "Lowest German copy" is now called "Lowest copy from Germany": it always meant the seller's country, not the language of the card. With a language chosen it looks for that language.
- Fixed: "too dear with shipping" could hide a price hit for hours although a newer price list had a cheaper offer. It now counts until the next price list.
- Fixed: an offer whose language or country could not be read was ignored when KAIKATA called another one the lowest.

## 3.21.0

The Price Guide names cheaper cards that do the same job.

- Open an expensive card and "Is there a cheaper card like it?" shows one or two cards that cost at most half, each with its price, its Commander rank and what it does worse. For example Demonic Tutor: "Diabolic Tutor. It costs 4 mana instead of 2."
- The 406 cards from €10 that are among the 3,000 most played in Commander were compared card by card: 226 have a cheaper card, for 180 it says that nothing cheaper comes close. Other cards from €10 say "Not checked yet".
- The camera beside a cheaper card shows its picture, so you need not look it up.
- Prices are today's. A card that has become too dear drops out by itself.
- A press on a cheaper card opens its price, and Back returns to the card you came from.
- The ranks come from Scryfall under the same rules as before: only with "Card pictures and facts" on, or after a press.

## 3.20.0

The Price Guide warns about pre-order prices.

- For a card that is not out yet and costs €5 or more, "What is coming up?" now says: in all three sets measured on Cardmarket, new cards of €5 or more together were 42 to 62 % cheaper on release day than a week before.
- The Plan said "about 43 %", which was too narrow: one of the three sets fell 62 %. Both places now give the range.
- The Plan no longer shows the sentence under €5, for foils, or for a new version of an older card. None of these were measured.

## 3.19.0

"Why does it cost this much?" in the Price Guide says what the card does, where that usually costs more.

- For example: "Finds any card in your deck. Cards that do this cost about 2.8 times as much as similar cards." Similar means the same rarity, age, mana cost and number of sets.
- Only for what clearly costs more on average: free spells, cards that search your deck, equipment that protects, extra turns, untapping many cards, cheap counterspells, cheaper spells, repeated Treasures, limits on players, lands from the deck. About 1 in 7 cards from €5 gets the line.
- It is an average and part of the demand, not a reason of its own, and the screen says so. No line for cards under €5, lands and Reserved List cards.
- KAIKATA reads this from the card's rules text, which already came with the answer from Scryfall. Cards opened with an older version are asked once again.

## 3.18.0

The Price Guide shows how the cards of one of your wants lists moved, and its sections open and close.

- "My wants list": pick one of the Cardmarket wants lists KAIKATA has read. Its cards are ranked by the change in 30 days, from the biggest rise to the biggest drop in percent, with the euros beside it. Choosing a list here does not change the list your plan uses.
- Where your list takes any printing, KAIKATA uses the one with the lowest offer and names it. The same for foil: if both are fine, the cheaper one.
- Cards without a comparison are not ranked but listed below, each with the reason. Of a long list the six biggest rises and drops are shown; the cards between open on a press.
- Every section of the Price Guide, at the start and at a card, closes and opens with a press on its title. KAIKATA remembers which ones you closed. A tile at the top of a card opens its section again.

## 3.17.0

"Why does it cost this much?" in the Price Guide says why, for every card.

- A short answer on top, in plain words. For example: only sold in two special products, and more Commander decks play it than any other card from there.
- How it was sold: normal boosters, collector boosters, a Commander deck, a Secret Lair, a bundle. With the product's name and month.
- Compared with similar cards: what the cards from the same boosters and rarity, or from the same product, cost. A card that was only sold in one Secret Lair is compared with all cards that only exist in Secret Lairs, by price and by how much Commander decks play them.
- When these facts don't explain a price, it says so. There is no guess and no advice.
- A card that can lead a Commander deck has a link to its decks at EDHREC. A card banned in Commander says so.
- New daily file, loaded with the prices: which card was in which product, from MTGJSON (0.1 MB, only when it changed).
- With "Card pictures and facts" on, Scryfall is also asked for the ranks of up to 75 similar cards, once a week.

## 3.16.0

Cart, Plan, Apply and the Watchlist are simpler. Every screen says before a press what happens, how long it takes and that nothing is bought. Details are in lines that open, and KAIKATA remembers which ones you opened. Problems stand in one amber box at the top.

- Plan: one button, "Find a cheaper way", instead of three. It compares the sellers of your cart or Wizard result, looks for cheaper copies of the cards that cost the most, then asks sellers with many of your cards. All three share 100 pages. Afterwards one line says what was compared, by name.
- Cart: every card with its picture, exact printing, condition, price and number of copies in one list. Questions stand above it.
- Apply: KAIKATA offers to put the cards in your cart, or you add them yourself. The question before every change of your cart is shorter and still names the risk.
- New in Apply: "Buy without this card" when a card is sold. The plan is made again without it, the cards in your cart stay. "Keep it" accepts shipping that is dearer than planned.
- Watchlist: your cards are in groups: reached your price, too dear with shipping, waiting, paused. "Still cheap with shipping?" is the check that was called "Check in Germany"; it reads the same pages. The chart shows your price as a dashed line.
- Watch a card: a form in four steps, with today's prices above the field for your price.
- The camera with the card's picture stands beside every card in Cart, Plan, Apply and the Watchlist.
- The plan's calculation, the pages KAIKATA reads and its pauses and stops are unchanged.

## 3.15.0

Price emails in one press, and for your watch prices.

- New: an email when the lowest price of a Watchlist card reaches your price. It says "possible hit", because Cardmarket's price file does not know the seller's country or, for non-foils, the condition. It needs the matching change in your price archive. Send your list again after you change a price.
- Tick your Watchlist or your wants lists, press "Get emails", then press Create on GitHub. The section says what happens before you press.
- The address of your price archive is asked once, then the field is gone. A build made for the archive's owner does not ask at all.
- The Watchlist can now be left out, to get emails for wants lists only.

## 3.14.0

The lowest German copy in the Price Guide.

- "Find the lowest German copy" under "What would I really pay?" reads one page of offers on Cardmarket, for the card, printing and finish on screen. It shows the lowest German price with condition, language, seller and the estimated price delivered, and the lowest in Near Mint or better where that is another copy.
- It is only called the lowest when the page proves it. If Cardmarket did not use the filter for Germany, it says "seen" and why a cheaper copy can be missing.
- A result counts for 24 hours. Nothing is read without your press.

## 3.13.0

Possible reasons for sudden price moves.

- A sudden move without a ban or a new printing behind it can now show a possible reason from an article, for example "Possibly: Star Wars announced, players expect Rebels".
- In the list of sudden moves, a press on a row opens the details in place: the reason, the article with its link, and the figures. From there one more press opens the card.
- Price changes in the Price Guide show + or − and the percent. Green is up, red is down.
- Each sudden move has the camera that shows the card's picture.
- An opened card also names the site and the day of the article, with a link. If the article is much older than the move, it says so.
- It is always a possible reason, never proof. If no article fits, it still says "No known reason".
- The reasons come with the daily price files, the same file for everyone. KAIKATA itself searches nothing.

## 3.12.1

Fixes from the live test of 3.12.0.

- "Check 3 more" no longer comes back again and again. A seller whose pages were all read, but not every offer, is not offered for reading again while the reading is fresh. Plan names these sellers with the reason: which offer could not be read, how many offers are missing, or that offers moved between two pages while they were read. What was read is still used.
- The sellers of your cart or Wizard result are counted apart from the extra ones: "All 8 sellers of your Wizard result read", then "24 of 27 extra sellers fully read".
- The filter is now recognized on the page of a single printing. KAIKATA said "Cardmarket did not use the filter" there although it did, and stopped reading pages like it. The offers of such a page also count for a watch on exactly that printing; before, none of them did.
- "Cardmarket did not use the filter" names the card and whether its page is that of one printing. If the page only did not say which filter it used, the message says that instead.
- "Check in Germany", the seller check and "Look for cheaper copies" work from Magic's start page too. There KAIKATA asked for a reload that changed nothing. On pages where it cannot read (another game, the checkout) it says to open a Magic page.
- If "Check in Germany" mostly found printings you left out, it says so instead of "Cardmarket has more".
- A seller with "2000+ Hits" is no longer reported as a page in the wrong language.

## 3.12.0

A new Price Guide.

- A card now opens with its picture, both finishes with their prices, and four colored tiles that answer: is today a good price, what would I really pay, why does it cost this much, and what is coming up. A press on a tile leads to its section.
- Is today a good price? Today's place between the lowest and the highest price of 90 days, the price line, what changed in a week, a month and three months, and how much this price normally moves in a week.
- Why does it cost this much? How much Commander decks play the card, how often it is in Legacy, Pauper and Premodern tournament decks (data provided by TopDeck.gg), in how many sets it was printed and when, and whether it is on the Reserved List.
- What is coming up? Announced versions, and whether the card leaves Standard at the next rotation.
- The start shows a small line of 30 days beside each card, and the cards whose price moved suddenly in the last two weeks.
- New: opening a card asks Scryfall for its picture, Commander rank, printings and announced versions. Scryfall then sees which card it is. The answer is kept for a week. The switch "Card pictures and facts" under "Pictures and daily prices" turns it off; then only a press asks. This replaces the button "Check for new versions".
- The tournament figures come with the daily price files, the same file for everyone.

## 3.11.0

Choose the printings, clearer buttons.

- A watch on "Any printing" has a checkbox for every printing. An unticked one never counts: not for the price hit, its notification, "Check in Germany", the line in the row or the price shock emails. Printings that come out later count.
- If you use price shock emails, send your list again after you untick a printing. Your price archive needs the matching change to read it; an older one ignores the unticked printings.
- "Watch with KAIKATA" on Cardmarket's pages is orange with white, with KAIKATA as the wordmark.
- "Add ×1" on a seller's page is a small outlined button at the right of the card, next to the price.

## 3.10.1

Fixes from the live test of 3.10.0.

- The saving counts only cards you still want. Cards you set to 0, fewer copies of a card, and cards the wants list gives up leave the plan and the price it is compared with, together with the shipments only they needed. Before, their price was shown as saved. A line under the total says so. The same holds for a cart with a card at several sellers of which you want one: the cheapest of them is what the plan is compared with.
- When Cardmarket refuses a page (HTTP 403), KAIKATA says whether it was a security check or a block, with a link to the page. It sends nothing more until a Cardmarket page opened normally in a tab. If it is refused again after that, it waits an hour. It never tries to get past a check.
- "Look for cheaper copies" no longer says "No cheaper plan with what was found" when no page could be read.

## 3.10.0

Price hits with their delivery.

- The lowest offer of the day can be in a country with dear shipping. The new button "Check in Germany" on the Watchlist reads the pages of the cards whose price was hit, in your condition and language, and shows what the copies cost delivered: price, shipping and trustee fee, side by side for Germany and abroad.
- If no copy is worth it, the row says so and no longer counts as a price hit, on Home either. Worth it means: at or below your price, and delivered no dearer than a German copy at your price. If the pages do not show enough to tell, the price hit stays.
- "Compare with offers from" changes the country. Delivery is always worked out to Germany.
- Nothing is read without your press: one page at a time with pauses of 2 to 4 seconds, at most 3 pages per card and 100 per press, with a Stop button. Shipping is an estimate and is marked as one. Import tax for offers from outside the EU is not known, so they are shown but never counted.
- The price notification says that the day's lowest offer can be from any country.
- "Watch with KAIKATA" on a product page no longer takes the name of the set into the card name.
- New extension icon: the K of the side panel on its red tile, in Chrome's toolbar, on the extensions page and in notifications.

## 3.9.0

Buying facts on the price view of a card.

- New version coming: the view says when a new version of the card is announced, or when the card comes out. It asks Scryfall one general question, only when you press "Check for new versions", and shares the answer with the Plan screen. "No new version announced" never means that none will come.
- With shipping: what one copy costs from a German seller who asks the usual price, with shipping and, from €25, tracked shipping and the trustee fee. It is an estimate, because the usual price is for all countries.
- Last 90 days: the lowest and the highest usual price with their days, and how far today's price is from both.
- Foil and non-foil: both usual prices and the difference in euros.

Fixed:

- "Cheapest of 3 printings" listed only two when one had no price or no offer. It is listed now, with the reason.

## 3.8.3

- Wants list on Cardmarket: the "Watch with KAIKATA" buttons stand in one line at the right end of the Card column, also beside long card names. In a narrow window they stand in one line under the names.

## 3.8.2

Fixes from the audit of 3.2.2 to 3.8.0, second part.

- A planned card whose seller lowered the price after the plan was made now counts as the planned card in your cart, instead of standing under "Not in this plan" while the card is listed as still to add. Only the plan's own offer counts this way: Cardmarket's article number has to be the same, and no shown detail may differ. A dearer copy, or a cheaper one with another article number, is still named and left alone.
- A Wizard order whose cards got dearer or cheaper since the Wizard ran is compared at today's trustee fee and shipping method. The same order could show as a few cents, and across the €25 limit for tracked shipping as several euros, more than now.

## 3.8.1

Fixes from the audit of 3.2.2 to 3.8.0.

- A card whose seller lowered the price after your plan was made could be added a second time: the first copy went into the cart, but the cart check did not recognize it at the new price and listed the card as still to add. KAIKATA now sees that your cart already holds that card from that seller in another form (price, condition or printing) and adds no further copy. It says so instead of "your cart does not show it any more".
- KAIKATA's script for pressing refuses any page whose address contains "checkout" or "payment" by itself, in addition to never being loaded there.

## 3.8.0

Cheaper copies from sellers the Shopping Wizard did not name.

- Look for cheaper copies: the Plan screen lists the cards that could cost less from another seller, with what each costs in your plan: its price plus its share of the parcel. So a cheap card that needs a dear parcel is on the list too, also when a few cards share one.
- One press reads the page of each of these cards on Cardmarket, only for countries with cheap shipping and for the language and condition of your wants list. Then it looks for the rest of your list at the best new sellers, because one parcel pays off with several cards. Your plan is worked out again with shipping, tracked shipping from €25 and the trustee fee. It never gets dearer from cheaper offers being found.
- Shipping of a new seller is an estimate and is marked as one. "Nothing cheaper" is said only when the page proves it.
- The rules stay: nothing is read without your press, one page at a time with pauses of 2 to 4 seconds, at most 100 pages, a Stop button, and an immediate stop on a login page, a robot check or when Cardmarket asks to slow down. A page that does not use the filter is noticed, and its other offers are left out.

## 3.7.0

KAIKATA fills your cart.

New:

- "Add 11 cards" on the Apply screen: KAIKATA adds the open cards of your plan to your real Cardmarket cart. It first says what will happen, and nothing changes before you say yes. It reads your cart, then adds one card at a time with pauses of 2 to 4 seconds, and checks each one.
- "Remove 4 cards", once every new card is in: the same for the cards your plan no longer needs, with a question that names them.
- It stops at a sold or dearer card, a login or security page, or anything it does not understand, and says why. "Stop" or closing the panel ends it after the current card. A press without a visible result is never repeated by itself.
- It never checks out, never pays and never empties your cart.

Changed:

- After a Shopping Wizard run, KAIKATA adds the unchanged cards one by one, too. Adding the whole result with Cardmarket's own button is faster and still possible: "Open the Wizard result".
- The last copy of an offer is recognized as added on the seller's page when your cart grew by exactly that copy.

## 3.6.1

Gone:

- The round KAIKATA logo on the cart page and the box behind it ("Transfer to KAIKATA", "Copy to Clipboard", the wants stock list, "Only removals"). The side panel reads the cart by itself. The Keep and Remove marks of your plan stay on the page; "Start over" in the panel clears them.

## 3.6.0

Cards of your wants list that are not in your cart.

- One press adds them to the plan. KAIKATA looks for them in the seller pages it has already read, with the printing, language, condition and quantity of your list. The Cart screen offers it whenever cards of the list are missing, the Plan screen when the loaded offers have at least one of them. Nothing is added without your press, because a cart may be only a part of the list on purpose.
- What the added cards cost, shipping included, is shown apart. The saving still counts only the cards that were in your cart.
- Copies nobody has are named, and one press leaves them out. "Undo" returns to the plan from before.
- After a Shopping Wizard result, the saving no longer shrinks by the price of a card the Wizard had left out, and a card you left out can be added again.

## 3.5.0

Fewer plans that turn out wrong in the cart.

- Real shipping: "Check my cart" now compares each finished shipment with your plan. If one costs over €0.50 more than planned, Apply says so, and one press plans again with the real price. Cards in your cart stay, unless buying those of that shipment elsewhere saves more than €0.50; then the plan lists what to remove.
- Sellers who only ship tracked: if an offer carries that sign, the plan no longer counts a cheap untracked letter for that seller. Offers of sellers who do not ship to you are left out.
- Cardmarket takes at most 8 copies of one printing from different sellers. Plans now keep to that, and say so when copies are missing because of it.

## 3.4.0

More sellers from your wants list.

New:

- More sellers: on the Plan screen, one button also checks the sellers from "Sellers with the Most Cards" of your wants list. It says how many sellers and pages that is and how long it takes before you press it, and the plan updates by itself afterwards. Cardmarket shows that table only after you press "Load sellers with most cards" at the bottom of your wants list page; the panel tells you so and reads it there with one more press.
- A second Shopping Wizard run: after the first result, the Cart screen reminds you that the plan can combine two results, with a link to your earlier runs.

Changed:

- One check reads up to 100 pages instead of 40. The pauses of 2 to 4 seconds stay, every check still starts with your press, and it still stops at once on a login page, a robot check or when Cardmarket asks to slow down.
- Pages are shared better: every seller gets the same share first, then the pages others did not need finish the sellers that were cut short. When the limit is reached, KAIKATA says how many sellers and pages are left, and the next press reads only those.

## 3.3.1

Fixes for the open findings of the audit.

- A plan could cost more than your cart when two sellers of one country charge different shipping for the same method: the higher price was used for both. What a seller was seen to charge is now that seller's price. It is an estimate only for sellers without a price of their own.
- Cards with several versions, such as Swamp (V.1) and (V.3): an offer that names its version no longer takes the place of another one. If your wants list takes any version, it still does.
- Several copies of a card: the offer that holds all of them now counts even when three other versions at that seller are cheaper.
- Wants list rows where you chose the minimum condition: a card that was sold is replaced, and one that the seller's page no longer shows is named, as for all other rows.
- The figure beside Swap and Keep is now what the press does to your total. Until the exact calculation has worked it out, it says "up to +€6.64": the total can only come out lower. In very large orders some figures stay like that.

## 3.3.0

One build for everything finished on 25 Dec 2026.

New:

- The cheapest plan, checked: after the search has shown your plan, an exact calculation looks for a cheaper one with the offers you loaded. If there is one, it takes over; if not, Plan says "Checked: no cheaper plan with these offers". A confirmed plan is never replaced. The extension grows from about 0.5 MB to 2 MB for it.
- Before you buy: on the Plan screen, a short note under a card when another version usually costs less, or a new version is coming out. The same notes are listed once below your shipments, with one button that loads today's prices and asks which cards are announced. It only tells you facts; your plan does not change.
- Sudden price jumps: when a card rose or fell suddenly, its price view says by how much and around which day, and marks the day in the line. "Why?" names the likely reason if there is one: a ban, an unban or a new printing shortly before. The timing is no proof, and without a known reason it says how often such moves were coincidence in our test. The Price Guide and Home mark your cards that moved suddenly in the last two weeks.
- "Transfer to KAIKATA" on the cart page and "Watch with KAIKATA" on product and wants pages now open the side panel. A watch opens filled in, with the card and printing.
- Keyboard and screen readers: the focus stays where you were, progress and results are read out once, buttons and links have clearer names, and the borders of input fields are easier to see.

Changed:

- Shopping Wizard: a card on your wants list that the result left out completely is named, and the plan is incomplete until a seller's page shows a copy or you press "Leave it out" in Cart.
- KAIKATA reads Cardmarket in English only, and says so. On a page in another language nothing is read, because parts would be read wrong without a sign. The panel offers "Open in English".
- Watchlist: "price hit" means the same in the notification, on Home and in the row: the lowest offer is at or below your price. Watches on any printing now have price hits too. A watched collector edition shows its own price everywhere. After an edit only a changed price or condition can alert again the same day. Unmuting a watch alerts you if its price is still a hit.

Gone:

- The older Import, Review, Optimize page in a browser tab. A confirmed plan stays; open the panel and read your cart.
- The Scryfall price check of that page, so reading a cart no longer asks Scryfall anything.

Fixed:

- Closing the panel during a long calculation could lose a finished seller check.

## 3.2.2

Fixes from the first live order with 3.2.1, and storage that looks after itself.

- Trustee fee of a Wizard result: Cardmarket's Shopping Wizard already includes the fee in its shipping price. KAIKATA added it once more for every seller it kept unchanged, and the total read from the Wizard was too high by the same amount.
- Trustee fee rate: tracked parcels insured for up to 150 €, such as Italy's Posteminibox Exprès and Spain's Paq Light Internacional, cost 1 % like registered letters, not 0.5 %. Read from real orders; Cardmarket's help pages name no rate.
- Another printing in the cart: where your wants list takes any printing, and language, condition, extras and price are the same, it counts as the planned card. Otherwise Apply lists it under "Another printing than planned" with both printings, instead of "Not in this plan".
- A wants list in another tab that could not be read no longer looks like a problem with your Wizard result or cart: a note says that those are fine and which tab to reload. Tabs that Chrome has put to sleep are left alone until you open them.
- Storage looks after itself: prices older than the 120 days KAIKATA shows are deleted by themselves, so the price history stops growing at about 17 MB.
- Today's price list no longer sits in the 10 MB that carts, seller stock and plans share. What you have stored moves over by itself, with nothing to load again. The panel no longer freezes for about a second when the new daily prices arrive.
- Offers read from a seller are deleted after a week, when the next seller is read. KAIKATA only uses them for 24 hours; a plan you confirmed keeps its own copy.
- New permission "unlimitedStorage", which Chrome shows no warning for: Chrome does not clear the prices when your disk is nearly full.

## 3.2.1

Fixes from the audit of everything since 3.0.0.

- Apply: "Show" on a card you keep opened a page that does not exist. The next press is no longer a card you have to remove.
- Plan: the screen could stay on "Preparing your plan…" for good when the number of shipments you chose was out of reach after the offers were read again. A card swapped a second time keeps the extra shipment it needs. "Undo" in a message does nothing once the offers were read again, instead of bringing back a sold offer.
- Wants list: a row KAIKATA cannot use (no quantity, unknown printing) no longer takes its card out of the plan and shows its price as a saving. A row that must not be signed or altered accepts plain offers from a seller's page.
- Price alerts: an alert comes from the lowest offer only, not from the trend, so no more two alerts for one card on one day. Alerts also work in the morning before Cardmarket's new daily prices are there.
- Trustee fee: one cent too high on some values (28.00 € at 1 % was 0.29 €).

## 3.2.0

- Price Guide: the third tile on Home opens it. Search any card, or pick one you watch or had in your last cart. A card shows its usual price, the lowest offer, whether that is low, normal or high for the last 90 days, the price line, what it cost a week, a month and three months ago, and all printings.
- Watchlist: an opened row shows a small price line and a "Prices" button. The switches "Card pictures" and "Update prices once a day" moved to the Price Guide.

## 3.1.0

- Price history: KAIKATA keeps the daily prices of all cards since September 2026, usual price and lowest offer, regular and foil. It loads them from public price files the first time you open the Watchlist (about 7 MB), then once a day only what is new (about 0.1 MB). The same file brings today's prices into the Watchlist and the price alerts, so "Refresh" (47 MB) is only needed for new cards. The switch "Update prices once a day" in the Watchlist turns it off.
- Card pictures: a camera on every Watchlist row, card of your wants list and offer in Plan. Point at it (or press it, or reach it with the keyboard) to see the card. The picture comes from Scryfall only then; "Card pictures" in the Watchlist turns it off.

## 3.0.0

The side panel in three steps, part 1: new look and frame

- Watchlist rows say how far the lowest price is from yours, in euros and percent, and show the condition label. The card name opens its offers on Cardmarket. Lowest price and trend price are now of the same printing.
- Fixed: after closing and reopening the panel, "Undo all" could leave a dearer plan than the one found before for the same number of shipments.
- Three steps on top instead of six: Cart, Plan, Apply. The screens inside them follow each other as before, and a saved cart or confirmed plan opens where you left it. Press a finished step to look at it again.
- New header: Home, Start over, the Cardmarket page you are on, light or dark. It stays on top while you scroll, and explanations moved behind the info button.
- Home is shorter: "Step 2 of 3" for a saved cart, price hits for the Watchlist.
- Icons instead of text symbols, country flags at sellers, and calmer colors with better contrast.
- Watchlist: each watch shows today's price against your price as a bar; press a row to edit, pause or delete it. New watch is its own screen. Printings are named by their set.

Part 2: one Cart screen

- Cart and wants list are one screen: the total, the number of shipments, only the cards KAIKATA could not read as questions, and two folds (cards, sellers). "Make a plan" goes on.
- Where your wants list shows no minimum condition, the question offers every Cardmarket condition (MT to PO) beside "Any is fine". "Change condition" in the card list asks again.
- Fixed: for a Shopping Wizard result the Cart screen showed a total without trustee fees, lower than the one the plan compares with.

Part 3: one Plan screen

- The seller check is part of Plan. "Look for better offers" reads the sellers' pages, and the plan appears by itself when the check ends or you stop it. "Skip, take it as it is" plans with your cart only.
- One row per shipment: flag, seller, cards added or dropped, shipping, total. All rows together are the total on top. Open a seller to see the planned cards, then every other offer that was read there and why it is not used.
- One count for all sellers whose stock is used, with the age of stock read earlier.
- Fixed: a newer Wizard result with fewer copies than the plan needs gave no warning.
- Fixed: a saving that depends on copies which may be gone was shown as certain.

Part 4: your own choices on the Plan screen

- Price against shipments: up to four plans under the total, from the cheapest found to fewer shipments, each with what it costs more. Press one and the whole plan follows.
- Every offer you can use has a Swap button (Keep for a card from your cart) with what it does to the total, and "Undo" where you chose. Sellers where one swap saves a shipment have their own group, and sellers that leave your cart show what keeping them costs.
- Your choices stay after a reload. If the offer is gone or its price was read more than a day ago, KAIKATA drops the choice and tells you.
- Changing a confirmed plan asks first, because the marks on Cardmarket disappear.

Part 5: one Apply screen

- One list of what is left: from a Wizard result first the unchanged cards, then the new ones by seller; from a cart the new ones, then the cards you no longer need. Removing starts once every new card is in your cart.
- "Show" opens the seller's page filtered for that card, always in the same tab. You press Cardmarket's own button, and the list follows. KAIKATA presses nothing and never opens a checkout page.
- A card that was sold, got dearer or has too few copies left: "Plan without this offer" keeps everything that is in your cart and plans only the open cards again.
- Planned cards are marked on every page of a seller's singles, no longer only on wants list pages.
- Fixed: a cart page that was opened before the last cards were added could count them as missing.

## 2.9.0

Side panel redesign, part 1: theme, shell, stepper, Home

Side panel redesign, part 2: Cart and Lists steps, and a Watchlist where you search cards by name (refresh daily prices once to load the names)

Side panel redesign, part 3: Stock step

- Stock stays open until you choose "Prepare buying plan" or "Skip, plan with the cart only". Before, a single saved seller was enough to jump to the plan.
- One row per seller of your cart or Wizard result: waiting, reading page x of y, checked, partly read, failed or skipped, with the reason. Stock from other sellers is listed separately and not counted.
- Each checked seller shows its offers for your list, what they do to your total, and why an offer is or is not used. After stopping, only the remaining sellers are read.
- "Plan with the cart only" now ignores saved seller stock.
- The "Wants stock" card in the plan is readable in dark mode.

Side panel redesign, part 4: Plan, Add and Check steps, Home

- Plan shows the delivered total, what you save, and one badge (Confirmed, Estimate or Needs review), then the changes by seller. "Checked but not used" names the reason for each offer. An incomplete plan shows no saving and cannot be confirmed.
- Add shows one seller at a time with the copies that already reached your cart.
- Check compares your cart with the plan: "4 of 5 removals left". "Read cart again" keeps the plan, and ends in "Your cart matches the plan" when it does. Cards missing from the cart, or not in the plan, are listed. This works for a Wizard plan too, which first asks you to put the result into your cart.
- A Wizard plan always shows a total, with an estimated trustee fee, with and without seller stock.
- The wants list a Wizard result was made from is found by its cards. If several lists fit, KAIKATA asks. A list read more than 24 hours ago is not used without asking.
- Lists states your usual rule once, in words, and marks only what differs. Wants that are not in the cart are listed apart.
- The panel always opens on Home, with "Resume" for a saved cart. New Home button; "Start over" replaces "Start new cart". The box "Wants lists and Wizard review" and "Open in a tab" are gone from the panel.

Edit a watch

- Every watch in the panel's Watchlist has an "Edit" button for the price, printing, condition, language and foil. Before, you had to delete the watch and add it again.
- After an edit, KAIKATA compares the prices it already has with the new settings, so an old "Price hit" no longer stays.

Price shock emails for your Watchlist

- New section "Price shock emails" in the panel's Watchlist. It sends your watches, and any wants list you tick, to your own price archive on GitHub, which emails you when one of those cards suddenly jumps or drops.
- KAIKATA only opens GitHub with the list filled in; you press Create there. It needs no GitHub sign-in or token and no new permission.

The plan is cheaper more often, mainly for orders with cards above a few euros

- KAIKATA now also finds savings where several cards, or a whole seller, must change together. It never picks a dearer plan than before.

The website is retired

- KAIKATA now runs only as the extension. "Open on website instead" is gone from the cart page, and the extension no longer runs on the website's address.

More sellers for one order

- Read several Shopping Wizard results, for example "Reduce Price" and "Reduce Shipments". The plan can use the offers of all of them. The best single result sets how many copies you want and is what the plan is compared with, so two results never double the order. A result of another list only offers its copies of the cards you want, and only if they fit your list. Results older than 24 hours are not used.
- The newest reading always counts: when a card was sold, or its price or shipping changed since an older Wizard result, the plan and the saving use the new state. A card counts as sold only if the seller's whole stock was read without a filter and with an empty Cardmarket cart; cards in your own cart are missing from the seller's page too. In every other case the plan keeps the card and warns: it names each card that the seller's newest page does not show, so you can check it before you order. Shipping for a parcel no Wizard result showed is marked "(estimate)" and never set below what the seller charged for a similar one.
- Quantities you changed stay when you read another Wizard result.
- Copies of one card can come from several sellers when that lowers the whole total, shipping included.
- KAIKATA reads the table "Sellers with the Most Cards" on your wants list, once you have loaded it there. The panel does not show it yet.

Seller stock now counts for a Shopping Wizard result

- Offers are matched by card name plus the wants row's own rules. Without an applied wants list, only the same printing and finish counts. Several versions of one card (Swamp V.1, V.2, V.3) each get their own printing, in a cart too.
- The plan can use cheaper stock for a Wizard result. The Wizard reports no trustee fees and priced its own shipments, so these savings and costs are marked "(estimate)". Adding or swapping cards never lowers a seller's shipping below the Wizard's price; only removing cards keeps that price; without a matching shipping rate it stays unknown.
- Only stock of the applied wants list counts for a Wizard result.
- A partly read seller shows the real reason, for example "The page lists 5 offers, KAIKATA could read 4." The page budget is named only when it was the cause.

Seller stock counts each article once and follows your list

- An article that is in your cart and in the seller's stock is one article, recognized by its article number. A new price in the stock replaces the old one in the plan, on both sides of the saving. If the seller has more copies than you hold, only the extra copies are an addition.
- Offers whose price or quantity could not be read are never used. The seller then counts as partly read.
- "Capture this page only" replaces that page of an earlier capture and no longer marks the seller as completely read.
- A larger listing is no longer hidden behind three cheaper ones that cannot cover the copies you want.
- Once a wants list is applied, only stock of that list enters a plan or a saving, for a cart too.
- Without an applied list, a Wizard card only takes offers in a language the Wizard chose, in at least the worst condition it chose, and signed or altered only if it chose one.
- When the stock shows new prices for cards in your cart, the plan's saving compares with your cart at those prices. If only prices changed, nothing is saved.
- Extra copies of a card you already hold can share its cart row, also when Cardmarket gives them a new article number. Check counts both parts, and reading the cart again keeps the plan.
- If a seller offers more copies equal to the ones in your cart, at the same price, the plan keeps yours and adds only the difference. Before, it could say "remove 1, add 3".
- Copies you added on the plan's advice are no longer marked REMOVE when Cardmarket gives them a new article number, joins them to another row or lists them in another order.
- "Checked but not used" also names offers that could not be read, and copies in another language or condition than the Wizard chose.
- Cart cards that are not on the applied list stay in the plan. Lists shows them under "Not on this list, kept"; set 0 to leave one out. Before, they disappeared and counted as a saving.
- A Wizard plan keeps its "(estimate)" labels when all of its sellers are new.

## 2.8.0 — 2026-12-21

- **Step 8 seller stock sync**: one panel action builds seller-specific `Articles on My Wants List` URLs from the selected Wants list and the current cart or Wizard sellers. It runs only in an already-open Cardmarket tab's content script, sequentially, with 2–4 second spacing and a shared 40-page ceiling. The panel previews sellers, page budget and estimated spacing time, reports progress, and can cancel the run.
- Fresh complete captures (and confirmed zero-hit results) from the same Wants list are reused; partial captures are fetched again. A shared cross-tab run lock, 60-second page heartbeat, Stop control, and saved-seller navigation message prevent overlapping checks. Offers captured before cancellation, a rate limit, a login redirect, or a challenge remain in `cartforgeCandidatesV1` for the optimizer; manual single-seller capture remains available. Selected Wants rules are checked on fetched offers, and the flow never submits a form or purchase.

## 2.7.2 — 2026-12-21
- Product pages: the Watch action reads the printing from the page's own `idProduct` form fields (all must agree), never from images. The image slideshow beside the title also shows the previous and next products of the set. All-printings `/Cards/` pages still show no Watch button; they become "any printing" watches in a later release.
- Resolve Any expansion Wants identities from the cached product map when available, with clear price-guide and verified-ID recovery when the match is unavailable.
- Use Cardmarket's exact language values in the watch filter, including Simplified and Traditional Chinese; preserve older saved values as selectable options.
- Add an anonymized real Singles page fixture (Cavern of Souls (V.1)) with identity checks.

## 2.7.1 — 2026-12-21

- Side panel: compacted typography, buttons and spacing without changing website or tab styles.
- Side panel: replaced the ambiguous step count with all six labeled steps and clear done, current and next states.
- Side panel: step colors are paired with visible status labels.

## 2.7.0 — 2026-12-21

- **Watchlist** (#83): a standalone watchlist in the app. Save a specific printing and finish with your own price target, with optional condition, language, seller-country and reputation filters, and pause, resume, edit or delete rules without a cart. "Watch with KAIKATA" on Cardmarket product and wants-list pages adds a card to it.
- **Any expansion watches need the price guide loaded** (#94, loader in this release): an "Any expansion" want is identified by its card (metacard) id, which is only known from Cardmarket's price guide data. Until you click **Load price guide** in the watchlist view, such a watch cannot be saved and the form says so. The price guide and product list are two public files from `downloads.s3.cardmarket.com`, downloaded only when you click (about 47 MB, stored as roughly 4.5 MiB). The row shows "Price guide from <date>" and offers a manual refresh. Nothing is fetched in the background; a failed download or a full storage quota shows an error and saves nothing. Exact-printing watches do not need it.
- **Delivered and combined watchlist costs** (#92): delivered targets and combined seller baskets are calculated with calibrated shipping and trustee costs, shared article stock, and review reasons for incomplete stock, stale captures and uncertain costs. Calculation layer only; no new screens or alerts.
- **Costs and savings** (#85, #89): shipping, trustee and comparison baselines were corrected; savings are suppressed for incomplete plans and uncertain costs.
- **Shopping Wizard intake** (#86, #89): Wizard sellers and articles with missing or uncertain fields are handled explicitly instead of being guessed.
- **Shared listing capacity** (#87, #89): stock limits are enforced across overlapping wants, so exact-printing wants keep eligible copies; partial plans price only the copies that exist and cannot be confirmed until every want is filled.
- **Small-cart search** (#88, merged through #89): carts of up to eight groups are searched exhaustively within a 20,000-combination bound, which fixed a case that was €3 too expensive; larger carts keep the heuristic search.
- **Docs and CI** (#84, #93, #95): roadmap reconciled with step 6C; browser checks now run on Ubuntu in a separate non-blocking CI job.

## 2.6.0 — 2026-12-20

- Extension options now show local watchlist alert history. Desktop notifications are optional.
- Fresh guide prices and qualifying seller captures trigger independently. Repeated observations stay quiet until a fresh price above the target re-arms that signal.

## 2.5.0 — 2026-12-20

- Step 6C: apply the selected wants list to cart or Wizard demand through an explicit adapter.
- Enforce per-want quantities, printing, language, minimum condition, foil, signed and altered details; unresolved fields stay visible and require an explicit row override.
- Import Shopping Wizard sellers/articles into the existing optimizer, preserve observed shipping charges, and label unknown trustee fees and changed-shipment charges as incomplete; suppress savings claims.

## 2.4.0 — 2026-12-20

- Step 6B: read open wants lists and Wizard results through content scripts, without page requests.
- Review all discovered lists, known counts, unread states, persistent selection, timestamps and 24-hour warnings.
- Review Wizard sellers, articles and reported costs; preserve parsing warnings and cached data on read errors.
- Keeps Step 5B stock capture and seller-walk progress. Demand and Wizard optimizer integration remain Step 6C.

## 2.3.0 — 2026-12-20

- Seller offers pages observe Cardmarket's DOM after a user-initiated add. A planned row
  changes from `ADD ×N` to `In cart ×N` only when that row's stock falls and the cart
  indicator and total rise. Partial and multi-copy additions update the remaining count.
- The side panel's seller walk shows confirmed copies per row and advances to Verify when
  all additions are confirmed. Re-reading a cart with exactly those additions preserves
  the confirmed plan; unrelated row changes start a new review.
- Removed the floating wants-page box. The existing row marks remain; clicking an `ADD`
  mark selects its article for Cardmarket's own add button. The panel's Sync step can
  load a seller's wants stock or capture the open page when the user clicks; no page
  request starts automatically. Targeted multi-seller capture remains roadmap Step 8.
- Cart reconciliation checks planned article prices and quantities. A seller row that
  disappears during an add is no longer treated as zero stock.
- Added regression fixtures derived from anonymized before/after seller-page captures.

## 2.2.1 — 2026-12-20

- Side panel: a confirmed plan that adds cards now stays on the Seller walk on every page
  (the cart included) until you press "Done adding, check my cart"; before, the cart page
  jumped straight to Verify. On a seller with nothing to add, the walk lists every seller's
  adds. A new confirmation starts the walk again.
- The Plan step keeps its "Remove from this seller" lists and "Sellers not in plan" section;
  Verify shows copies of them (before, they were moved out of the plan).

## 2.2.0 — 2026-12-19

- Side panel: a step-by-step flow with one open step at a time — Cart → Lists → Seller stock →
  Plan → Seller walk → Verify. A bar of six dots under the page chip shows where you are;
  finished steps collapse to a one-line summary (tap to reopen), upcoming steps stay hidden,
  and each open step has one sticky primary button.
- The step is derived from what you already have (cart read, lists accepted, wants stock,
  optimized plan, confirmed plan, the page you are on): on a seller's offers page after
  confirming a plan that adds cards, the panel opens the walk; on the cart it opens Verify.
  Reopening a finished step never deletes your cart, preferences, captures or plan.
- The panel remembers a step you reopened, and what you moved past, across reloads
  (`kaikataPanelStateV1`, additive fields). The website and the app tab are unchanged.

## 2.1.0 — 2026-12-18

- Side panel: the toolbar icon opens KAIKATA beside Cardmarket (`sidePanel` permission,
  `app/panel.html`). It is the same app as the tab, packaged with a surface marker; the
  GitHub Pages app is unchanged. "Open in a tab" inside the panel keeps the tab route.
- The panel names the page it is on (cart, wants list, Shopping Wizard, seller offers, other)
  and reads the cart in place with one click (message to the cart tab's content script, no
  URL hash, no Cardmarket fetch from the panel).
- The panel keeps your cart, quantities and variant choices across navigation and reload
  (`kaikataPanelStateV1`; derived data is recomputed). Extension storage is versioned and
  migrated once (`kaikataStoreV1`); plan schema v1 and v2 still load. Plans saved by the
  website live in that site's localStorage and are not migrated.
- Cart page health check: if the cart markup no longer has seller sections and article rows
  (`section[id^="seller"]`, `data-article-id`), the extension reports "Cardmarket page
  changed" and reads nothing, instead of returning partial data.
- A plan confirmed in the panel shows its row marks on the open cart tab right away.

## 2.0.1 — 2026-12-18

- The cart extractor now reads `data-product-id` and `data-article-id` from each cart row
  (`productId`, `articleId` on every item). Nothing else in the payload changes.

## 2.0.0 — 2026-09-24

- KAIKATA runs inside the extension: the toolbar icon opens (or focuses) the KAIKATA tab.
- "Transfer to KAIKATA" on the cart page hands the cart over through extension storage
  instead of a URL hash, and reuses an open KAIKATA tab. "Open on website instead" keeps
  the old route during the transition.
- Wants stock loaded in another tab shows up in KAIKATA right away (no tab switch needed).
- Confirmed plans are written straight to extension storage.
- Geist is bundled with the extension (no remote fonts on the extension page).
- Packaged with `scripts/package-extension.mjs` into `dist/kaikata-extension/` and
  `dist/kaikata-extension-<version>.zip`.

## 1.2.0

- Guided wants-stock flow: checklist of loaded sellers on the cart page, K/J result card on
  wants pages, "Next seller →", 24 h / same-wants-list transfer rule.

## 1.1.0

- Captures sellers' "Articles on My Wants List" as extra candidates for KAIKATA.

## 1.0.3

- Marks cart rows KEEP / REMOVE / KEEP n OF m / REVIEW after a plan is confirmed.
