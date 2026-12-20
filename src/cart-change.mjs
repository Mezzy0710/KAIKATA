// Is a freshly read cart exactly the confirmed plan's observed additions to the original cart?
// Seller totals/shipping can change when cards are added, so compare article rows instead.
export function onlyExpectedAdditions(original, next, addRows, progress) {
  if (!original?.sellers?.length || !next?.sellers?.length || !addRows?.length || !progress?.quantities) return false;
  const rows = (cart) => {
    const result = new Map();
    for (const seller of cart.sellers) for (const item of seller.items || []) {
      const id = String(item.articleId || "");
      if (!id) return null;
      const key = `${String(seller.sellerName || "").toLowerCase()}|${id}`;
      if (result.has(key)) return null;
      result.set(key, { quantity: Number(item.quantity), name: item.cardName, price: Number(item.price), condition: item.condition });
    }
    return result;
  };
  const before = rows(original);
  const after = rows(next);
  if (!before || !after) return false;
  const permitted = new Map(addRows.map((row) => [
    `${String(row.sellerName || "").toLowerCase()}|${String(row.articleId)}`,
    Math.min(Number(row.quantity), Number(progress.quantities[String(row.articleId)]) || 0)
  ]));
  let additions = 0;
  for (const [key, old] of before) {
    const current = after.get(key);
    if (!current || old.name !== current.name || old.price !== current.price || old.condition !== current.condition) return false;
    const delta = current.quantity - old.quantity;
    if (delta < 0 || delta > (permitted.get(key) || 0)) return false;
    additions += delta;
  }
  for (const [key, current] of after) {
    if (before.has(key)) continue;
    if (current.quantity <= 0 || current.quantity > (permitted.get(key) || 0)) return false;
    additions += current.quantity;
  }
  return additions > 0;
}
