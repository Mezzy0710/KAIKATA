// Several Shopping Wizard results for one order ("Reduce Price", "Reduce Shipments", other filters).
// Pure.
//
// One result is the base: it is imported like before and says which cards are wanted and how many.
// The others only add offers for those cards, as if they were seller stock (candidates.mjs), so a
// second result can never double the order. That also holds for a result of another wants list: its offer
// for a wanted card is a real offer, and the card's own rules are checked on it like on seller stock
// (the applied list's row, else the printing, language and condition of the imported result).
// Which result is the base: the one with the most copies still for sale, then the cheapest today, so a
// saving compares with the best single result.
//
// Every reading has a time, and the newer one counts (replay): Wizard results and stock pages are gone
// through from old to new. A Wizard page shows the copies it chose, not all a seller has (`atLeast`), so it
// never proves that fewer are left. A stock page does, and a complete one also proves that an article is
// gone. A Wizard page also shows what shipping costs for exactly those articles: `wizardShipments`,
// used by seller-cost.mjs.
import { isReadableOffer, shipsTrackedOnly } from "./offer-check.mjs?v=20261230a1";
import { normalizeOfferKey } from "./offer-groups.mjs?v=20261230a1";
import { wizardCaptureToCartPayload } from "./offer-demand-adapter.mjs?v=20261230a1";
import { resultKey } from "./page-captures.mjs?v=20261230a1";
import { recordIsTracked } from "./shipping.mjs?v=20261230a1";
import { listFits } from "./wizard-list-match.mjs?v=20261230a1";
import { roundMoney } from "./format.mjs?v=20261230a1";
import { estimateCurrentTotal, estimateSellerCost, observedShippingOf } from "./seller-cost.mjs?v=20261230a1";

const FRESH_MS = 24 * 60 * 60 * 1000;

const nameKey = (name) => String(name || "").trim().toLowerCase();
const timeOf = (capture) => Date.parse(capture?.capturedAt || "");
const cents = (value) => Math.round(Number(value) * 100);

export function isFreshResult(capture, now = Date.now()) {
  const age = now - timeOf(capture);
  return age >= 0 && age <= FRESH_MS;
}

function copiesByCard(capture) {
  const copies = new Map();
  for (const seller of capture.data.sellers) for (const article of seller.articles) {
    const key = normalizeOfferKey(article.cardName);
    copies.set(key, (copies.get(key) || 0) + (Number(article.quantity) || 0));
  }
  return copies;
}
const copiesOf = (capture) => [...copiesByCard(capture).values()].reduce((sum, count) => sum + count, 0);
const sameCopies = (left, right) => {
  const a = copiesByCard(left), b = copiesByCard(right);
  return a.size === b.size && [...a].every(([key, count]) => b.get(key) === count);
};
// Two imported results with the same cards and copies.
export const sameWishes = (left, right) => sameCopies(importedResult({ sellers: left }), importedResult({ sellers: right }));
// The Wizard's total, which includes shipping and the trustee fee; unknown costs never win.
const totalOf = (capture) => estimateCurrentTotal(wizardCaptureToCartPayload(capture).sellers) ?? Infinity;

