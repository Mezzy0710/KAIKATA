// Second pass of the plan search. The first pass (improveSelection) only takes steps that lower the
// total at once, so it stops where two or more cards must move together, for example to bring a
// parcel under 25 € (cheaper shipping, no trustee fee) or to close a seller step by step.
//
// Here the best step is taken even if the total rises for a moment (tabu search): a moved card stays
// put for a few steps, and the cheapest selection seen on the way is kept. After that, one seller at
// a time is left out or brought in, and the other cards settle around it. The first start is the
// first pass's result, so the outcome is never dearer. No randomness: the same cart, the same plan.
//
// Only cards that have an offer move; which copies are missing never changes here. Pure: the cost of
// one seller's parcel is injected.
import { copiesTooMany } from "./product-limit.mjs?v=20261225p1";

const EPSILON = 0.005;
const UNRESOLVED = 1e6; // unknown shipping, or a copy above the limit of a product: fewer always win, as in the ranking of the first pass
const PATIENCE = 60; // steps without a new best
const QUICK_PATIENCE = 20;
const SELLER_PATIENCE = 12; // the same after leaving out or adding a whole seller
const MAX_TRIALS = 600000; // evaluated moves in all, so a large order stays fast

const listingKey = (offer) => `${offer.sellerIndex}:${offer.itemIndex}`;

// sellerCost(sellerIndex, offers) → total of shipping and fee, not finite when unknown.
// starts: selections aligned with groups; the first one is the result to beat.
// parcels: [{ sellerIndex, articles: [{ articleId, quantity }] }] whose shipping is known from a Wizard
// result. Such a parcel can be cheap only as a whole, so no single step finds it.
// quick: without the search over whole sellers and parcels.
export function refineSelection({ starts, groups, sellerCost, parcels = [], quick = false }) {
  const model = createModel(groups, sellerCost, new Set(parcels.flatMap(({ sellerIndex, articles }) => articles.map(({ articleId }) => `${sellerIndex}:${articleId}`))));
  const budget = { trials: MAX_TRIALS };
  let best = null;
  for (const start of starts) {
    const found = searchFrom(model, start.map((offer, index) => offer && model.describe(groups[index], offer)), { patience: quick ? QUICK_PATIENCE : PATIENCE, budget });
    if (!best || found.total < best.total - EPSILON) best = found;
  }
  // Whole sellers: leave one out, or bring one in, and settle the other cards around that. The same for whole parcels.
  for (let improved = !quick; improved && budget.trials > 0;) {
    improved = false;
    const used = sellersOf(best.options);
    for (const seller of [...used, ...model.sellers.filter((entry) => !used.has(entry))]) {
      const now = sellersOf(best.options);
      const trial = now.has(seller) ? withoutSeller(model, best.options, seller, now) : withSeller(model, best.options, seller);
      if (!trial) continue;
      const allowed = sellersOf(trial);
      if (!now.has(seller)) for (const entry of now) allowed.add(entry);
      const found = searchFrom(model, trial, { patience: SELLER_PATIENCE, budget, allowed });
      if (found.total < best.total - EPSILON) {
        best = found;
        improved = true;
      }
    }
    for (const parcel of parcels) {
      const trial = withParcel(model, best.options, parcel);
      if (!trial) continue;
      const found = searchFrom(model, trial, { patience: SELLER_PATIENCE, budget, allowed: new Set([...sellersOf(best.options), ...sellersOf(trial)]) });
      if (found.total < best.total - EPSILON) {
        best = found;
        improved = true;
      }
    }
  }
  return best.options.map((option) => option && option.offer);
}

const sellersOf = (options) => new Set(options.filter(Boolean).map((option) => option.seller));

function capacityOf(options) {
  const used = new Map();
  for (const option of options) if (option) used.set(option.listing, (used.get(option.listing) || 0) + option.copies);
  return {
    fits: (option) => (used.get(option.listing) || 0) + option.copies <= option.capacity,
    add: (option) => used.set(option.listing, (used.get(option.listing) || 0) + option.copies),
    move(from, to) {
      used.set(from.listing, used.get(from.listing) - from.copies);
      used.set(to.listing, (used.get(to.listing) || 0) + to.copies);
    }
  };
}

