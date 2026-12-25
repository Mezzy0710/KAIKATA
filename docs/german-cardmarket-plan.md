# KAIKATA on German Cardmarket: what breaks, what it costs, in which order

25 December 2026. A plan only: nothing here is built. Based on `main` at 331473f (3.2.1 plus PR 142) and the open pull requests 135 to 138, 140, 141 and 143.

## Recommendation

1. **Build step 1 now: refuse a page that is not in English, and offer one button that opens it in English.** It is small and stops every silent error listed below, for every language.
2. **Do not build reading of German pages yet.** It is about ten times the work, needs saved German pages that do not exist today, and saves the user one press. Build it only if somebody who will use KAIKATA really wants to stay on the German site.
3. If it is built, read by structure and number wherever Cardmarket's page allows it, and treat every unknown word as "unknown", never as "no".

Out of scope: translating KAIKATA's own panel. It is independent of this and changes no result.

## What happens today on the German site

The danger is not the page that fails. It is the page that half works.

- KAIKATA's own seller stock check always loads the English pages (`wantsPageUrl` in `src/candidates.mjs`). The cart, the Wizard result, the wants list and "Show" stay in the language of the user's tab. So a German user mixes two languages in one plan.
- Only one message in the whole extension names the language as the cause (`partialReason` in `extension/cartforge-stock-capture.js`), and only for seller stock.

I replaced the English words in the saved, anonymized pages with German ones and ran the real readers and the optimizer in Node. The German words are partly guesses (see "How sure the German wording is"); what follows when a word is not recognized does not depend on the exact word.

| Page read in German | Result in the test | Does the user notice? |
|---|---|---|
| **Signed or altered copy**, seller stock page ("Signiert", "Verändert") | Read as a normal copy. A wants list that says "signed: no, altered: no" accepts it | **No. Wrong copy in the plan** |
| **Signed copy**, Wizard result (once the summary can be read) | Stored as "not signed" | **No**, but blocked today because the page fails first |
| **Card names German, stock English** | An Ancient Tomb 20 € cheaper at another seller saves 24.55 € in English. With the German name it counts as "another card" and saves nothing | **No. "Nothing cheaper found"** |
| **Seller stock with several pages** ("Seite 1 von 3") | Only page 1 is read | Partly: the stock is marked incomplete |
| **"Show" in Apply**, card on page 2 of a German page | The panel says "sold" instead of "not on this page" (from the code, not run) | **No. Wrong statement** |
| **Wants list**, only language names German ("Englisch") | 9 of 12 cards lose every offer, none is flagged with a reason | Cards look missing; **the cause stays hidden** |
| **Wants list**, everything German | 8 of 12 cards "not found in the cart", 4 lose every offer | Yes |
| **Cart** | "Now" total and saving are gone, 4 of 10 sellers have no country | Yes |
| **Cart, the other 6 sellers** | Country guessed from the name of the shipping method; shipping from KAIKATA's table instead of the seller's own prices (Seller04: 1.25 € instead of 1.20 €) | **No.** Small here; the table can be far off for large sellers |
| **Wizard result** | Refused: "Cardmarket page changed or results are unavailable" | Yes, with the wrong reason |
| **Empty seller stock page** ("0 Treffer") | Taken for a login or security check, which stops the whole run | Yes, with the wrong reason |

## Every place that depends on English page text

"Silent" means a wrong or missing result without a message.

### Seller stock and "Show": `extension/cartforge-wants-parser.js`

| Text | Effect in German | Silent? | Without words |
|---|---|---|---|
| `foil`, `signed`, `altered`, `first edition`, `reverse holo` | Mark not recognized; the list of marks counts as completely read, so "not signed" is taken as a fact | **Yes** | None known: keep unknown marks and say "unknown" |
| Language names ("English") | Language empty; for a page without a set name the word can land in the set | **Yes** when the wants list names a language | Language number, if the row has one (not seen on saved pages) |
| `N Hits` | Count unknown, stock never complete; an empty page looks like a security check | No | `.total-count` holds the number |
| `Page X of Y` | Always one page | Partly; **yes** in "Show" | Next and previous links (`a[data-direction]`) |
| Country names in the seller's heading | Country empty, a new seller stays unresolved | No | Flag, if it has a code (check on a saved page) |
| `/Products/Singles/` in links | Old German addresses read `/Products/Einzelkarten/`: no card name, offer left out and counted | No | Accept both, take the product number from the picture |
| Rarity names | Can land in the set name, only for a row without a set | Yes, harmless | Not needed |
| Condition names | Cardmarket keeps them in English on its German help page | None expected | `condition-nm`, `condition-ex` |
| Security check wording ("just a moment") | A German check page has no offers and is still caught | No | Already covered |

### Shopping Wizard: `extension/cartforge-wizard-parser.js`, `page-capture-content.js`

