// Is a freshly read cart exactly the confirmed plan's observed additions to the original cart?
// Seller totals/shipping can change when cards are added, so compare article rows instead.
//
// An article is recognized by its ID. Cardmarket can give copies a new ID once they are in the
// cart; such a row is compared by seller, card, version, condition and price instead.
import { conditionRank } from "./offer-check.mjs?v=20261227c1";

const cents = (value) => Math.round(Number(value) * 100);
const text = (value) => String(value ?? "").trim().toLowerCase();
const isPositiveInt = (value) => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const isPrice = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
const condition = (value) => { const rank = conditionRank(value); return rank < 0 ? text(value) : String(rank); };
const sameArticle = (left, right) => left.seller === right.seller && left.id === right.id;

// The same card in the same version and condition at one seller. Unknown on one side is no difference.
function sameDetails(left, right) {
  const differs = (a, b) => a !== "" && b !== "" && a !== b;
  return left.seller === right.seller && left.name !== "" && left.name === right.name
    && ["productId", "condition", "language", "foil"].every((field) => !differs(left[field], right[field]));
}

const describe = (row, seller) => ({
  seller: String(seller || "").toLowerCase(), id: String(row.articleId || ""), name: text(row.cardName), productId: text(row.productId),
  condition: condition(row.condition), language: text(row.language), foil: typeof row.foil === "boolean" ? String(row.foil) : ""
});

function cartRows(cart) {
  const rows = [];
  for (const seller of cart.sellers) for (const item of seller.items || []) {
    const row = { ...describe(item, seller.sellerName), quantity: Number(item.quantity), cents: cents(item.price) };
    if (!row.id || !isPositiveInt(item.quantity) || !isPrice(item.price) || rows.some((other) => sameArticle(other, row))) return null;
    rows.push(row);
  }
  return rows;
}

export function onlyExpectedAdditions(original, next, addRows, progress) {
  if (!original?.sellers?.length || !next?.sellers?.length || !addRows?.length || !progress?.quantities) return false;
  const before = cartRows(original);
  const after = cartRows(next);
  if (!before || !after) return false;

  const planned = [];
  for (const row of addRows) {
    const observed = Number(progress.quantities[String(row.articleId)] ?? 0);
    const plan = { ...describe(row, row.sellerName), cents: cents(row.unitPrice), left: observed };
    if (!row.sellerName || !row.articleId || !isPositiveInt(row.quantity) || !isPrice(row.unitPrice)
      || !Number.isSafeInteger(observed) || observed < 0 || observed > Number(row.quantity)
      || planned.some((other) => sameArticle(other, plan))) return false;
    planned.push(plan);
  }
  // The planned additions a cart row can stand for, the one with its own article ID first.
  const plansFor = (row) => [...planned.filter((plan) => sameArticle(plan, row)), ...planned.filter((plan) => !sameArticle(plan, row) && sameDetails(plan, row))]
    .filter((plan) => plan.cents === row.cents);
  let additions = 0;
  const add = (row, count) => {
    let left = count;
    for (const plan of plansFor(row)) {
      const used = Math.min(left, plan.left);
      plan.left -= used;
      left -= used;
    }
    additions += count;
    return left === 0;
  };
  // More copies of a cart article can arrive at the price the plan read in the seller stock.
  const samePrice = (old, row) => old.cents === row.cents || plansFor(row).length > 0;

  const open = new Set(after);
  const pairs = before.map((old) => {
    const row = after.find((one) => sameArticle(one, old));
    if (row) open.delete(row);
    return { old, row };
  });
  for (const pair of pairs) {
    if (pair.row) continue;
    pair.row = [...open].find((row) => sameDetails(pair.old, row) && samePrice(pair.old, row) && row.quantity >= pair.old.quantity);
    if (!pair.row) return false;
    open.delete(pair.row);
  }
  for (const { old, row } of pairs) {
    if (old.name !== row.name || old.condition !== row.condition || !samePrice(old, row) || row.quantity < old.quantity) return false;
    if (row.quantity > old.quantity && !add(row, row.quantity - old.quantity)) return false;
  }
  for (const row of open) if (!add(row, row.quantity)) return false;
  return additions > 0;
}
