// "Before you buy": two facts per card of a plan. Pure; no advice, no prediction.
//
//  1. cheaper:  another version of the card that the user's list allows and that usually costs less.
//               "outside-list": the list asks for exactly the planned version, and others cost at least 5 € less.
//               That is a price comparison for a setting made by accident, not a replacement for the card.
//  2. upcoming: a new version that is announced, or the planned copy's own set is not out yet.
//
// Prices come from Cardmarket's daily price guide. It has one price per version for ALL conditions and
// languages, so a found version is a reason to look, never an offer: `saving` is before shipping.
//
//  - Usual price = the trend, or the lowest offer if even that is dearer. A version nobody offers has none.
//    The lowest offer alone would mislead: it is often a worn or foreign copy (typically 35 % below).
//  - A version is compared with the lower of the plan's price and the planned version's own usual price.
//    A copy that is dear because it is mint would otherwise make every other version look cheap.
import { createPriceGuideLookup } from "./price-guide.mjs";
import { describePriceGuide } from "./price-guide-loader.mjs";
import { createUpcomingLookup, releaseDayFact } from "./upcoming-printings.mjs";
import { editionName, isPlayableVersion } from "./edition-names.mjs";

export const MIN_SAVING = 1; // € for all copies of the card together
export const MIN_SAVING_SHARE = 0.1;
export const MIN_PRICE_FOR_UPCOMING = 2; // € per copy; the effect of a new version was only measured from here up
export const MIN_SAVING_OUTSIDE_LIST = 5; // € when the list asks for exactly the planned version
const MAX_VERSIONS = 3;
const LANGUAGE = { en: "English", fr: "French", de: "German", es: "Spanish", it: "Italian", ja: "Japanese", pt: "Portuguese", ru: "Russian", ko: "Korean", zhs: "Simplified Chinese", zht: "Traditional Chinese" };

const roundMoney = (value) => Math.round(value * 100) / 100;
const versionKey = (idProduct, foil) => `${Number(idProduct)}|${Boolean(foil)}`;
// "Commander: Nauctis" and "Nauctis Commander" are one set, "Nauctis: Extras" belongs to it.
const setKey = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter((word) => word && word !== "extras").sort().join(" ");

/**
 * rows:     `cards()` of the plan choices (plan-choices.mjs): per card { demandIndex, cardName, wanted, current, others }.
 * groups:   the offer groups of the plan, in the same order as `demandIndex`.
 * guide:    stored price guide (guide-store.mjs) or null. upcoming: stored kaikataUpcomingPrintingsV1 or null.
 * narrowed: (group) → true when the user picked versions by hand; then only those are allowed.
 */
export function checkPlanCards({ rows = [], groups = [], guide = null, upcoming = null, narrowed = () => false, now = Date.now() } = {}) {
  const info = describePriceGuide(guide, now);
  const prices = info.loaded ? createPriceGuideLookup(guide) : null;
  const news = createUpcomingLookup(upcoming, { now });
  const cards = rows.map((row) => {
    const group = groups[row.demandIndex] || {};
    return {
      demandIndex: row.demandIndex, cardName: row.cardName, wanted: row.wanted,
      cheaper: cheaperVersions(row, versionRule(group, narrowed), group.selectedWant, prices),
      upcoming: upcomingVersions(row, group.selectedWant, news)
    };
  });
  return {
    cards,
    prices: { loaded: info.loaded, stale: info.stale, date: guide?.priceGuideCreatedAt ?? null },
    news: { loaded: Boolean(news), stale: Boolean(news?.stale), savedAt: news?.savedAt ?? null }
  };
}

// Which versions may replace the planned one? Null = any. The same rules as for the plan's own offers.
function versionRule(group, narrowed) {
  if (narrowed(group)) return "chosen-by-hand";
  const want = group.selectedWant;
  if (want) return want.productPath === "any" ? null : want.productPath === "product" ? "one-version-on-list" : "list-unclear";
  if (group.wizardSelection) return "no-list"; // the Wizard's result does not say what else was allowed
  return group.printingRule ? "one-version-in-cart" : null;
}

// Allowed finishes: the list's rule, otherwise what the plan buys. Null = unknown.
function finishesFor(want, current) {
  if (want?.foil === "yes") return [true];
  if (want?.foil === "no") return [false];
  if (want?.foil === "any") return [false, true];
  const planned = [...new Set(current.map(({ offer }) => offer.foil))];
  return planned.every((foil) => typeof foil === "boolean") ? planned : null;
}

