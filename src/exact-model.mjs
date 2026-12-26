// An order as an exact optimization problem (a mixed-integer program) for the solver in vendor/highs. Pure.
// All money in it is in whole cents.
//
// What a parcel costs is not written down a second time: it is read out of estimateSellerCost, the cost
// the whole app uses, into cells: from–to copies, from–to article value → shipping and trustee rate.
// Beside that, a Wizard result knows the price of its own parcels ("boxes"). The parcel it showed costs just
// that, the trustee fee is in it; one that holds only part of it pays the shipping in that price and its own fee. Whatever the solver returns is priced by the app again (exact-plan.mjs),
// so a parcel this model prices wrongly can cost the proof, never a wrong total.
//
//   x  copies of a listing for a demand        u  the seller is used       y  the one cell that applies
//   q, v  copies and value of the parcel in that cell       t  trustee fee, rounded up to the cent
import { COPIES_FROM_SEVERAL_SELLERS } from "./product-limit.mjs?v=20261226b1";
import { calculateTrusteeFee } from "./shipping.mjs?v=20261226b1";
import { estimateSellerCost, observedShipmentChange, observedShippingOf, splitWizardCharge } from "./seller-cost.mjs?v=20261226b1";

const VALUE_LIMITS = ["max_value_eur", "maxValueEur", "max_value", "maxValue", "max_order_value", "maxOrderValue"];
const TRUSTEE_FROM = 2500;
const cents = (value) => Math.round(Number(value) * 100);
const sum = (list, read) => list.reduce((total, one) => total + read(one), 0);

// demands, eligibleByDemand, recordsBySellerIndex: of planProblem() in cart-optimizer.mjs.
// Null when no plan can hold every wanted copy.
export function buildExactModel({ sellers, demands, eligibleByDemand, recordsBySellerIndex }) {
  const wants = [], listings = new Map();
  for (const [demandIndex, { demandId, desiredQuantity, availableQuantity }] of demands.entries()) {
    if (!desiredQuantity) continue;
    if (availableQuantity < desiredQuantity) return null;
    const options = eligibleByDemand.get(demandId).filter((offer) => Number.isFinite(offer.unitPrice)).map((offer) => {
      const key = `${offer.sellerIndex}:${offer.itemIndex}`;
      if (!listings.has(key)) listings.set(key, { key, offer, sellerIndex: offer.sellerIndex, capacity: Infinity, price: cents(offer.unitPrice), columns: [] });
      const listing = listings.get(key);
      listing.capacity = Math.min(listing.capacity, Number(offer.quantity));
      return listing;
    });
    wants.push({ demandIndex, quantity: desiredQuantity, options });
  }
  const copies = sum(wants, (want) => want.quantity);
  const model = createModel();

  for (const want of wants) {
    want.columns = want.options.map((listing) => {
      const most = Math.min(listing.capacity, want.quantity);
      const column = model.column({ cost: listing.price, upper: most, whole: true });
      listing.columns.push({ column, most });
      return column;
    });
    model.row(want.quantity, want.quantity, want.columns.map((column) => [column, 1]));
  }
  const parcels = [];
  for (const [sellerIndex, own] of Map.groupBy(listings.values(), (listing) => listing.sellerIndex)) {
    parcels.push(addSeller(model, { seller: sellers[sellerIndex], sellerIndex, own, records: recordsBySellerIndex, copies }));
  }
  const limits = [...Map.groupBy([...listings.values()].filter(({ offer }) => offer.limitedProduct), ({ offer }) => offer.limitedProduct).values()].map((own) => addProductLimit(model, own, copies));
  const limitRow = model.row(-Infinity, Infinity, parcels.map(({ used }) => [used, 1]));
  return {
    data: model.data(), limitRow,
    // Costs for another try, after the app priced the parcels of a solution differently: null if it agrees.
    correctedCosts(values, costs, sellerCosts) {
      const real = new Map(sellerCosts.map(({ sellerIndex, totalCost }) => [sellerIndex, cents(totalCost)])), next = [...costs];
      const wrong = parcels.filter((parcel) => values[parcel.used] > 0.5 && parcel.correct(values, next, real.get(parcel.sellerIndex)));
      return wrong.length ? next : null;
    },
    // The chosen copies in a solution of the solver.
    picksOf: (values) => wants.flatMap(({ demandIndex, options, columns }) => options.flatMap(({ offer }, index) => {
      const quantity = Math.round(values[columns[index]]);
      return quantity > 0 ? [{ demandIndex, sellerIndex: offer.sellerIndex, itemIndex: offer.itemIndex, quantity }] : [];
    })),
    // A plan as a solution to start from. Null: the model has no place for it.
    valuesOf(picks) {
      const values = new Float64Array(model.size());
      for (const { demandIndex, sellerIndex, itemIndex, quantity } of picks) {
        const want = wants.find((one) => one.demandIndex === demandIndex);
        const column = want?.columns[want.options.findIndex((listing) => listing.key === `${sellerIndex}:${itemIndex}`)];
        if (column === undefined) return null;
        values[column] += quantity;
      }
      return parcels.every((parcel) => parcel.fill(values)) && limits.every((limit) => limit.fill(values)) ? values : null;
    }
  };
}