// The seller's cards go to the cheapest offer of the other used sellers, else of any seller.
function withoutSeller(model, options, seller, used) {
  const trial = [...options];
  const stock = capacityOf(options);
  for (let index = 0; index < trial.length; index += 1) {
    if (trial[index]?.seller !== seller) continue;
    let next = null;
    for (const option of model.options[index]) {
      if (option.seller === seller || !stock.fits(option)) continue;
      const near = used.has(option.seller);
      if (!next || (near && !next.near) || (near === next.near && option.price < next.option.price)) next = { option, near };
    }
    if (!next) return null;
    stock.move(trial[index], next.option);
    trial[index] = next.option;
  }
  return trial;
}

// Every card the seller offers moves there; the search then takes back what is better elsewhere.
function withSeller(model, options, seller) {
  const trial = [...options];
  const stock = capacityOf(options);
  let moved = false;
  for (let index = 0; index < trial.length; index += 1) {
    if (!trial[index]) continue;
    const option = model.options[index].find((entry) => entry.seller === seller && stock.fits(entry));
    if (!option) continue;
    stock.move(trial[index], option);
    trial[index] = option;
    moved = true;
  }
  return moved ? trial : null;
}

// Exactly this parcel from its seller: its articles come from there, the seller's other cards go elsewhere.
// Null when that is not possible, or already so.
function withParcel(model, options, { sellerIndex, articles }) {
  const left = new Map(articles.map(({ articleId, quantity }) => [String(articleId), quantity]));
  const trial = [...options];
  const placed = new Set();
  const place = (index, option) => {
    trial[index] = option;
    placed.add(index);
    left.set(option.article, left.get(option.article) - option.copies);
  };
  const wanted = new Map(left);
  const inParcel = (option) => option?.seller === sellerIndex && left.get(option.article) >= option.copies && wanted.get(option.article) <= option.capacity;
  options.forEach((option, index) => { if (inParcel(option)) place(index, option); });
  const kept = placed.size;
  model.options.forEach((entries, index) => {
    const option = !placed.has(index) && options[index] ? entries.find(inParcel) : null;
    if (option) place(index, option);
  });
  if ([...left.values()].some((copies) => copies > 0)) return null;
  const others = trial.flatMap((option, index) => (option?.seller === sellerIndex && !placed.has(index) ? [index] : []));
  if (placed.size === kept && !others.length) return null;
  const used = sellersOf(trial);
  for (const index of others) trial[index] = undefined;
  const stock = capacityOf(trial);
  for (const index of others) {
    const free = model.options[index].filter((option) => option.seller !== sellerIndex && stock.fits(option));
    if (!free.length) return null;
    const near = free.filter((option) => used.has(option.seller));
    trial[index] = (near.length ? near : free).reduce((best, option) => (option.price < best.price ? option : best));
    stock.add(trial[index]);
  }
  return trial;
}

