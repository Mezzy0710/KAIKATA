// Is a freshly read cart exactly the confirmed plan's observed additions to the original cart?
// Seller totals/shipping can change when cards are added, so compare article rows instead.
//
// Cardmarket can give copies another article ID once they are in the cart. A row that no planned
// ID explains is therefore compared by seller, card (with its version), condition and price.
import { conditionRank } from "./offer-check.mjs?v=20261223d";

const text = (value) => String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const cents = (value) => Math.round(Number(value) * 100);
const differs = (left, right) => left !== "" && right !== "" && left !== right;

function sameCondition(left, right) {
  const rank = conditionRank(left);
  return rank >= 0 ? rank === conditionRank(right) : text(left) !== "" && text(left) === text(right);
}

function sameCopy(item, plan) {
  return text(item.name) !== "" && text(item.name) === text(plan.name) && sameCondition(item.condition, plan.condition)
    && cents(item.price) === plan.priceCents && !differs(text(item.language), text(plan.language))
    && !(typeof item.foil === "boolean" && typeof plan.foil === "boolean" && item.foil !== plan.foil);
}

export function onlyExpectedAdditions(original, next, addRows, progress) {
  if (!original?.sellers?.length || !next?.sellers?.length || !addRows?.length || !progress?.quantities) return false;
  const isPositiveInt = (value) => Number.isSafeInteger(Number(value)) && Number(value) > 0;
  const rows = (cart) => {
    const result = new Map();
    for (const seller of cart.sellers) for (const item of seller.items || []) {
      const id = String(item.articleId || "");
      if (!id) return null;
      const key = `${String(seller.sellerName || "").toLowerCase()}|${id}`;
      if (result.has(key)) return null;
      const quantity = Number(item.quantity);
      const price = Number(item.price);
      if (!isPositiveInt(quantity) || item.price === null || item.price === undefined || item.price === ""
        || !Number.isFinite(price) || price < 0) return null;
      result.set(key, { quantity, name: item.cardName, price, condition: item.condition, language: item.language, foil: item.foil, seller: text(seller.sellerName) });
    }
    return result;
  };
  const before = rows(original);
  const after = rows(next);
  if (!before || !after) return false;
  const permitted = new Map();
  for (const row of addRows) {
    const key = `${String(row.sellerName || "").toLowerCase()}|${String(row.articleId || "")}`;
    const observed = progress.quantities[String(row.articleId)] === undefined ? 0 : Number(progress.quantities[String(row.articleId)]);
    if (!row.sellerName || !row.articleId || !isPositiveInt(row.quantity)
      || row.unitPrice === null || row.unitPrice === undefined || row.unitPrice === ""
      || !Number.isFinite(Number(row.unitPrice)) || Number(row.unitPrice) < 0
      || !Number.isSafeInteger(observed) || observed < 0 || observed > Number(row.quantity)
      || permitted.has(key)) return false;
    permitted.set(key, {
      quantity: observed, priceCents: cents(row.unitPrice), seller: text(row.sellerName),
      name: row.cardName, condition: row.condition, language: row.language, foil: row.foil
    });
  }
  const lookAlikes = (current) => [...permitted.values()].filter((plan) => plan.seller === current.seller && sameCopy(current, plan));
  const added = []; // rows with more copies than before, or new ones
  for (const [key, old] of before) {
    const current = after.get(key);
    if (!current || old.name !== current.name || old.condition !== current.condition) return false;
    // More copies of a cart article can arrive at the price the plan read in the seller stock.
    if (old.price !== current.price && cents(current.price) !== permitted.get(key)?.priceCents && !lookAlikes(current).length) return false;
    const delta = current.quantity - old.quantity;
    if (delta < 0) return false;
    if (delta) added.push({ key, current, quantity: delta });
  }
  for (const [key, current] of after) if (!before.has(key)) added.push({ key, current, quantity: current.quantity });

  const take = (plan, quantity) => { if (!plan || quantity > plan.quantity) return false; plan.quantity -= quantity; return true; };
  // The article ID decides first; what is left is compared by its details.
  for (const { key, current, quantity } of added.filter((row) => permitted.has(row.key))) {
    if (cents(current.price) !== permitted.get(key).priceCents || !take(permitted.get(key), quantity)) return false;
  }
  return added.length > 0 && added.filter((row) => !permitted.has(row.key))
    .every(({ current, quantity }) => take(lookAlikes(current).find((plan) => plan.quantity >= quantity), quantity));
}