// At most 8 copies of a product, or all of them from one seller: `only` = this seller is that one.
function addProductLimit(model, listings, copies) {
  const sellers = [...Map.groupBy(listings, (listing) => listing.sellerIndex).values()].map((own) => {
    const columns = own.flatMap((listing) => listing.columns.map(({ column }) => column));
    return { columns, most: Math.min(copies, sum(own, (listing) => listing.capacity)), only: model.column({ upper: 1, whole: true }) };
  });
  model.row(-Infinity, 1, sellers.map(({ only }) => [only, 1]));
  model.row(-Infinity, COPIES_FROM_SEVERAL_SELLERS, sellers.flatMap(({ columns, only, most }) => [...columns.map((column) => [column, 1]), [only, -Math.max(0, most - COPIES_FROM_SEVERAL_SELLERS)]]));
  for (const seller of sellers) {
    model.row(-Infinity, seller.most, [...seller.columns.map((column) => [column, 1]), ...sellers.filter((other) => other !== seller).map(({ only }) => [only, seller.most])]);
  }
  return {
    fill(values) {
      const taken = sellers.map(({ columns }) => sum(columns, (column) => values[column]));
      if (sum(taken, (quantity) => quantity) <= COPIES_FROM_SEVERAL_SELLERS) return true;
      const used = sellers.filter((_, index) => taken[index]);
      if (used.length === 1) values[used[0].only] = 1;
      return used.length === 1;
    }
  };
}

function addSeller(model, { seller, sellerIndex, own, records, copies }) {
  const most = Math.min(copies, sum(own, (listing) => listing.capacity));
  const top = sum(own, (listing) => listing.capacity * listing.price);
  const low = Math.min(...own.map((listing) => listing.price));
  const boxes = boxesOf(seller, own, records.get(sellerIndex));
  const cells = [
    ...tableCells({ seller, sellerIndex, records, most, low, top }).map((cell) => ({ ...cell, box: null })),
    ...boxes.flatMap((box) => boxCells(seller, box, own, { most, low }))
  ];

  const used = model.column({ upper: 1, whole: true });
  for (const listing of own) {
    if (listing.columns.length > 1) model.row(-Infinity, listing.capacity, listing.columns.map(({ column }) => [column, 1]));
    for (const { column, most: limit } of listing.columns) model.row(-Infinity, 0, [[column, 1], [used, -limit]]);
  }
  const all = own.flatMap((listing) => listing.columns.map(({ column }) => [column, listing.price]));
  for (const cell of cells) {
    cell.on = model.column({ cost: cell.fixed, upper: 1, whole: true });
    cell.copies = model.column({ upper: cell.toCopies });
    cell.value = model.column({ upper: cell.toValue });
    model.row(0, Infinity, [[cell.copies, 1], [cell.on, -cell.fromCopies]]);
    model.row(-Infinity, 0, [[cell.copies, 1], [cell.on, -cell.toCopies]]);
    model.row(0, Infinity, [[cell.value, 1], [cell.on, -cell.fromValue]]);
    model.row(-Infinity, 0, [[cell.value, 1], [cell.on, -cell.toValue]]);
  }
  model.row(0, 0, [...cells.map(({ on }) => [on, 1]), [used, -1]]);
  model.row(0, 0, [...all.map(([column]) => [column, 1]), ...cells.map((cell) => [cell.copies, -1])]);
  model.row(0, 0, [...all, ...cells.map((cell) => [cell.value, -1])]);
  const charged = cells.filter(({ rate }) => rate), fee = charged.length ? model.column({ cost: 1, upper: Math.ceil(top / 100) + 1, whole: true }) : null;
  // The rates are 0.005 and 0.01: in thousandths every factor is a whole number.
  if (fee !== null) model.row(0, Infinity, [[fee, 1000], ...charged.map(({ value, rate }) => [value, -Math.round(rate * 1000)])]);

  const free = cells.filter(({ box }) => !box);
  for (const box of boxes) {
    const inside = cells.filter((cell) => cell.box === box);
    box.more = [];
    for (const [index, listing] of own.entries()) {
      const room = box.room[index], over = listing.capacity - room;
      if (!over) continue;
      const columns = listing.columns.map(({ column }) => [column, 1]);
      // In the box: no more copies than it holds.
      model.row(-Infinity, listing.capacity, [...columns, ...inside.map(({ on }) => [on, over])]);
      // Not in the box: more than it holds of at least one listing.
      if (!room) box.more.push(...columns);
      else {
        const flag = model.column({ upper: 1, whole: true });
        model.row(0, Infinity, [...columns, [flag, -(room + 1)]]);
        box.more.push([flag, 1]);
        (box.flags ??= []).push({ flag, index, room });
      }
    }
    if (free.length) model.row(0, Infinity, [...box.more, ...free.map(({ on }) => [on, -1])]);
  }

  return {
    used, sellerIndex,
    correct(values, costs, real) {
      const cell = cells.find(({ on }) => values[on] > 0.5), off = real - costs[cell.on] - (cell.rate ? Math.round(values[fee]) : 0);
      costs[cell.on] += off;
      return off !== 0;
    },
    fill(values) {
      const taken = own.map((listing) => sum(listing.columns, ({ column }) => values[column]));
      const count = sum(taken, (quantity) => quantity);
      if (!count) return true;
      const value = sum(own.map((listing, index) => listing.price * taken[index]), (part) => part);
      const holding = boxes.filter((box) => taken.every((quantity, index) => quantity <= box.room[index]));
      const cell = cells.filter((one) => (one.box ? holding.includes(one.box) : !holding.length) && count >= one.fromCopies && count <= one.toCopies && value >= one.fromValue && value <= one.toValue)
        .sort((a, b) => a.fixed + feeAt(a, value) - b.fixed - feeAt(b, value))[0];
      if (!cell) return false;
      values[used] = values[cell.on] = 1;
      values[cell.copies] = count;
      values[cell.value] = value;
      if (cell.rate) values[fee] = feeAt(cell, value);
      for (const { flags = [] } of boxes) for (const { flag, index, room } of flags) values[flag] = taken[index] > room ? 1 : 0;
      return true;
    }
  };
}

