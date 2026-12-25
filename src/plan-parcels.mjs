// What a parcel really costs, once its cards are in the cart. Pure.
//
//   realParcels()      each planned parcel that lies in the cart exactly as planned: planned and real shipping + fee
//   dearerParcels()    those that cost clearly more than the plan said
//   withRealParcels()  the sellers of a run, with the real price for exactly that parcel (kept in the hold, plan-hold.mjs)
import { normalizeSellerName as nameKey } from './candidates.mjs?v=20261225m9';
import { planProgress } from './plan-progress.mjs?v=20261225m9';
import { splitWizardCharge } from './seller-cost.mjs?v=20261225m9';

export const CLEARLY_DEARER = 0.5; // €: less than that is the shipping table a little behind, or a rounded fee
const round = value => Math.round(value * 100) / 100;
const sum = (list, read) => list.reduce((total, one) => total + read(one), 0);

// record: what the cart page last held (cartforgeCheckProgressV1), its `parcels` as read there. Only that page counts:
// cards added since are not in the price it shows.
export function realParcels(plan, record) {
  if (!plan || !Array.isArray(record?.parcels) || record.status !== 'ok') return [];
  const progress = planProgress(plan, record);
  return plan.sellers.flatMap(seller => {
    const key = nameKey(seller.sellerDisplayName), read = record.parcels.filter(one => nameKey(one.sellerName) === key);
    const rows = progress.rows.filter(row => row.sellerIndex === seller.sellerIndex), bought = rows.filter(row => row.keep);
    const shipping = seller.shippingAssumption?.value, fee = seller.trusteeAssumption?.value;
    if (read.length !== 1 || !bought.length || !Number.isFinite(shipping) || !Number.isFinite(fee)) return [];
    if (!rows.every(row => row.state === 'kept' || row.state === 'removed') || progress.unknown.some(row => nameKey(row.sellerName) === key)) return [];
    const articles = new Map();
    for (const { index, keep } of bought) {
      const row = plan.rows[index], articleId = String(row.articleId || ''), price = Number(row.currentUnitPrice ?? row.unitPrice);
      if (!articleId) return [];
      articles.set(articleId, { articleId, price, quantity: (articles.get(articleId)?.quantity || 0) + keep });
    }
    const [{ articleValue, shipping: realShipping, fee: realFee, method = '' }] = read, list = [...articles.values()];
    // At other prices it is not the parcel the plan counted.
    if (Math.abs(sum(list, one => one.price * one.quantity) - articleValue) > 0.01) return [];
    const planned = round(shipping + fee), real = round(realShipping + realFee);
    return [{ sellerName: seller.sellerDisplayName, planned, real, difference: round(real - planned), method, articles: list, capturedAt: record.loadedAt || record.updatedAt || '' }];
  });
}
export const dearerParcels = parcels => parcels.filter(one => one.difference > CLEARLY_DEARER);

export const sameArticles = (left, right) => left.length === right.length
  && left.every(one => right.some(other => String(other.articleId) === String(one.articleId) && Number(other.quantity) === Number(one.quantity)));

// The real price holds the fee, like the one a Wizard result shows for its parcel, so it takes the same way
// through seller-cost.mjs: exactly this parcel costs just that, and one near it is an estimate from it.
export function withRealParcels(sellers, parcels = []) {
  if (!parcels.length) return sellers;
  return sellers.map(seller => {
    const own = parcels.filter(one => nameKey(one.sellerName) === nameKey(seller.sellerName));
    if (!own.length) return seller;
    if (seller.shippingCostObserved === true) {
      // The Wizard's own parcel, bought as it was: the cart knows its price better.
      const items = seller.items.map(({ articleId, quantity }) => ({ articleId, quantity: Number(quantity || 1) }));
      const same = own.find(one => sameArticles(one.articles, items));
      if (same) seller = { ...seller, shippingCostOverride: same.real };
    } else if (Number.isFinite(seller.shippingCostOverride)) {
      // The user typed the shipping in: that is the price without the fee.
      const [{ real, articles }] = own;
      return { ...seller, shippingCostOverride: splitWizardCharge(real, round(sum(articles, one => one.price * one.quantity)), null, seller.sellerCountry).shipping };
    }
    const older = (seller.wizardShipments || []).filter(one => !own.some(real => sameArticles(real.articles, one.articles)));
    return { ...seller, wizardShipments: [...own.map(({ articles, real, capturedAt }) => ({ articles, shipping: real, capturedAt })), ...older] };
  });
}