// The result to import after `newest` was read. Another one only takes its place if it is for the same
// wishes: it fits a wants list (stored, fresh) that the newest fits too or, without such a list, it
// holds exactly the same cards and copies. stock: seller stock read so far; covers: see replay.
// Its shipping charges are the newest ones seen for the same parcels.
export function baseResult(newest, results = [], lists = [], now = Date.now(), { stock = [], covers } = {}) {
  const sellersOf = (capture) => wizardCaptureToCartPayload(capture).sellers;
  const fresh = results.filter((other) => other !== newest && isFreshResult(other, now));
  const fitting = lists.filter((entry) => entry.capture && isFreshResult(entry.capture, now) && listFits(sellersOf(newest), entry.capture.data));
  const comparable = fresh.filter((other) => (fitting.length ? fitting.some((entry) => listFits(sellersOf(other), entry.capture.data)) : sameCopies(other, newest)));
  const known = replay([...fresh, newest], stock, covers);
  const today = (capture) => ({ capture, now: resultToday(capture, known) });
  const best = comparable.map(today).reduce((chosen, other) => {
    const more = copiesOf(other.now) - copiesOf(chosen.now);
    return more > 0 || (more === 0 && cents(totalOf(other.now)) < cents(totalOf(chosen.now))) ? other : chosen;
  }, today(newest));
  const { capture } = best;
  if (!capture.data.sellers.some((seller, index) => seller.shipping !== best.now.data.sellers[index].shipping)) return capture;
  return { ...capture, data: { ...capture.data, sellers: capture.data.sellers.map((seller, index) => withShipping(seller, best.now.data.sellers[index].shipping)) } };
}

const withShipping = (seller, shipping) => (shipping === seller.shipping ? seller
  : { ...seller, shipping, total: Number.isFinite(seller.total) ? roundMoney(seller.total - seller.shipping + shipping) : seller.total });

// The same result at today's prices and charges, with only the copies that are still for sale.
// recordsOf(seller name): the shipping table for that seller. With it the charge also follows new prices, like in
// a plan (chargeToday). Without it (baseResult) it stays as read, because it is imported beside the old prices.
function resultToday(capture, known, recordsOf = null) {
  return { ...capture, data: { ...capture.data, sellers: capture.data.sellers.map((seller) => {
    const entry = known.get(nameKey(seller.sellerName));
    const articles = seller.articles.map((article) => {
      const read = entry?.articles.get(String(article.idArticle ?? ""));
      if (!read) return article;
      return { ...article, unitPrice: read.offer.price, quantity: read.gone ? 0 : Math.min(article.quantity, read.offer.available) };
    });
    const change = seller.articles.reduce((sum, article, index) => sum + (articles[index].unitPrice - article.unitPrice) * article.quantity, 0);
    const parcel = entry?.shipments.get(contentsOf(shipmentOf(seller)));
    const priced = Number.isFinite(change) && change ? { ...seller, articleValue: roundMoney(seller.articleValue + change), total: roundMoney(seller.total + change) } : seller;
    const charge = !parcel || !Number.isFinite(seller.shipping) ? seller.shipping : recordsOf ? chargeToday(seller, parcel, articles, recordsOf(seller.sellerName)) : parcel.shipping;
    return { ...withShipping(priced, charge), articles };
  }) } };
}

// What the Wizard's charge for this parcel becomes at today's prices: it holds the trustee fee, and a dearer parcel
// can need another shipping method. The plan pays both (seller-cost.mjs), so the comparison must as well.
function chargeToday(seller, parcel, articles, records) {
  const today = new Map(articles.map((article) => [String(article.idArticle), article.unitPrice]));
  const observed = { sellerCountry: seller.country, shippingCostObserved: true, shippingCostOverride: parcel.shipping, items: parcel.articles };
  const offers = parcel.articles.map((article, itemIndex) => ({ ...article, itemIndex, requiredQuantity: article.quantity, unitPrice: today.get(article.articleId), cartUnitPrice: article.price }));
  const { totalCost } = estimateSellerCost(observed, 0, offers, records);
  return Number.isFinite(totalCost) ? totalCost : parcel.shipping;
}