// The trustee fee of a cell for a parcel of this value, rounded up to the cent.
const feeAt = ({ rate }, value) => Math.ceil(value * Math.round(rate * 1000) / 1000);

// The parcels a Wizard result showed: room[index] = copies of own[index] they hold. charge: the price of exactly
// that parcel, null if these listings cannot make it up. shipping, isRegistered: the charge without its trustee fee.
function boxesOf(seller, own, records) {
  const boxes = [], value = (articles) => sum(articles, ({ price, quantity }) => cents(price) * quantity) / 100;
  const add = (charge, articles, room, whole) => boxes.push({ room, charge: whole ? charge : null, ...splitWizardCharge(charge, value(articles), records, seller.sellerCountry) });
  if (seller.shippingCostObserved === true) {
    const items = seller.items.map(({ price, quantity }) => ({ price, quantity: Number(quantity || 1) }));
    const room = own.map(({ offer, capacity }) => (observedShipmentChange(seller, [{ ...offer, requiredQuantity: 1 }]) === "changed" ? 0 : Math.min(capacity, items[offer.itemIndex].quantity)));
    // At a new price the fee is worked out again.
    const samePrice = own.every(({ offer }, index) => !room[index] || cents(offer.unitPrice) === cents(items[offer.itemIndex].price));
    add(observedShippingOf(seller), items, room, samePrice && sum(room, (copies) => copies) === sum(items, ({ quantity }) => quantity));
  }
  const hasOwnPrice = seller.shippingCostObserved !== true && Number.isFinite(seller.shippingCostOverride);
  if (!hasOwnPrice) for (const { articles, shipping } of seller.wizardShipments || []) {
    const room = own.map(({ offer, capacity }) => {
      const article = articles.find((one) => String(one.articleId) === String(offer.articleId || "") && Math.abs(one.price - offer.unitPrice) < 0.005);
      return article ? Math.min(capacity, article.quantity) : 0;
    });
    add(shipping, articles, room, sum(room, (copies) => copies) === sum(articles, ({ quantity }) => quantity));
  }
  return boxes.filter(({ room }) => room.some(Boolean));
}

