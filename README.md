# KAIKATA – Cardmarket Cart Optimizer

A browser extension that helps optimize a Cardmarket shopping cart for lowest total cost. There is no website any more (retired 24 December 2026).

## Purpose

KAIKATA takes your Cardmarket cart data as input, extracts sellers, shipping methods, item rows, and prices, infers seller country where possible, allows manual correction, and calculates the cheapest buying plan including shipping and trustee effects.

## Primary user journey

1. **Cart:** read the Cardmarket cart or a Shopping Wizard result with the side panel.
2. **Plan:** choose which sellers to buy each card from, including shipping and trustee fees.
3. **Apply:** KAIKATA first says what will happen. After your yes it adds the plan's cards to your real cart, one at a time with pauses, and later removes the ones you no longer need. You can also do it by hand. KAIKATA never checks out and never pays.

## The extension

KAIKATA runs in Chrome's side panel:

- The toolbar icon opens it.
- On the cart page it only marks the rows of a confirmed plan (keep, remove). Without a plan it adds nothing to the page.
- **Watch with KAIKATA** on a product or wants page opens the panel with the watch filled in.
- Wants stock loaded in a tab appears in the panel straight away.

### Install / update the extension

There is no build step for development; the packaging script copies the app into the extension build:

```bash
node scripts/package-extension.mjs
```

This writes `dist/kaikata-extension/` (the unpacked extension, with the app under `app/`) and `dist/kaikata-extension-<version>.zip`. It refuses to run if `CHANGELOG.md` has no entry for the version in `extension/manifest.json`, and needs the system `zip` command (`--no-zip` skips the archive).

- **Yourself:** `chrome://extensions` → Developer mode → **Load unpacked** → select `dist/kaikata-extension/`. After pulling changes, run the script again and click the reload icon on the extension card.
- **Friends:** send them the ZIP. They unzip it, then **Load unpacked** the unzipped folder (the one with `manifest.json`). To update, replace the folder with the new ZIP's contents and reload the extension.

The extension page bundles Geist (`extension/app-assets/fonts/`, SIL OFL 1.1).

### Offers beyond your cart

Plan can also consider cards that are not in your cart yet, from each seller's "Seller's Articles on My Wants List" page. Press "Look for better offers" on the Plan screen: KAIKATA reads those pages one at a time with a pause of 2 to 4 seconds, and stops at a login page, a security check or HTTP 429, keeping what it has. What it read is stored in the extension (`chrome.storage.local`), one entry per seller, and counts for 24 hours. Nothing is read in the background.

## Shipping data

The repository includes `shipping_data.json`, derived from Cardmarket shipping costs for shipments to Germany.

Use it to:
- map shipping method patterns to likely origin country
- validate shipping-price plausibility
- calculate shipping if cart assignments change

`_meta.updatedAt` records when the table was captured; the app shows it in advanced details as "Shipping rates from <date>". Top-level keys starting with `_` are metadata and are ignored by every country lookup.

Shipment weight follows Cardmarket's published letter limits: up to 4 cards = 20 g, up to 17 = 50 g, up to 40 = 100 g. Above 40 cards KAIKATA estimates `11 + 2.22 × cards` g (a linear fit, not a Cardmarket figure).

### Refreshing shipping rates

Refresh about every 3 months, or sooner when a real cart's shipping doesn't match KAIKATA's estimate.

1. Open https://help.cardmarket.com/en/ShippingCosts in a desktop browser.
2. Open DevTools → Console, paste the contents of `scripts/shipping-refresh-snippet.js` and press Enter. It fetches every origin country → Germany one request at a time and downloads `shipping_data.json`.
3. Replace the repo's `shipping_data.json` with the download.
4. Run `bash tests/run-all.sh`. Price assertions in `tests/shipping-costs.mjs` / `tests/shipping-weight.mjs` and the plan snapshots in `tests/optimizer-seller-moves.mjs` may need updating to the new Cardmarket values; review each change.
5. Bump the `?v=` query on `app.mjs` in `index.html` and commit.

## Tech direction

Keep the app portable and easy to migrate between AI tools.

Recommended options:
- Static HTML/CSS/JS app, or
- Small React app

Avoid platform lock-in. The source code is the main asset.

## Not in version 1

- Automatic Cardmarket cart editing
- User accounts
- Persistent database
- Full customs/tax engine
- Perfect country inference without fallback

## Quality bar

The app should optimize correctly before it looks polished. Parsing accuracy and transparent review matter more than visual refinement in version 1.

## Product voice (microcopy guardrails)

KAIKATA should read like a smart TCG friend: concise, practical, hobby-native, and trustworthy.

- Use light wit only in low-risk moments (empty states, successful import/parse, optimization success/loading, optional helper text).
- Keep warnings, malformed import errors, variant constraints, and cost-critical messages neutral and precise.
- Prefer clear-before-clever one-liners over jokes.