// What the best single result costs today: one that can still be ordered completely and holds the same
// cards and copies as `imported`. total: null when there is none. soldOut: `imported` itself can't be.
// shippingRecords: the shipping table (buildShippingIndex).
// costOfWanted(sellers, available, recordsOf): what a result costs without the copies the user no longer wants, null
// when it lacks one of the others (same-cards.mjs). Without it every copy of `imported` counts.
export function bestSingleResult(imported, results, stock = [], covers, shippingRecords = [], costOfWanted = null) {
  const known = replay([imported, ...results], stock, covers);
  const tracked = new Set(stock.filter(shipsTrackedOnly).map((capture) => nameKey(capture.sellerName)));
  const recordsOf = (sellerName) => (tracked.has(nameKey(sellerName)) ? shippingRecords.filter(recordIsTracked) : shippingRecords);
  if (costOfWanted) {
    const costs = new Map([imported, ...results].map((capture) => {
      const today = resultToday(capture, known, recordsOf), available = new Map();
      today.data.sellers.forEach((seller, sellerIndex) => seller.articles.forEach((article, itemIndex) => available.set(`${sellerIndex}:${itemIndex}`, article.quantity)));
      // The charge is the one for the whole parcel, also where a copy of it was sold since.
      const whole = { ...today, data: { ...today.data, sellers: today.data.sellers.map((seller, index) => ({ ...seller,
        articles: seller.articles.map((article, itemIndex) => ({ ...article, quantity: capture.data.sellers[index].articles[itemIndex].quantity })) })) } };
      const { sellers } = wizardCaptureToCartPayload(whole);
      return [capture, costOfWanted(sellers, available, (index) => recordsOf(sellers[index].sellerName), capture === imported)];
    }));
    const totals = [...costs.values()].filter(Number.isFinite);
    return { total: totals.length ? Math.min(...totals) : null, soldOut: costs.get(imported) === null };
  }
  const complete = [imported, ...results].filter((capture) => sameCopies(capture, imported) && sameCopies(resultToday(capture, known), imported));
  const totals = complete.map((capture) => totalOf(resultToday(capture, known, recordsOf))).filter(Number.isFinite);
  return { total: totals.length ? Math.min(...totals) : null, soldOut: !complete.includes(imported) };
}

// The results whose offers may join the one that was imported.
export function otherResults(results = [], importedSellers = [], now = Date.now()) {
  const imported = resultKey(importedSellers);
  return results.filter((capture) => isFreshResult(capture, now) && resultKey(capture.data.sellers) !== imported);
}

// The imported result as a capture again: what the plan starts from, with the time it was read.
export const importedResult = ({ sellers = [], extractedAt = "" }) => ({
  capturedAt: extractedAt,
  data: { sellers: sellers.map((seller) => ({
    sellerName: seller.sellerName, country: seller.sellerCountry, articleValue: seller.articleValue, total: seller.total,
    shipping: seller.shippingCostObserved === true ? observedShippingOf(seller) : null, warnings: [],
    articles: (seller.items || []).map((item) => ({
      idArticle: item.articleId, idProduct: item.productId, cardName: item.cardName, expansion: item.setName, condition: item.condition,
      language: item.language, foil: item.foil, extras: null, signed: item.signed, altered: item.altered, unitPrice: item.price, quantity: item.quantity, warnings: []
    }))
  })) }
});

function offerOf(article, capture) {
  const extras = Array.isArray(article.extras) ? article.extras : null;
  const marked = (word) => (extras ? extras.some((value) => new RegExp(`\\b${word}\\b`, "i").test(value)) : typeof article[word] === "boolean" ? article[word] : null);
  return {
    idArticle: String(article.idArticle ?? ""), productId: String(article.idProduct ?? ""), productPath: "",
    cardName: article.cardName, expansion: article.expansion || "",
    condition: article.conditionName || article.condition || "", conditionCode: article.condition || "", language: article.language || "",
    foil: article.foil, signed: marked("signed"), altered: marked("altered"), extras,
    price: article.unitPrice, available: article.quantity, atLeast: true, capturedAt: capture.capturedAt
  };
}

const shipmentOf = (seller) => seller.articles.map((article) => ({ articleId: String(article.idArticle), quantity: article.quantity, price: article.unitPrice }));
const contentsOf = (articles) => articles.map((article) => `${article.articleId}x${article.quantity}`).sort().join(";");

