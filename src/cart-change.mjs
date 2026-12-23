// Is a freshly read cart exactly the confirmed plan's observed additions to the original cart?
// Seller totals/shipping can change when cards are added, so compare article rows instead.
export function onlyExpectedAdditions(original, next, addRows, progress) {
  if (!original?.sellers?.length || !next?.sellers?.length || !addRows?.length || !progress?.quantities) return false;
  const cents = (value) => Math.round(Number(value) * 100);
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
      result.set(key, { quantity, name: item.cardName, price, condition: item.condition });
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
    permitted.set(key, { quantity: observed, priceCents: cents(row.unitPrice) });
  }
  let additions = 0;
  for (const [key, old] of before) {
    const current = after.get(key);
    // More copies of a cart article can arrive at the price the plan read in the seller stock.
    const samePrice = old.price === current?.price || cents(current?.price) === permitted.get(key)?.priceCents;
    if (!current || old.name !== current.name || !samePrice || old.condition !== current.condition) return false;
    const delta = current.quantity - old.quantity;
    if (delta < 0) return false;
    if (delta && (!permitted.has(key) || delta > permitted.get(key).quantity
      || cents(current.price) !== permitted.get(key).priceCents)) return false;
    additions += delta;
  }
  for (const [key, current] of after) {
    if (before.has(key)) continue;
    const plan = permitted.get(key);
    if (!plan || current.quantity > plan.quantity || cents(current.price) !== plan.priceCents) return false;
    additions += current.quantity;
  }
  return additions > 0;
}