| Text | Effect in German | Silent? | Without words |
|---|---|---|---|
| `Results Summary` and its sentence | Page refused | No | `#ShoppingWizardResult` |
| `Wanted Articles`, `Articles Value`, `Shipping Cost`, `Total` | Amounts empty | No | Fixed order and icons of the four lines; value plus shipping must equal the total, else refuse |
| `Item location:` | Country empty | No | Only the text after the colon, then a country dictionary |
| Language names, marks (`/signed/i` in `src/offer-demand-adapter.mjs`) | "Not signed" | **Yes, as soon as the summary is fixed alone** | See above |

This is the trap in a quick fix: today the German Wizard page fails loudly. Translating only its four labels would turn a visible failure into a silent one.

### Wants list: `extension/cartforge-wantslist-parser.js`

| Text | Effect in German | Silent? | Without words |
|---|---|---|---|
| `N Wants - M Cards` | Counts missing | No | Count the rows |
| `Any` (foil, signed, altered, language, price) | Rule unknown, the panel asks for each row. Accepting it drops the rule | No, but it invites a wrong press | "Any" is a cell without an icon; yes and no carry `name="yes"` and `name="no"` |
| Language names | "Englisch" never equals "English": every offer is refused without a reason | **Yes** | Dictionary |
| `Item location:`, `powerseller`, `professional` | Country and type of suggested sellers missing (no screen uses them yet) | Yes, harmless | Dictionary |

### Cart: `extension/content-script.js`, `src/importer.mjs`, `src/shipping-calibration.mjs`

| Text | Effect in German | Silent? | Without words |
|---|---|---|---|
| `Item location:` | Country guessed from the shipping method or the seller's name, else "Unknown" | **Yes** when the guess is wrong | Dictionary; a guess must be shown as a guess |
| `Shipping`, `Trustee Service`, `Total`, `Article Value` | No total, no fee, no saving | No | `data-item-value`, `data-ship-cost`, `data-service-cost` on each seller block |
| `Select shipping method`, `Letter`, `Tracked Letter`, `Tracked Parcel`, `max. Weight` | The seller's own shipping prices are lost, KAIKATA's table is used | **Yes** | `.shipmentDisplay`, `select[name=idShippingMethod]`; the three categories still need words or numbers |
| `tracked`, `no tracking` | "Unknown"; a wording like "Kein Tracking" was read as tracked | **Yes** | Check mark and cross icons beside the text |
| Yes/no marks of a row | Unknown words stay unknown | No | **The right behavior already; copy it for the other readers** |
| Condition codes, language number, prices, article and product numbers | Nothing | No | Already without words |

### After reading

| Place | Effect | Silent? |
|---|---|---|
| **The card name is the key of a card** (`normalizeOfferKey` in `src/offer-groups.mjs`; used by the stock, wants list, Wizard and plan modules) | Any two pages in different languages do not meet | **Yes** |
| Row marks on the cart (`extension/cartforge-matching.js`) | Rows of a plan made in the other language show "?", planned cards count as not in the cart | Half |
| Address filter of "Show" (`src/seller-page-address.mjs`) | Searches a German page for an English name. Whether Cardmarket accepts both is unknown; if not, "sold" | **Possibly** |
| Reading the cart again (`src/cart-change.mjs`), comparing parcels (`sameKnownText` in `src/seller-cost.mjs`) | A cart read in another language looks like a new cart; an unchanged parcel gets estimated shipping | Partly |
| Watchlist (`src/watchlist-offers.mjs`) | A watch for "English" ignores "Englisch": no price hit | **Yes** |
| Country lists (`src/parser.mjs`, `src/shipping.mjs`, `src/panel-icons.mjs`) | Only Deutschland and Luxemburg are translated | No |

Not affected: which page a tab shows (`src/page-type.mjs`), the wants links in the cart, counting added cards on seller pages (`cartforge-additions.js`), the price guide, price history and pictures.

**One finding for English users too:** the wants list writes "S-Chinese" and "T-Chinese", the cart reader "Simplified Chinese" and "Traditional Chinese". The two never match, so such cards lose their offers without a reason. Korean is missing in the cart's language numbers. This only matters to somebody who buys those languages.

## Open pull requests

- **143 (3.2.2)** compares languages in more places and splits the fee out of the Wizard's "Shipping Cost". A misread label would do more damage after it. Step 1 should come right after it.
- **140** adds cards the Wizard left out by comparing card names with the wants list. With two languages it would report every card as missing and block the plan. Visible, but another reason for step 1.
- **135 to 138 and 141** add no new dependency on English page text. 138 removes nearly 10,000 lines, so any larger reading work should start after it.

## The work, in order

Claude's time is a rough estimate (writing, tests and one review), not a measurement. Every step is its own pull request. Versions are the next free numbers at the time.