// Everything read about each seller, from old to new: name → { sellerName, sellerCountry, capturedAt,
// articles: id → { offer, gone }, shipments: contents → { shipping, articles, capturedAt }, unread: offers
// of known articles whose price or quantity could not be read (only counted) }.
// covers(offer, stockCapture): could that stock page have shown the article at all? Only then does its
// absence mean that it is gone (the page lists the cards of one wants list).
// Copies in the user's own cart are missing from the seller's page as well. So a stock page only proves
// that copies are gone if its header showed an empty cart, and that an article is gone if it also showed
// the whole stock without a filter. Captures that do not say so prove neither.
const provesFewer = (capture) => capture.cartEmpty === true;
const provesGone = (capture) => provesFewer(capture) && capture.complete === true && capture.filtered === false;
function replay(results, stock, covers = () => true) {
  const sellers = new Map();
  const readings = [
    ...results.flatMap((capture) => capture.data.sellers.map((seller) => ({ time: timeOf(capture) || 0, seller, capture }))),
    ...stock.flatMap((capture) => {
      const offers = (capture.offers || []).map((offer) => ({ time: Date.parse(offer.capturedAt || capture.capturedAt) || 0, offer, capture }));
      return [...offers, { time: timeOf(capture) || 0, page: true, capture }];
    })
  ].sort((a, b) => a.time - b.time); // of the same moment: the stock page last
  for (const { seller, offer, capture } of readings) {
    const key = nameKey((seller || capture).sellerName);
    if (!key) continue;
    if (!sellers.has(key)) sellers.set(key, { sellerName: (seller || capture).sellerName, sellerCountry: "", capturedAt: "", articles: new Map(), shipments: new Map(), unread: [] });
    const entry = sellers.get(key);
    entry.sellerCountry = (seller ? seller.country : capture.sellerCountry) || entry.sellerCountry;
    entry.capturedAt = capture.capturedAt;
    if (seller) {
      for (const article of seller.articles) {
        const read = offerOf(article, capture);
        const known = entry.articles.get(read.idArticle);
        entry.articles.set(read.idArticle, { gone: false, offer: !known || known.gone || !isReadableOffer(known.offer) ? read
          : { ...(known.offer.atLeast ? read : known.offer), price: read.price, capturedAt: read.capturedAt, available: Math.max(read.available, known.offer.available) } });
      }
      if (Number.isFinite(seller.shipping)) {
        const articles = shipmentOf(seller);
        entry.shipments.set(contentsOf(articles), { shipping: seller.shipping, articles, capturedAt: capture.capturedAt });
      }
    } else if (offer) {
      const id = String(offer.idArticle ?? "");
      const known = entry.articles.get(id);
      const kept = known && !known.gone && !provesFewer(capture) && isReadableOffer(known.offer) ? known.offer.available : 0;
      if (isReadableOffer(offer)) entry.articles.set(id, { gone: false, offer: kept > offer.available ? { ...offer, available: kept } : offer });
      else if (id && !known) entry.articles.set(id, { gone: false, offer });
      else entry.unread.push(offer);
    } else if (provesGone(capture)) {
      const seen = new Set((capture.offers || []).map((other) => String(other.idArticle)));
      for (const [id, known] of entry.articles) if (!seen.has(id) && covers(known.offer, capture)) entry.articles.set(id, { ...known, gone: true });
    }
  }
  return sellers;
}

