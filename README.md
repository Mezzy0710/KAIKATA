# KAIKATA – Cardmarket Cart Optimizer

A browser extension that helps optimize a Cardmarket shopping cart for lowest total cost. There is no website any more (retired 24 December 2026).

## Purpose

KAIKATA takes your Cardmarket cart data as input, extracts sellers, shipping methods, item rows, and prices, infers seller country where possible, allows manual correction, and calculates the cheapest buying plan including shipping and trustee effects.

## Primary user journey

1. **Cart:** read the Cardmarket cart with the side panel, or press "Transfer to KAIKATA" on the cart page.
2. **Plan:** choose which sellers to buy each card from, including shipping and trustee fees.
3. **Apply:** change the cart on Cardmarket by hand, seller by seller, and check it. KAIKATA never places an order.

## The extension

KAIKATA runs in Chrome's side panel:

- The toolbar icon opens it.
- **Transfer to KAIKATA** on the cart page hands the cart over through extension storage (`cartforgeIncomingCartV1`, read once and removed) and opens the panel.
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

### Comparing your cart with sellers' wants stock (extension 1.2.0)

KAIKATA can also consider articles that are **not in your cart yet**, from each cart seller's "Seller's Articles on My Wants List" page (`/Users/<seller>/Offers/Singles?idWantslist=<id>`). Cardmarket warns that cart abuse can lead to account suspension, so keep the cart to one Shopping Wizard result and let the wants stock replace adding alternatives by hand:

1. **Fill the cart once.** Run Cardmarket's Shopping Wizard (lowest price) for one wants list and put the result into your cart.
2. **Cart page → checklist.** Open the KAIKATA panel on the cart page. **Wants stock** lists every cart seller: ✓ loaded (offer count, age) or "not loaded", with **Open wants page**. **Next seller →** opens the first seller that is not loaded yet (same tab, only when you click). Sellers you loaded from elsewhere are listed as "extra sellers".
3. **Wants page → load.** The panel asks "Load <seller>'s wanted cards for KAIKATA?" with the page count and an estimated time. **Load** reads the pages one at a time with a 2–4 s pause between them, at most 15 pages, and stops at the first error, login redirect, check page or HTTP 429, keeping what it has (**Stop** ends it early; **Capture this page only** reads just the current page). The result card says how many of your cart's cards this seller has and how many of them are cheaper than in your cart, then offers **Next seller →** and **Back to cart**. A seller loaded in the last 24 h shows "Loaded … ago" and **Reload**.
4. **Side panel → plan.** The Plan step compares your cart with the wants stock loaded in the last 24 h and says per seller what to add. In Apply you press Cardmarket's own buttons; the extension never changes your cart itself.

Captures are stored in the extension (`chrome.storage.local`), one entry per seller (a reload replaces it); the wants-page panel lists them under **Loaded sellers** with **Remove** / **Clear all**. Nothing is crawled in the background. Carts without wants-list info fall back to "captures from the last 24 h", and KAIKATA says so.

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
