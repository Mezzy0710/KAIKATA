// DOM-only evidence for seller-page additions. A stock change alone can be another buyer;
// the cart indicator must also advance after the user submitted the planned article.
(() => {
  function euro(text) {
    const match = String(text || "").match(/([\d.,]+)\s*€/);
    return match ? Number(match[1].replace(/\./g, "").replace(",", ".")) : 0;
  }

  function snapshot(doc) {
    const cart = doc.querySelector("#cart");
    const badge = cart?.querySelector(".main-nav-badge");
    const stock = {}, rows = [];
    doc.querySelectorAll('[id^="stockRow"]').forEach((row) => {
      const id = row.id.match(/^stockRow(\d+)$/)?.[1];
      const count = row.querySelector(".amount-container.d-none .item-count")
        || row.querySelector(".amount-container .item-count");
      if (id) rows.push(id);
      if (id && count && /^\d+$/.test(count.textContent.trim())) stock[id] = Number(count.textContent.trim());
    });
    return { cartCount: badge ? Number(badge.textContent.trim()) || 0 : 0,
      cartValue: euro(cart?.textContent), stock, rows };
  }

  function confirmed(before, after, requested) {
    if (!before || !after || !requested?.length) return [];
    if (after.cartCount <= before.cartCount || after.cartValue <= before.cartValue + 0.004) return [];
    const changes = requested.map(({ articleId, quantity }) => {
      const previous = before.stock[String(articleId)];
      const current = after.stock[String(articleId)];
      // Cardmarket takes a row off the page with its last copy. That alone could be another buyer, so the cart
      // has to have grown by exactly the copies of this one request.
      if (requested.length === 1 && previous === Number(quantity) && Array.isArray(after.rows) && !after.rows.includes(String(articleId))
        && after.cartCount - before.cartCount === previous) return { articleId: String(articleId), quantity: previous };
      // The page can replace or hide a row while an add request is in flight.
      // A missing count says nothing about whether Cardmarket accepted that article.
      if (!Number.isSafeInteger(previous) || !Number.isSafeInteger(current)) return { articleId: String(articleId), quantity: 0 };
      const decrease = Number(previous) - Number(current);
      return { articleId: String(articleId), quantity: decrease > Number(quantity) ? 0 : decrease };
    });
    // Cardmarket may accept only some selected rows. Credit only rows with a supported drop.
    return changes.filter(({ quantity }) => Number.isInteger(quantity) && quantity > 0);
  }

  function mergeProgress(progress, sessionId, changes, planRows) {
    const quantities = progress?.sessionId === sessionId ? { ...progress.quantities } : {};
    for (const { articleId, quantity } of changes) {
      const planned = planRows.find((row) => String(row.articleId) === String(articleId));
      if (!planned) continue;
      const limit = Number(planned.addQuantity || planned.selectedQuantity || 1);
      quantities[articleId] = Math.min(limit, (Number(quantities[articleId]) || 0) + quantity);
    }
    return { sessionId, quantities, updatedAt: new Date().toISOString() };
  }

  globalThis.CartforgeAdditions = { snapshot, confirmed, mergeProgress };
  if (typeof module !== "undefined") module.exports = globalThis.CartforgeAdditions;
})();