// Copies the plan takes from a Wizard result although the newest reading of the article shows fewer:
// [{ cardName, sellerName, quantity, shown, where, articleId, readAt }]. where: "page" (a newer page of that seller) or "wizard"
// (a newer result took fewer; it never says how many are left, so this is a warning, no proof). Nobody can tell whether they were sold, lie in the user's own
// cart or are hidden, so the plan keeps them and the Plan step names them. Copies that were proven sold
// never get here. covers: see replay; only a list that is known not to hold the card says nothing about it.
export function unshownCopies(selectedOffers, results, stock, covers = () => true) {
  const bought = new Map();
  for (const offer of selectedOffers) {
    const key = `${nameKey(offer.sellerName)}|${offer.articleId}`;
    bought.set(key, { offer, quantity: (bought.get(key)?.quantity || 0) + Number(offer.requiredQuantity) });
  }
  return [...bought.values()].flatMap(({ offer, quantity }) => {
    const isIt = (article) => String(article.idArticle) === String(offer.articleId);
    const ofSeller = (entry) => nameKey(entry.sellerName) === nameKey(offer.sellerName);
    const chosen = results.filter((capture) => capture.data.sellers.some((seller) => ofSeller(seller) && seller.articles.some(isIt)));
    const page = stock.find(ofSeller);
    if (!offer.articleId || !chosen.length) return [];
    const name = (shown, where, reading) => (shown < quantity ? [{ cardName: offer.cardName, sellerName: offer.sellerName, quantity, shown, where, articleId: String(offer.articleId), readAt: String(reading.capturedAt || "") }] : []);
    const newest = chosen.reduce((last, capture) => (timeOf(capture) > timeOf(last) ? capture : last));
    if (!page || timeOf(page) < timeOf(newest)) {
      const took = newest.data.sellers.filter(ofSeller).flatMap((seller) => seller.articles).filter(isIt);
      return name(took.reduce((sum, article) => sum + (Number(article.quantity) || 1), 0), "wizard", newest);
    }
    if (!(timeOf(page) >= timeOf(newest))) return []; // a reading without a time proves nothing
    const listed = (page.offers || []).find(isIt);
    if (!listed && !covers(offer, page)) return [];
    const shown = listed ? (Number.isInteger(listed.available) && listed.stockUnknown !== true ? listed.available : quantity) : 0;
    return name(shown, "page", page);
  });
}

// Seller stock plus the offers of the other Wizard results, one entry per seller, for
// mergeCandidateOffers. imported: the result the order starts from (importedResult); its articles are only
// passed on when something else was read about them, and those that are gone are listed in `soldOut`.
export function withResultOffers(stock, results, { wantsListId = "", imported = null, covers } = {}) {
  if (!results.length && !(imported && stock.length)) return stock;
  const known = replay([...(imported ? [imported] : []), ...results], stock, covers);
  const elsewhere = new Map(); // seller → articles named by another result or a stock page
  const add = (sellerName, ids) => elsewhere.set(nameKey(sellerName), new Set([...(elsewhere.get(nameKey(sellerName)) || []), ...ids]));
  for (const capture of results) for (const seller of capture.data.sellers) add(seller.sellerName, seller.articles.map((article) => String(article.idArticle ?? "")));
  for (const capture of stock) add(capture.sellerName, (capture.offers || []).filter((offer) => isReadableOffer(offer) || !known.get(nameKey(capture.sellerName))?.unread.includes(offer)).map((offer) => String(offer.idArticle)));
  const stockOf = new Map(stock.map((capture) => [nameKey(capture.sellerName), capture]));
  return [...elsewhere].filter(([key]) => known.has(key)).map(([key, ids]) => {
    const { articles, shipments, unread, ...entry } = known.get(key);
    const chosen = [...articles].filter(([id, { gone }]) => !gone && ids.has(id));
    return {
      ...entry, wantsListId, ...stockOf.get(key), sellerCountry: stockOf.get(key)?.sellerCountry || entry.sellerCountry,
      offers: [...chosen.map(([, { offer }]) => (offer.wantsListId === undefined ? { ...offer, wantsListId } : offer)), ...unread.filter((offer) => !offer.idArticle || !ids.has(String(offer.idArticle)))],
      soldOut: [...articles].flatMap(([id, { gone }]) => (gone ? [id] : [])),
      ...(shipsTrackedOnly(stockOf.get(key)) ? { trackedOnly: true } : {}),
      ...(shipments.size ? { wizardShipments: [...shipments.values()] } : {})
    };
  });
}