// Offers as numbers: what a step costs is read thousands of times.
// known: "seller:article" of the parcels with known shipping; those listings always stay.
function createModel(groups, sellerCost, known) {
  const listings = new Map(); // listing → { id, capacity }
  const signatures = new Map(); // listing and copies → hash
  const costs = []; // per seller: signature of the parcel → cost
  let nextHash = 1;
  const hash = () => {
    nextHash = Math.imul(nextHash ^ (nextHash >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0;
    return (nextHash ^ (nextHash >>> 13)) >>> 0;
  };
  const describe = (group, offer) => {
    const copies = group.unitSlot ? 1 : Number(offer.requiredQuantity ?? group.requiredQuantity ?? 1);
    const key = listingKey(offer);
    if (!listings.has(key)) listings.set(key, { id: listings.size, capacity: Number(offer.quantity || 1) });
    const listing = listings.get(key);
    const signature = `${key}|${copies}`;
    if (!signatures.has(signature)) signatures.set(signature, [hash(), hash()]);
    const [high, low] = signatures.get(signature);
    return { offer, copies, article: String(offer.articleId ?? ""), seller: offer.sellerIndex, listing: listing.id, capacity: listing.capacity, limited: offer.limitedProduct || "", price: copies * Number(offer.unitPrice || 0), high, low };
  };
  const wantedBy = new Map(); // listing → number of groups that can use it
  for (const group of groups) for (const offer of group.candidates || []) wantedBy.set(listingKey(offer), (wantedBy.get(listingKey(offer)) || 0) + 1);
  // Of a seller's stock listings that only this group can use, the cheapest is enough.
  const worthTrying = (group) => {
    const cheapest = new Map();
    const alone = (offer) => offer.source === "candidate" && !offer.limitedProduct && wantedBy.get(listingKey(offer)) === 1 && !known.has(`${offer.sellerIndex}:${offer.articleId}`);
    const candidates = group.candidates || [];
    for (const offer of candidates) {
      if (alone(offer) && !(cheapest.get(offer.sellerIndex)?.unitPrice <= offer.unitPrice)) cheapest.set(offer.sellerIndex, offer);
    }
    return candidates.filter((offer) => !alone(offer) || cheapest.get(offer.sellerIndex) === offer);
  };
  // Copies of one demand share their candidates; all other groups are on their own (-1).
  const slotsOf = new Map();
  for (const { candidates } of groups) slotsOf.set(candidates, (slotsOf.get(candidates) || 0) + 1);
  const shared = [...slotsOf.keys()].filter((candidates) => candidates && slotsOf.get(candidates) > 1);
  return {
    twins: groups.map(({ candidates }) => shared.indexOf(candidates)),
    sellers: [...new Set(groups.flatMap((group) => (group.candidates || []).map((offer) => offer.sellerIndex)))],
    options: groups.map((group) => worthTrying(group).map((offer) => describe(group, offer))),
    describe,
    listingCount: () => listings.size,
    // A wrong hit is close to impossible, and harmless: the caller prices the outcome again.
    cost(seller, high, low, offers) {
      const known = (costs[seller] ??= new Map());
      const key = high * 0x200000 + (low >>> 11);
      let cost = known.get(key);
      if (cost === undefined) {
        cost = sellerCost(seller, offers());
        if (!Number.isFinite(cost)) cost = UNRESOLVED;
        known.set(key, cost);
      }
      return cost;
    }
  };
}

function searchFrom(model, start, { patience, budget, allowed = null }) {
  const current = [...start];
  const options = allowed ? model.options.map((entries) => entries.filter((option) => allowed.has(option.seller))) : model.options;
  const used = new Float64Array(model.listingCount());
  const parcels = new Map(); // seller → { members, high, low, cost }
  const parcelOf = (seller) => parcels.get(seller) || { members: new Set(), high: 0, low: 0, cost: 0 };
  const priced = (seller, high, low, members, without, added) => (members === 0 ? 0 : model.cost(seller, high, low, () => {
    const offers = [...parcelOf(seller).members].filter((index) => index !== without).map((index) => current[index].offer);
    if (added) offers.push(added.offer);
    return offers;
  }));
  current.forEach((option, index) => {
    if (!option) return;
    used[option.listing] += option.copies;
    if (!parcels.has(option.seller)) parcels.set(option.seller, parcelOf(option.seller));
    const parcel = parcels.get(option.seller);
    parcel.members.add(index);
    parcel.high = (parcel.high + option.high) >>> 0;
    parcel.low = (parcel.low + option.low) >>> 0;
  });
  const counts = new Map(); // product with a limit → seller → copies
  for (const option of current) if (option?.limited) count(option, 1);
  let total = 0;
  for (const bySeller of counts.values()) total += UNRESOLVED * copiesTooMany([...bySeller.values()]);
  for (const [seller, parcel] of parcels) {
    parcel.cost = priced(seller, parcel.high, parcel.low, parcel.members.size, -1, null);
    total += parcel.cost;
  }
  for (const option of current) total += option?.price || 0;

  let best = total;
  let bestOptions = [...current];
  const blockedUntil = new Int32Array(current.length);
  const tenure = Math.min(12, 3 + Math.floor(Math.sqrt(current.length)));
  for (let step = 1, last = 0; step - last <= patience && budget.trials > 0; step += 1) {
    let move = null;
    const tried = new Set(); // copies of one card at the same listing: one of them is enough
    for (let index = 0; index < current.length; index += 1) {
      const from = current[index];
      if (!from) continue;
      if (model.twins[index] !== -1) {
        const key = (model.twins[index] * used.length + from.listing) * 2 + (blockedUntil[index] >= step ? 1 : 0);
        if (tried.has(key)) continue;
        tried.add(key);
      }
      const source = parcelOf(from.seller);
      const leftHigh = (source.high - from.high) >>> 0, leftLow = (source.low - from.low) >>> 0;
      const leaving = priced(from.seller, leftHigh, leftLow, source.members.size - 1, index, null) - source.cost - from.price;
      for (const option of options[index]) {
        if (option.listing === from.listing || used[option.listing] + option.copies > option.capacity) continue;
        budget.trials -= 1;
        let change;
        if (option.seller === from.seller) {
          change = priced(option.seller, (leftHigh + option.high) >>> 0, (leftLow + option.low) >>> 0, source.members.size, index, option) - source.cost + option.price - from.price;
        } else {
          const target = parcelOf(option.seller);
          change = leaving + option.price - target.cost + priced(option.seller, (target.high + option.high) >>> 0, (target.low + option.low) >>> 0, target.members.size + 1, -1, option);
        }
        if (from.limited || option.limited) change += limitChange(from, option);
        if (blockedUntil[index] >= step && total + change >= best - EPSILON) continue;
        if (!move || change < move.change - 1e-9) move = { index, option, change };
      }
    }
    if (!move) break;
    apply(move.index, move.option);
    total += move.change;
    blockedUntil[move.index] = step + tenure;
    if (total < best - EPSILON) {
      best = total;
      bestOptions = [...current];
      last = step;
    }
  }
  return { total: best, options: bestOptions };

  function count(option, sign) {
    if (!counts.has(option.limited)) counts.set(option.limited, new Map());
    const bySeller = counts.get(option.limited);
    bySeller.set(option.seller, (bySeller.get(option.seller) || 0) + sign * option.copies);
  }
  // What a move does to the copies above the limit of a product.
  function limitChange(from, option) {
    if (from.limited === option.limited && from.seller === option.seller) return 0;
    const over = () => [...new Set([from.limited, option.limited])].reduce((sum, product) => sum + (counts.has(product) ? copiesTooMany([...counts.get(product).values()]) : 0), 0);
    const before = over();
    if (from.limited) count(from, -1);
    if (option.limited) count(option, 1);
    const after = over();
    if (from.limited) count(from, 1);
    if (option.limited) count(option, -1);
    return UNRESOLVED * (after - before);
  }
  function apply(index, option) {
    const from = current[index];
    shift(from, -1);
    current[index] = option;
    shift(option, 1);
    for (const seller of new Set([from.seller, option.seller])) {
      const parcel = parcels.get(seller);
      parcel.cost = priced(seller, parcel.high, parcel.low, parcel.members.size, -1, null);
    }
    function shift(moved, sign) {
      used[moved.listing] += sign * moved.copies;
      if (moved.limited) count(moved, sign);
      if (!parcels.has(moved.seller)) parcels.set(moved.seller, parcelOf(moved.seller));
      const parcel = parcels.get(moved.seller);
      if (sign > 0) parcel.members.add(index); else parcel.members.delete(index);
      parcel.high = (parcel.high + sign * moved.high) >>> 0;
      parcel.low = (parcel.low + sign * moved.low) >>> 0;
    }
  }
}
