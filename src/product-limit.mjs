// Cardmarket takes at most 8 copies of one product (one printing) into the cart when they come from
// different sellers; more than that only from one seller. The rule is known from Cardmarket's own error
// message as others quote it, not from a page KAIKATA saw, so it is applied only where it can matter:
// limitedProducts() names the products an order could buy too often, and every other plan stays as it was.
// Pure. An offer without a product ID is never counted.
export const COPIES_FROM_SEVERAL_SELLERS = 8;

const copiesOf = (offer) => Number(offer.requiredQuantity ?? offer.quantity ?? 1);
const sum = (values) => [...values].reduce((total, value) => total + value, 0);

// Copies too many. bySeller: copies of one product at each seller. Either the rest goes, or all the other sellers.
export function copiesTooMany(bySeller) {
  const total = sum(bySeller);
  return total <= COPIES_FROM_SEVERAL_SELLERS ? 0 : Math.min(total - COPIES_FROM_SEVERAL_SELLERS, total - Math.max(...bySeller));
}

// The products whose limit a plan of these demands could break. demands: [{ copies, offers }].
// A cart or Wizard result that holds more than 8 copies of a product from several sellers is taken at its word.
export function limitedProducts(demands) {
  const products = new Map();
  for (const { copies, offers } of demands) {
    const available = new Map();
    for (const offer of offers) {
      const product = String(offer.productId || "");
      if (!product) continue;
      if (!products.has(product)) products.set(product, { wanted: 0, sellers: new Set(), cart: new Map() });
      const entry = products.get(product);
      entry.sellers.add(offer.sellerIndex);
      if (offer.source !== "candidate") entry.cart.set(`${offer.sellerIndex}:${offer.itemIndex}`, { sellerIndex: offer.sellerIndex, copies: Number(offer.cartQuantity ?? offer.quantity) || 0 });
      available.set(product, (available.get(product) || 0) + Number(offer.quantity || 0));
    }
    for (const [product, quantity] of available) products.get(product).wanted += Math.min(copies, quantity);
  }
  return new Set([...products].filter(([, { wanted, sellers, cart }]) => wanted > COPIES_FROM_SEVERAL_SELLERS && sellers.size > 1
    && !copiesTooMany(Map.groupBy(cart.values(), (row) => row.sellerIndex).values().map((rows) => sum(rows.map((row) => row.copies))).toArray())).map(([product]) => product));
}

// Copies above the limit in a selection of offers; only marked offers (limitedProduct) are counted.
export function limitExcess(offers) {
  let products = null;
  for (const offer of offers) if (offer?.limitedProduct) {
    products ??= new Map();
    if (!products.has(offer.limitedProduct)) products.set(offer.limitedProduct, new Map());
    const bySeller = products.get(offer.limitedProduct);
    bySeller.set(offer.sellerIndex, (bySeller.get(offer.sellerIndex) || 0) + copiesOf(offer));
  }
  return products ? sum([...products.values()].map((bySeller) => copiesTooMany([...bySeller.values()]))) : 0;
}

// The same selection without the copies above the limit: the dearest ones go, or those of the smaller sellers
// where the biggest one alone holds more.
export function withinLimit(offers) {
  if (!limitExcess(offers)) return offers;
  const kept = offers.map((offer) => ({ ...offer }));
  for (const own of Map.groupBy(kept.filter((offer) => offer.limitedProduct), (offer) => offer.limitedProduct).values()) {
    const bySeller = new Map([...Map.groupBy(own, (offer) => offer.sellerIndex)].map(([seller, rows]) => [seller, sum(rows.map(copiesOf))]));
    let left = copiesTooMany([...bySeller.values()]);
    if (!left) continue;
    const most = Math.max(...bySeller.values()), biggest = [...bySeller].find(([, copies]) => copies === most)[0];
    const alone = most > COPIES_FROM_SEVERAL_SELLERS;
    for (const offer of own.filter((one) => !alone || one.sellerIndex !== biggest).sort((a, b) => b.unitPrice - a.unitPrice)) {
      const copies = Math.min(left, copiesOf(offer));
      offer.requiredQuantity = copiesOf(offer) - copies;
      left -= copies;
    }
  }
  return kept.filter((offer) => offer.requiredQuantity !== 0);
}