function boxCells(seller, box, own, { most, low }) {
  const copies = sum(box.room, (room) => room), top = sum(own.map((listing, index) => listing.price * box.room[index]), (part) => part);
  const rateAt = (value) => {
    const { applies, rate } = calculateTrusteeFee({ articleValue: value / 100, tracked: true, isRegistered: box.isRegistered === true, sellerLifetimeSales: seller.sellerLifetimeSales ?? seller.completedSales ?? null });
    return applies && seller.trusteeUnknown !== true ? rate : 0;
  };
  const cell = (fromValue, toValue) => ({ box, fromCopies: 1, toCopies: Math.min(most, copies), fromValue, toValue, fixed: cents(box.shipping), rate: rateAt(fromValue) });
  // The whole parcel, wherever its fee worked out again is not what the Wizard charged.
  const worked = cents(box.shipping) + feeAt({ rate: rateAt(top) }, top);
  const whole = box.charge !== null && copies <= most && cents(box.charge) !== worked
    && { box, fromCopies: copies, toCopies: copies, fromValue: top, toValue: top, fixed: cents(box.charge), rate: 0 };
  return [low < TRUSTEE_FROM && cell(low, Math.min(TRUSTEE_FROM - 1, top)), top >= TRUSTEE_FROM && cell(Math.max(low, TRUSTEE_FROM), top), whole].filter(Boolean);
}

// The cells of a parcel that no Wizard result showed.
function tableCells({ seller, sellerIndex, records, most, low, top }) {
  const costOf = (copies, value) => {
    const part = { sellerIndex, itemIndex: "any" };
    const cost = estimateSellerCost(seller, sellerIndex, [{ ...part, unitPrice: value / 100, requiredQuantity: 1 }, ...(copies > 1 ? [{ ...part, itemIndex: "rest", unitPrice: 0, requiredQuantity: copies - 1 }] : [])], records);
    if (!Number.isFinite(cost.totalCost)) return "";
    if (cost.trusteeSource === "parsed_exact") return `${cents(cost.totalCost)}|0`;
    return `${cents(cost.shippingValue)}|${cost.trusteeDebug.applies && !cost.trusteeUnknown ? cost.trusteeRate : 0}`;
  };
  const cuts = new Set([low, TRUSTEE_FROM]);
  for (const { raw = {}, ...record } of records.get(sellerIndex) || []) for (const name of VALUE_LIMITS) {
    const limit = Number(raw[name] ?? record[name]);
    if (Number.isFinite(limit) && limit > 0) cuts.add(cents(limit) + 1);
  }
  if (Number.isFinite(seller.trusteeValue)) cuts.add(cents(seller.articleValue)).add(cents(seller.articleValue) + 1);
  const starts = [...cuts].filter((cut) => cut >= low && cut <= top).sort((a, b) => a - b);
  const cells = [];
  for (const [index, fromValue] of starts.entries()) {
    const toValue = index + 1 < starts.length ? starts[index + 1] - 1 : top;
    let last = null;
    for (let copies = 1; copies <= most; copies += 1) {
      for (const [from, to, cost] of steps((value) => costOf(copies, value), fromValue, toValue)) {
        if (last && last.cost === cost && last.toCopies === copies - 1 && last.fromValue === from && last.toValue === to) { last.toCopies = copies; continue; }
        const [fixed, rate] = cost.split("|").map(Number);
        last = { cost, fixed, rate, fromCopies: copies, toCopies: copies, fromValue: from, toValue: to };
        if (cost) cells.push(last);
      }
    }
  }
  return cells;
}

// The parts of from–to in which costOf stays the same. The limits above are the known steps; this finds one that is not listed there.
function steps(costOf, from, to) {
  const first = costOf(from), last = costOf(to);
  if (first === last) return [[from, to, first]];
  let same = from, other = to;
  while (other - same > 1) {
    const middle = Math.floor((same + other) / 2);
    if (costOf(middle) === first) same = middle; else other = middle;
  }
  return [[from, same, first], ...steps(costOf, other, to)];
}

// Columns and rows in the arrays the solver reads (compressed by row).
function createModel() {
  const cost = [], upper = [], whole = [], rowLower = [], rowUpper = [], starts = [0], indices = [], values = [];
  return {
    size: () => cost.length,
    column(one) { cost.push(one.cost || 0); upper.push(one.upper); whole.push(one.whole ? 1 : 0); return cost.length - 1; },
    row(lower, high, entries) {
      for (const [column, value] of entries) { indices.push(column); values.push(value); }
      starts.push(indices.length); rowLower.push(lower); rowUpper.push(high);
      return rowLower.length - 1;
    },
    data: () => ({
      numCols: cost.length, numRows: rowLower.length, colCost: cost, colLower: cost.map(() => 0), colUpper: upper, rowLower, rowUpper, integrality: whole,
      matrix: { format: "csr", numRows: rowLower.length, numCols: cost.length, starts, indices, values }
    })
  };
}
