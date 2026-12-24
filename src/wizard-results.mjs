// Several Shopping Wizard results for one order ("Reduce Price", "Reduce Shipments", other filters).
// Pure.
//
// One result is the base: it is imported like before and says which cards are wanted and how many.
// The others only add offers for those cards, as if they were seller stock (candidates.mjs), so a
// second result can never double the order. Which result is the base: the most complete one, then the
// cheapest, so a saving compares with the best single result.
//
// A Wizard page shows the copies it chose, not all a seller has: `atLeast` marks such an offer. It also
// shows what shipping cost for exactly those articles: `wizardShipments`, used by seller-cost.mjs.
import { isReadableOffer } from "./offer-check.mjs?v=20261224f";
import { normalizeOfferKey } from "./offer-groups.mjs?v=20261224f";
import { wizardCaptureToCartPayload } from "./offer-demand-adapter.mjs?v=20261224f";
import { resultKey } from "./page-captures.mjs?v=20261224f";
import { listFits } from "./wizard-list-match.mjs?v=20261224f";
import { estimateCurrentTotal, withEstimatedTrustee } from "./seller-cost.mjs?v=20261224f";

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
// The Wizard's total plus the trustee fee it leaves out; unknown costs never win.
const totalOf = (capture) => estimateCurrentTotal(withEstimatedTrustee(wizardCaptureToCartPayload(capture).sellers)) ?? Infinity;

// The result to import after `newest` was read. Another one only takes its place if it is for the same
// wishes: it fits a wants list (stored, fresh) that the newest fits too or, without such a list, it
// holds exactly the same cards and copies.
export function baseResult(newest, results = [], lists = [], now = Date.now()) {
  const sellersOf = (capture) => wizardCaptureToCartPayload(capture).sellers;
  const fitting = lists.filter((entry) => entry.capture && isFreshResult(entry.capture, now) && listFits(sellersOf(newest), entry.capture.data));
  const comparable = results.filter((other) => other !== newest && isFreshResult(other, now)
    && (fitting.length ? fitting.some((entry) => listFits(sellersOf(other), entry.capture.data)) : sameCopies(other, newest)));
  return comparable.reduce((best, other) => {
    const more = copiesOf(other) - copiesOf(best);
    return more > 0 || (more === 0 && cents(totalOf(other)) < cents(totalOf(best))) ? other : best;
  }, newest);
}

// The results whose offers may join the one that was imported.
export function otherResults(results = [], importedSellers = [], now = Date.now()) {
  const imported = resultKey(importedSellers);
  return results.filter((capture) => isFreshResult(capture, now) && resultKey(capture.data.sellers) !== imported);
}

function offerOf(article, capture, wantsListId) {
  const extras = Array.isArray(article.extras) ? article.extras : null;
  const marked = (word) => (extras ? extras.some((value) => new RegExp(`\\b${word}\\b`, "i").test(value)) : null);
  return {
    idArticle: String(article.idArticle ?? ""), productId: String(article.idProduct ?? ""), productPath: "",
    cardName: article.cardName, expansion: article.expansion || "",
    condition: article.conditionName || article.condition || "", conditionCode: article.condition || "", language: article.language || "",
    foil: article.foil, signed: marked("signed"), altered: marked("altered"), extras,
    price: article.unitPrice, available: article.quantity, atLeast: true, capturedAt: capture.capturedAt, wantsListId
  };
}

// Seller stock plus the offers of the other Wizard results, one entry per seller. Of an article in both,
// the newer price counts, and the stock page's number of copies. An article that a newer complete
// stock page no longer shows is gone. stock: captures as in mergeCandidateOffers.
export function withResultOffers(stock, results, wantsListId = "") {
  if (!results.length) return stock;
  const bySeller = new Map();
  for (const capture of [...results].sort((a, b) => timeOf(a) - timeOf(b))) {
    for (const seller of capture.data.sellers) {
      const key = nameKey(seller.sellerName);
      if (!key) continue;
      if (!bySeller.has(key)) bySeller.set(key, { sellerName: seller.sellerName, sellerCountry: "", wantsListId, capturedAt: "", offers: new Map(), wizardShipments: [] });
      const entry = bySeller.get(key);
      entry.sellerCountry = seller.country || entry.sellerCountry;
      entry.capturedAt = capture.capturedAt;
      for (const article of seller.articles) {
        const offer = offerOf(article, capture, wantsListId);
        const known = entry.offers.get(offer.idArticle);
        entry.offers.set(offer.idArticle, known ? { ...offer, available: Math.max(offer.available, known.available) } : offer);
      }
      if (Number.isFinite(seller.shipping)) {
        entry.wizardShipments.push({
          shipping: seller.shipping,
          articles: seller.articles.map((article) => ({ articleId: String(article.idArticle), quantity: article.quantity, price: article.unitPrice }))
        });
      }
    }
  }
  const rest = [];
  for (const capture of stock) {
    const entry = bySeller.get(nameKey(capture.sellerName));
    if (!entry) { rest.push(capture); continue; }
    const offers = new Map(entry.offers);
    for (const offer of capture.offers || []) {
      const chosen = offers.get(String(offer.idArticle));
      const read = offer.capturedAt || capture.capturedAt;
      if (!chosen) offers.set(String(offer.idArticle), offer);
      else if (isReadableOffer(offer)) {
        offers.set(chosen.idArticle, Date.parse(read) >= Date.parse(chosen.capturedAt) ? offer
          : { ...offer, price: chosen.price, available: Math.max(offer.available, chosen.available), capturedAt: chosen.capturedAt });
      }
    }
    if (capture.complete === true) {
      const seen = new Set((capture.offers || []).map((offer) => String(offer.idArticle)));
      for (const [id, offer] of offers) if (!seen.has(id) && Date.parse(offer.capturedAt) <= timeOf(capture)) offers.delete(id);
    }
    bySeller.set(nameKey(capture.sellerName), { ...capture, sellerCountry: capture.sellerCountry || entry.sellerCountry, offers, wizardShipments: entry.wizardShipments });
  }
  return [...[...bySeller.values()].map((entry) => ({ ...entry, offers: [...entry.offers.values()] })), ...rest];
}
