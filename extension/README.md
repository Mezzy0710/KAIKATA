# CartForge Cardmarket Extractor

Experimental browser-extension scaffold for extracting structured shopping-cart data from Cardmarket.

## What It Does

- Marks the rows of a confirmed plan on the cart page (keep, remove). Without a plan it adds nothing there.
- Reads seller and item information from the page DOM.
- Answers the side panel with the structured cart.
- After the user said yes in the side panel, presses Cardmarket's own buttons to add or remove one planned card at a time (`cart-press-content.js`). Never on a checkout page.

## Extracted Fields

Seller-level:

- `sellerName`
- `sellerCountry`
- `shippingMethod`
- `trackingStatus`
- `articleValue`
- `shippingValue`
- `trusteeValue`
- `total`

Item-level:

- `cardName`
- `setName`
- `rarity`
- `condition`
- `quantity`
- `price`
- `rawLine`

## Local Testing

1. Run `node scripts/package-extension.mjs` in the repository root. It builds `dist/kaikata-extension/` (this folder plus the KAIKATA app under `app/`) and `dist/kaikata-extension-<version>.zip`.
2. Open Chrome or another Chromium browser and go to `chrome://extensions`.
3. Enable Developer mode.
4. Choose "Load unpacked" and select `dist/kaikata-extension/` (loading `extension/` directly works for the cart and wants pages, but the toolbar icon needs the packaged `app/`).
5. Open a Cardmarket shopping cart page and click the toolbar icon: KAIKATA opens in the side panel, shows "Cart" as the current page, and "Read cart from this page" imports the cart without leaving the page.
6. Changing `extension/` or `src/` needs a new `node scripts/package-extension.mjs` and a reload of the extension in `chrome://extensions`; open Cardmarket tabs must be reloaded to get the new content script.

## Development Notes

This is intentionally selector-tolerant rather than selector-perfect. Cardmarket markup may change, and authenticated cart pages are difficult to fixture without user-provided sanitized HTML.

The next hardening step is to save a sanitized cart DOM sample and add extractor tests against it. Prefer adding selectors to `content-script.js` only after confirming them against real markup.

## Privacy

The extension does not send data to a server. The side panel asks the open cart page for the cart; it stays in `chrome.storage.local`.

## Seller walk additions (2.3.0)

On a seller's wants-filtered offers page, the extension marks planned articles `Add ×N`.
Click a mark to select its remaining copies, then use Cardmarket's own add button. After
the targeted stock falls and the cart indicator rises, the mark shows `In cart ×N`; the
side panel's Seller walk receives the count through local extension storage. The floating
wants-page box and its manual stock capture controls were removed. Stock capture from the
panel is scheduled for roadmap Step 8. The observer uses the existing page DOM and makes
no request. It cannot confirm adds completed in a different tab, after a page reload, or
through Cardmarket's mobile modal; use the cart to check those manually.

### Watchlist alerts

Open **Extension options** to check saved data, read past alerts, mute a watch or opt in to desktop notifications. [A3 behavior and testing](../docs/watchlist-a3.md).