| Step | What | Claude | Kevin | Model | Version |
|---|---|---|---|---|---|
| **1. English only, said clearly** | See below | about 1 hour | 5 minutes, live | Sonnet: a clear rule in a few places | third digit |
| *Decision: does anybody need German?* | | | | | |
| 2. Save German pages | Same content in German and English, then anonymized | 1 hour | 30 to 45 minutes | Sonnet | none |
| 3. Read numbers and structure | Cart, Wizard, wants list and stock use the anchors in the tables; words only as a cross-check. No German yet, English results must stay identical | 3 to 4 hours | none | Opus: the readers feed every price | third digit |
| 4. One set of words per language | New file `extension/cardmarket-words.js`: countries, languages, marks, shipping categories. Unknown word = unknown | 2 hours | none | Sonnet, after step 3 | none on its own |
| 5. One name per card | Product number to English name when a page is read. Without a known name: say so, do not guess | 2 to 3 hours | none | Opus: touches the key used everywhere | none on its own |
| 6. Apply | Marks, "Show", reading the cart again, with a plan made in German | 1 to 2 hours | none | Opus | none on its own |
| 7. Open the gate for German | Step 1 lets `/de/` through; other languages stay refused | 1 hour | 1 hour, one real order | Sonnet, then an Opus review | second digit |

Steps 2 to 7 come to roughly 10 to 13 hours of Claude's work in five to six threads, and about two hours of Kevin's. Afterwards every change to a reader has to be checked in two languages, for good. That lasting cost is the main argument against it.

### Step 1 in detail

**Rule:** the language is the first part of the address (`src/page-type.mjs` already returns it), with `<html lang>` as a second check. Anything but `en` is refused before a single value is read or stored.

- **Where:** reading the cart (`content-script.js`), the wants list and the Wizard result (`page-capture-content.js`), a seller page read by hand (`stock-capture-content.js`), and "Show" (`wants-page.js`).
- **Message:** "This page is in German. KAIKATA can only read Cardmarket in English." Button: "Open in English". For other languages: "This page is not in English."
- **The button** changes only the language in the address of that tab, and only when pressed.
- **"Show"** always opens the English address (`cardmarketUrl` in `src/panel-view.mjs`).
- **Existing data:** a cart, wants list or Wizard result stored from a page that was not English is not used and has to be read again.
- **Accepted when:** the German versions of the four saved page types are refused with this message, nothing is stored, a stored English reading and a confirmed plan survive, and English pages give exactly the results of today.
- **Tests (Node):** `page-capture-content.mjs`, `panel-host.mjs`, `wants-flow.mjs`, plus one test that runs the German address through every reading path, so that a path added later cannot forget the rule.

**To check on live Cardmarket first (5 minutes):**
1. Does `/en/` in the address stay English when the account is set to German?
2. Does a Wizard result survive the change from `/de/` to `/en/`? If not, the message must say "set Cardmarket to English and run the Wizard again".
3. Does opening an English page change the account's language? The stock check would already do that today.

### Step 2 in detail: the pages to save

All from one account, within a few minutes, each page once in German and once in English:

1. Cart with at least one foil and one signed copy, one seller without tracking, one with tracking, one above 25 €, one outside Germany.
2. Wizard result for one wants list.
3. That wants list, with "Any" and one fixed language, foil yes, no and "Any".
4. A seller's stock with at least two pages, and one with no result.

Raw pages contain name and address: they stay in `_private/`, never in the repository. `scripts/anonymize-page.mjs` must be checked on the German pages first, and each result read once by eye before it is committed.

**The proof for steps 3 to 7:** the German and the English copy of the same page must give the same sellers, copies, prices, fees and the same plan, to the cent.

### Decisions already taken in this plan

- **Dictionary with "unknown" as the default, not translation by guess.** Another open-source tool overwrote card languages because a German word was not recognized; the same type of error as our signed copy.
- **Translate at the edge.** Everything after the readers keeps the English values it has today, so the optimizer does not change.
- **No partial release.** German opens only in step 7. Any order that ships a single German reader earlier creates new silent errors, as the Wizard example shows.
- **Card names from the product number.** The stored price guide already links product numbers to English names; it has to be loaded once. The address of a card is a second source, because newer German addresses keep the English name.

## How sure the German wording is

No German Cardmarket page is saved in the repository or among Kevin's private captures (all are `lang="en"`), and cardmarket.com cannot be opened from the cloud.

| Wording | Source |
|---|---|
| Condition names stay English; "Englisch", "Französisch", "Japanisch" and so on; "Deutschland", "Österreich", "Schweiz"; "Brief", "Einschreiben", "Paket", "Sendungsverfolgung" | Cardmarket's German help pages: [condition](https://help.cardmarket.com/de/CardCondition), [language](https://help.cardmarket.com/de/CardLanguage), [shipping](https://help.cardmarket.com/de/ShippingCosts). The shop's pages may word it differently |
| "Trustee Service" in the text, "Treuhandservice" in a title | [Help page](https://help.cardmarket.com/de/TrusteeService) |
| "Artikelstandort: Deutschland", "Treffer", "Signiert", "Verändert" or "Bemalt", "S-Chinesisch" | Other people's open-source readers, seen in search results only. Not verified |
| Card names on German product pages ("Blitzschlag") | Titles in web search results. Whether cart, Wizard and stock rows do the same is likely, not verified |
| Summary of the Wizard and the cart, "Any", "N Wants - M Cards", "Page X of Y", shipping categories in the cart | **Unknown.** The test used invented words |
| Whether `data-name` in the cart is English on a German page; whether the number attributes are the same | **Unknown.** Decides how large steps 3 and 5 become |