function cheaperVersions({ current, others, wanted }, blocked, want, prices) {
  const none = (state, reason = null) => ({ state, reason, versions: [] });
  const outsideList = blocked === "one-version-on-list";
  if (blocked && !outsideList) return none("not-checked", blocked);
  if (!prices) return none("not-checked", "no-prices");
  const finishes = finishesFor(want, current);
  if (!finishes) return none("not-checked", "finish-unknown");

  const usual = (product, foil) => {
    const low = prices.lowFor({ idProduct: product.idProduct, foil });
    const trend = prices.trendFor({ idProduct: product.idProduct, foil });
    return low === null || trend === null ? null : Math.max(low, trend);
  };
  const copies = current.map(({ offer, quantity }) => {
    const product = offer.productId ? prices.productFor(offer.productId) : null;
    const own = product && typeof offer.foil === "boolean" ? usual(product, offer.foil) : null;
    return { offer, quantity, product, price: own === null ? offer.unitPrice : Math.min(offer.unitPrice, own) };
  });
  if (copies.some(({ product }) => product?.idMetacard == null)) return none("not-checked", "version-unknown");

  const planned = new Set(copies.map(({ offer }) => versionKey(offer.productId, offer.foil)));
  // Offers already loaded were compared with shipping when the plan was made.
  const loaded = new Map();
  for (const { offer } of others) {
    const key = versionKey(offer.productId, offer.foil);
    loaded.set(key, Math.min(loaded.get(key) ?? Infinity, offer.unitPrice));
  }
  const base = copies.reduce((sum, { price, quantity }) => sum + price * quantity, 0);
  const versions = prices.printingsOf(copies[0].product.idMetacard).filter(isPlayableVersion).flatMap((product) => finishes.flatMap((foil) => {
    const key = versionKey(product.idProduct, foil);
    const price = usual(product, foil);
    if (planned.has(key) || price === null || (loaded.get(key) ?? Infinity) <= price) return [];
    const saving = roundMoney(base - price * wanted);
    if (saving < (outsideList ? MIN_SAVING_OUTSIDE_LIST : MIN_SAVING) || saving < base * MIN_SAVING_SHARE) return [];
    return [{
      idProduct: Number(product.idProduct), idExpansion: product.idExpansion ?? null, setName: editionName(product.idExpansion), foil,
      usualPrice: price, saving, url: `https://www.cardmarket.com/en/Magic/Products?idProduct=${Number(product.idProduct)}`
    }];
  })).sort((a, b) => b.saving - a.saving || a.idProduct - b.idProduct);
  if (!versions.length) return outsideList ? none("not-checked", blocked) : none("none");
  return { state: outsideList ? "outside-list" : "found", reason: blocked, versions: versions.slice(0, MAX_VERSIONS) };
}

function upcomingVersions({ cardName, current, wanted }, want, news) {
  if (!news) return { state: "not-checked", reason: "no-news", printings: [] };
  const found = news.printingsOf(cardName);
  const isPlanned = (printing) => current.some(({ offer }) => (printing.idProduct
    ? String(printing.idProduct) === String(offer.productId || "")
    : Boolean(offer.setName) && setKey(offer.setName) === setKey(printing.setName)));
  // A card without any earlier version is itself not out yet, whatever the set is called on Cardmarket.
  const notOut = found.filter((printing) => printing.firstPrinting || isPlanned(printing));
  const unitPrice = current.reduce((sum, { offer, quantity }) => sum + offer.unitPrice * quantity, 0) / wanted;
  if (notOut.length) {
    const releaseDay = notOut.some((printing) => printing.firstPrinting) ? releaseDayFact(unitPrice, current.some(({ offer }) => offer.foil === true)) : "";
    return { state: "not-released", reason: null, printings: summary(notOut, want), releaseDay };
  }
  if (found.length && unitPrice >= MIN_PRICE_FOR_UPCOMING) return { state: "coming", reason: null, printings: summary(found, want) };
  return { state: "none", reason: null, printings: [] };
}

// One entry per set and day. allowed: would the list accept this version? It can matter even if not:
// the older versions became cheaper too (typically 13 % in the one case measured).
function summary(printings, want) {
  const entries = new Map();
  for (const { setName, releasedAt, finishes, language, idProduct } of printings) {
    const key = `${setName}|${releasedAt}`;
    const allowed = !want || ((want.productPath === "any" || (Boolean(idProduct) && String(idProduct) === String(want.idProduct)))
      && (want.foil !== "yes" || finishes.some((finish) => finish !== "nonfoil"))
      && (want.foil !== "no" || finishes.includes("nonfoil"))
      && (want.languageAny === true || !Array.isArray(want.languages) || want.languages.includes(LANGUAGE[language])));
    entries.set(key, { setName, releasedAt, allowed: allowed || Boolean(entries.get(key)?.allowed) });
  }
  return [...entries.values()];
}
