// Calibrates Cardmarket's official shipping table with what the cart itself shows.
// Pure: no DOM, no app state. The result is a per-seller list of shipping rows that
// calculateShippingCost searches ("cheapest eligible row"), so shipping stays dynamic in
// weight and order value.
//
// Rule for a seller whose shipping dropdown was read (seller.observedShipping), S4.0:
//   1. The seller's own rows are the selected method plus the Letter / Tracked Letter /
//      Tracked Parcel entries of the dropdown, at the prices the dropdown shows. A method the
//      seller does not list is never used, even when the country table has a cheaper one
//      (Seller06 lists only a DPD tracked parcel for 8,80 EUR; the Italian table letter at
//      4,88 EUR is not offered to this buyer).
//   2. The country table stays in the list as fallbackOnly rows. calculateShippingCost uses
//      them only when none of the seller's own rows is eligible for the subset, which can
//      only happen for a subset heavier or more valuable than the dropdown shows (e.g. extra
//      wants-page cards at this seller): there the dropdown cannot say, the table can.
//   3. Lighter subsets: the dropdown shows what fits the cart's weight, so a lighter weight
//      bracket of an offered kind of method (same tracked/letter class as an entry the seller
//      lists) can exist without being listed. Table rows of an offered class whose weight limit
//      lies below the cart's weight therefore stay fully eligible; a dropdown at the cart's
//      weight could not have shown them. Table rows the dropdown WOULD have shown (limit at or
//      above the cart's weight) but did not, and rows of a class the seller does not list at
//      all (Seller06 lists no letter), stay fallbackOnly: the seller was seen not to offer them.
//   4. From 25 EUR order value Cardmarket only offers tracked methods, so a dropdown read at a
//      cart value >= 25 EUR says nothing about untracked methods. If it lists none, the table's
//      untracked rows stay eligible (they can only win below 25 EUR). A cart below 25 EUR that
//      lists no untracked method really has none (Seller06, 9,03 EUR).
//   5. The price a seller's dropdown shows is that seller's price. The table row it corrects is only an
//      estimate for sellers of that country without a price of their own for the method; if several
//      sellers disagree (currency conversion timing), the estimate is the higher price.
//   6. A seller whose offers carry Cardmarket's sign for tracked shipping only (seller.trackedOnly) gets no
//      untracked row from the table. An untracked price that was seen at this seller stays.
//   Sellers without a dropdown (pasted text) or with only a threshold offer ("free over 100 EUR")
//   keep the plain table rows, as before.
//
// Why cart observations are safe to reuse: every offer the optimizer can pick is already
// in the cart, so in any plan a seller ships at most its current cart card count, and
// therefore at most its current weight (wants-page candidates can exceed it, see 2.).
// Exception: threshold offers ("Free shipping over 100€"). Those only exist *because*
// the cart value is high and would wrongly make smaller subsets free, so they are ignored.
import { TRACKED_VALUE_THRESHOLD, estimateShipmentWeight, recordIsTracked, normalizeCountryForLookup, recordPaysFullTrusteeRate } from "./shipping.mjs?v=20261228a1";

const PRICE_EPSILON = 0.005;
const PRICED_LINE = /^(.*?)\s*\(\s*([\d.,]+)\s*€\s*\)\s*(?:max\.?\s*weight:?\s*([\d.,]+)\s*g)?\s*$/i;
const CATEGORY_KEYS = {
  "letter": "letter",
  "tracked letter": "trackedLetter",
  "tracked parcel": "trackedParcel"
};
// Assumptions for category rows, which carry no limits in the dropdown: value caps per
// category (Letter: untracked mail tops out at the €25 tracking threshold; Tracked Letter
// €100 and Tracked Parcel €500 match the common caps in Cardmarket's table).
const CATEGORY_RULES = {
  letter: { label: "Letter", tracked: false, isLetter: true, maxValue: 25 },
  trackedLetter: { label: "Tracked Letter", tracked: true, isLetter: true, maxValue: 100 },
  trackedParcel: { label: "Tracked Parcel", tracked: true, isLetter: false, maxValue: 500 }
};
const THRESHOLD_OFFER = /\b(free|gratis|kostenlos|frei)\b|\b(over|above|ab|from|über|ueber)\s*\d|>\s*\d/i;

