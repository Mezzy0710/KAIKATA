// Which Cardmarket page a tab URL is (S1.1: the panel names the page it recognizes).
// Pure: takes a URL string, returns { type, label, game, language }.
//
// URL shapes (see tests/fixtures/pages-2026-12/ and extension/manifest.json):
//   /<lang>/<game>/ShoppingCart                        cart (Checkout/* is "other": nothing to read)
//   /<lang>/<game>/Wants                               wants lists overview
//   /<lang>/<game>/Wants/<id>[/…]                      one wants list
//   /<lang>/<game>/Wants/ShoppingWizard[/…][?idWantsList=<id>]   Shopping Wizard (form or results)
//   /<lang>/<game>/Users/<name>/Offers/Singles[?…]     a seller's single offers
// Some carts live one segment shorter or longer (no game segment), so segments are matched
// from the keyword, not by position.

export const PAGE_TYPES = {
  cart: "Cart",
  "wants-list": "Wants list",
  wizard: "Shopping Wizard",
  "seller-offers": "Seller offers",
  other: "Other page"
};

const OTHER = { type: "other", label: PAGE_TYPES.other, game: "", language: "" };

export function isCardmarketUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && /(^|\.)cardmarket\.com$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

// Does the content script that reads sellers' and cards' pages run in this tab? Same as its entry in
// extension/manifest.json: every page of Magic but the checkout. Elsewhere reloading the tab changes nothing.
export function readsFrom(url) {
  if (!isCardmarketUrl(url)) return false;
  const { pathname } = new URL(url);
  return /^\/[^/]+\/Magic(\/|$)/.test(pathname) && !/^\/[^/]+\/Magic\/(ShoppingCart\/)?Checkout/.test(pathname);
}

// The same Cardmarket page in English, or "" when it already is (or is not a Cardmarket page). KAIKATA reads
// no other language (extension/cartforge-language.js).
export function englishUrl(url) {
  const { language } = detectPageType(url);
  if (!language || language === "en") return "";
  const parsed = new URL(url);
  parsed.pathname = parsed.pathname.replace(/^\/[a-z]{2}(?=\/|$)/i, "/en");
  return parsed.href;
}

export function detectPageType(url) {
  if (!isCardmarketUrl(url)) return { ...OTHER };
  const segments = new URL(url).pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  const lowered = segments.map((part) => part.toLowerCase());
  const language = /^[a-z]{2}$/i.test(segments[0] || "") ? segments[0].toLowerCase() : "";
  const game = segments.length > 1 && lowered[1] !== "shoppingcart" && lowered[1] !== "wants" && lowered[1] !== "users" ? segments[1] : "";
  const make = (type) => ({ type, label: PAGE_TYPES[type], game, language });

  const cartAt = lowered.indexOf("shoppingcart");
  if (cartAt >= 0) {
    // Checkout steps are not the cart: the extension does not run there either.
    return lowered[cartAt + 1] === "checkout" ? { ...OTHER, game, language } : make("cart");
  }
  const wantsAt = lowered.indexOf("wants");
  if (wantsAt >= 0) {
    return lowered[wantsAt + 1] === "shoppingwizard" ? make("wizard") : make("wants-list");
  }
  const usersAt = lowered.indexOf("users");
  if (usersAt >= 0 && segments.length > usersAt + 3
    && lowered[usersAt + 2] === "offers" && lowered[usersAt + 3] === "singles") {
    return make("seller-offers");
  }
  return { ...OTHER, game, language };
}