// Parses a seller's shipping dropdown text, e.g.
//   Select shipping method
//   Regular Letter (2,27 €) max. Weight: 50g   <- selected method
//   No tracking                                <- its tracking status
//   Letter (2,27 €)                            <- category entries: assumed to be the
//   Tracked Letter (5,20 €)                       cheapest option of that category for
//   Tracked Parcel (26,89 €)                      the current cart contents
// Returns null when the text has no dropdown at all (e.g. pasted-text carts).
export function parseObservedShipping(text, observedAt = null) {
  const lines = String(text || "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const start = lines.findIndex((line) => /select shipping method/i.test(line));
  if (start < 0) {
    return null;
  }

  const categories = { letter: null, trackedLetter: null, trackedParcel: null };
  let selected = null;
  for (let index = start + 1; index < lines.length; index += 1) {
    const match = lines[index].match(PRICED_LINE);
    if (!match) {
      continue;
    }
    const name = match[1].trim();
    const price = parseEuro(match[2]);
    const categoryKey = CATEGORY_KEYS[name.toLowerCase()];
    if (categoryKey && match[3] === undefined) {
      categories[categoryKey] = price;
      continue;
    }
    if (!selected) {
      selected = {
        method: name,
        price,
        maxWeightG: match[3] !== undefined ? parseEuro(match[3]) : null,
        tracked: readTracked(lines[index + 1], name)
      };
    }
  }

  return { selected, categories, observedAt: observedAt || null };
}

export function buildSellerShippingRecords({ shippingRecords = [], sellers = [], cartCardCountBySeller = new Map() }) {
  const corrections = [];
  const ignored = [];
  const records = shippingRecords.map((record) => ({ ...record }));
  const countryKey = (value) => normalizeCountryForLookup(value);

  // 1. Country price updates (rule 5): the selected method matches a table row exactly.
  const observationsByRow = new Map();
  const matchedRowBySeller = new Map();
  sellers.forEach((seller, sellerIndex) => {
    const selected = seller.observedShipping?.selected;
    if (!selected || !Number.isFinite(selected.price)) {
      return;
    }
    if (isThresholdOffer(selected)) {
      ignored.push({ country: seller.sellerCountry, sellerName: seller.sellerName, method: selected.method, observedPrice: selected.price, reason: "threshold_offer" });
      return;
    }
    const row = records.find((record) => (
      countryKey(record.country) === countryKey(seller.sellerCountry) &&
      normalizeMethod(record.method) === normalizeMethod(selected.method) &&
      rowNumber(record, "max_weight_g") === selected.maxWeightG
    ));
    if (!row) {
      return;
    }
    matchedRowBySeller.set(sellerIndex, row);
    if (!observationsByRow.has(row)) {
      observationsByRow.set(row, []);
    }
    observationsByRow.get(row).push({ price: selected.price, sellerName: seller.sellerName });
  });

  observationsByRow.forEach((observations, row) => {
    const tablePrice = Number(row.price);
    const chosen = Math.max(...observations.map((observation) => observation.price));
    const distinct = [...new Set(observations.map((observation) => observation.price))]
      .filter((price) => Math.abs(price - tablePrice) > PRICE_EPSILON);
    distinct.forEach((price) => corrections.push({
      country: row.country,
      sellerName: null,
      method: row.method,
      maxWeightG: rowNumber(row, "max_weight_g"),
      tablePrice,
      observedPrice: price,
      kind: "price_update",
      applied: price === chosen, // to the country's row
      observedBy: observations.filter((observation) => observation.price === price).map((observation) => observation.sellerName)
    }));
    if (Math.abs(chosen - tablePrice) > PRICE_EPSILON) {
      row.price = chosen;
      row.raw = { ...(row.raw || {}), price: chosen };
      row.calibrated = true;
    }
  });

  // 2. Seller rows from the dropdown; the table rows follow as fallbackOnly (see header).
  const recordsBySellerIndex = new Map();
  const restricted = [];
  sellers.forEach((seller, sellerIndex) => {
    const countryRows = records.filter((record) => countryKey(record.country) === countryKey(seller.sellerCountry))
      .map((record) => (record === matchedRowBySeller.get(sellerIndex) ? withPrice(record, seller.observedShipping.selected.price) : record));
    const baseRows = (countryRows.length ? countryRows : records).filter((record) => seller.trackedOnly !== true || recordIsTracked(record));
    const sellerRows = [];
    const observed = seller.observedShipping;
    const tableCountry = countryRows[0]?.country || seller.sellerCountry;
    const cartWeight = estimateShipmentWeight(cartCardCountBySeller.get(sellerIndex) ?? seller.items?.length ?? 0);
    const addRow = (row) => {
      const duplicate = sellerRows.some((existing) => (
        Math.abs(existing.price - row.price) < PRICE_EPSILON && rowClass(existing) === rowClass(row)
      ));
      if (!duplicate) {
        sellerRows.push(row);
      }
    };

    const selected = observed?.selected;
    const selectedUsable = selected && Number.isFinite(selected.price) && selected.price > 0 && !isThresholdOffer(selected);
    if (selectedUsable) {
      const matchedRow = matchedRowBySeller.get(sellerIndex);
      if (matchedRow) {
        addRow({ ...withPrice(matchedRow, selected.price), sellerIndex, observedInCart: true, fallbackOnly: false });
      } else {
        const tracked = Boolean(selected.tracked);
        const isLetter = selectedIsLetter(selected, observed.categories, tracked);
        addRow(makeRow({
          country: tableCountry,
          sellerIndex,
          method: selected.method,
          price: selected.price,
          tracked,
          isLetter,
          maxWeightG: selected.maxWeightG ?? cartWeight,
          maxValue: maxValueFor(tracked, isLetter)
        }));
        corrections.push({ country: tableCountry, sellerName: seller.sellerName, method: selected.method, maxWeightG: selected.maxWeightG ?? cartWeight, tablePrice: null, observedPrice: selected.price, kind: "seller_method" });
      }
    }

    const skippedPrice = observed?.selected && isThresholdOffer(observed.selected) ? observed.selected.price : null;
    Object.entries(CATEGORY_RULES).forEach(([key, rule]) => {
      const price = observed?.categories?.[key];
      if (!Number.isFinite(price)) {
        return;
      }
      if (price <= 0 || price === skippedPrice) {
        ignored.push({ country: tableCountry, sellerName: seller.sellerName, method: rule.label, observedPrice: price, reason: "threshold_offer" });
        return;
      }
      const tableRow = cheapestCategoryRow(countryRows, rule, cartWeight);
      const tablePrice = tableRow ? Number(tableRow.price) : null;
      addRow(makeRow({
        country: tableCountry,
        sellerIndex,
        method: rule.label,
        price,
        tracked: rule.tracked,
        isLetter: rule.isLetter,
        maxWeightG: cartWeight,
        maxValue: rule.maxValue,
        // At the table's price it is the table's method, which decides the trustee rate.
        fullTrusteeRate: tableRow && Math.abs(price - tablePrice) < PRICE_EPSILON ? recordPaysFullTrusteeRate(tableRow) : undefined
      }));
      if (tablePrice === null || price < tablePrice - PRICE_EPSILON) {
        corrections.push({ country: tableCountry, sellerName: seller.sellerName, method: rule.label, maxWeightG: cartWeight, tablePrice, observedPrice: price, kind: "category_cheaper" });
      }
    });

    if (sellerRows.length) {
      restricted.push({ sellerName: seller.sellerName, methods: sellerRows.map((row) => row.method) });
    }
    // Rules 3 and 4 (see header): which table rows stay fully eligible next to the seller's own.
    const offeredClasses = new Set(sellerRows.map(rowClass));
    const untrackedHidden = Number(seller.articleValue) >= TRACKED_VALUE_THRESHOLD
      && !sellerRows.some((row) => !row.tracked);
    const staysEligible = (row) => {
      if (untrackedHidden && !(row.tracked === true || row.tracked === "tracked")) return true;
      const maxWeight = rowNumber(row, "max_weight_g");
      return offeredClasses.has(rowClass(row)) && maxWeight !== null && maxWeight < cartWeight;
    };
    recordsBySellerIndex.set(sellerIndex, [
      ...sellerRows,
      ...baseRows.map((row) => (sellerRows.length ? { ...row, fallbackOnly: !staysEligible(row) } : row))
    ]);
  });

  return { recordsBySellerIndex, corrections, ignored, restricted };
}

const withPrice = (row, price) => ({ ...row, price, raw: { ...(row.raw || {}), price } });

function cheapestCategoryRow(rows, rule, cartWeight) {
  return rows
    .filter((row) => Boolean(row.tracked === true || row.tracked === "tracked") === rule.tracked)
    .filter((row) => Boolean(row.raw?.is_letter ?? row.is_letter) === rule.isLetter)
    .filter((row) => {
      const maxWeight = rowNumber(row, "max_weight_g");
      return maxWeight === null || maxWeight >= cartWeight;
    })
    .reduce((best, row) => (!best || Number(row.price) < Number(best.price) ? row : best), null);
}

function makeRow({ country, sellerIndex, method, price, tracked, isLetter, maxWeightG, maxValue, fullTrusteeRate }) {
  const raw = { method, tracked, max_value: maxValue, max_weight_g: maxWeightG, price, is_letter: isLetter, observedInCart: true, ...(typeof fullTrusteeRate === "boolean" ? { full_trustee_rate: fullTrusteeRate } : {}) };
  return {
    id: `cart-${sellerIndex}-${normalizeMethod(method).replace(/\s+/g, "-")}`,
    country,
    destination: "Germany",
    method,
    tracked,
    price,
    max_value: maxValue,
    max_weight_g: maxWeightG,
    is_letter: isLetter,
    observedInCart: true,
    sellerIndex,
    raw
  };
}

function rowClass(row) {
  return `${Boolean(row.tracked === true || row.tracked === "tracked")}:${Boolean(row.raw?.is_letter ?? row.is_letter)}`;
}

function maxValueFor(tracked, isLetter) {
  if (!tracked) return CATEGORY_RULES.letter.maxValue;
  return isLetter ? CATEGORY_RULES.trackedLetter.maxValue : CATEGORY_RULES.trackedParcel.maxValue;
}

// The dropdown lists the selected method and then the category prices; a category price equal
// to the selected price tells which category the method belongs to (Seller10's 10,75 EUR
// "Brievenbuspakje" is the Tracked Letter entry although it allows 500 g). Without such a
// match, fall back to the weight limit / method name.
function selectedIsLetter(selected, categories = {}, tracked) {
  const same = (value) => Number.isFinite(value) && Math.abs(value - selected.price) < PRICE_EPSILON;
  if (tracked && same(categories.trackedLetter)) return true;
  if (tracked && same(categories.trackedParcel)) return false;
  if (!tracked && same(categories.letter)) return true;
  return selected.maxWeightG !== null && selected.maxWeightG !== undefined
    ? selected.maxWeightG <= 100
    : /letter|brief|lettre|carta|lettera/i.test(selected.method);
}

function isThresholdOffer(selected) {
  return Number(selected.price) <= 0 || THRESHOLD_OFFER.test(String(selected.method || ""));
}

function readTracked(line, method) {
  if (/^no tracking$/i.test(String(line || "").trim())) return false;
  if (/^tracked$/i.test(String(line || "").trim())) return true;
  return /tracked|registered|einschreiben|insured|suivi|raccomandata|certificad/i.test(method);
}

function rowNumber(row, key) {
  const value = row.raw?.[key] ?? row[key];
  const number = Number(value);
  return value === null || value === undefined || value === "" || !Number.isFinite(number) ? null : number;
}

function normalizeMethod(method) {
  return String(method || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();
}

// "2,27" → 2.27, "1.234,56" → 1234.56, "2.27" → 2.27
function parseEuro(value) {
  const text = String(value || "").trim();
  const normalized = text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text;
  const number = Number.parseFloat(normalized);
  return Number.isFinite(number) ? number : null;
}
