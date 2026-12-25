import { parseMoney } from "./parser.mjs?v=20261225m7";

export const DESTINATION_COUNTRY = "Germany";
export const TRACKED_VALUE_THRESHOLD = 25;
export const SHIPPING_DATA_INCLUDES_CARDMARKET_FEE = true;
export const TRUSTEE_VALUE_THRESHOLD = 25;
export const REGISTERED_TRUSTEE_RATE = 0.01;
export const TRACKED_TRUSTEE_RATE = 0.005;

export function calculateShippingCost({ shippingRecords, country, cardCount, orderValue, destinationCountry = DESTINATION_COUNTRY }) {
  const trackedRequired = moneyToCents(orderValue) >= moneyToCents(TRACKED_VALUE_THRESHOLD);
  const estimatedWeight = estimateShipmentWeight(cardCount);
  const normalizedCountry = normalizeCountryForLookup(country);
  const normalizedDestination = normalizeCountryForLookup(destinationCountry);

  if (!normalizedCountry || normalizedCountry === "unknown") {
    return unresolvedShipping({
      country,
      cardCount,
      orderValue,
      estimatedWeight,
      trackedRequired,
      reason: `Country unknown: ${country || "Unknown"}`
    });
  }

  const rows = (shippingRecords || [])
    .filter((record) => {
      const recordCountry = normalizeCountryForLookup(record.country);
      const destination = normalizeCountryForLookup(record.destination || destinationCountry);
      return recordCountry === normalizedCountry && (!destination || destination === normalizedDestination);
    })
    .filter((record) => Number.isFinite(Number(record.price)));

  if (!rows.length) {
    return unresolvedShipping({
      country,
      cardCount,
      orderValue,
      estimatedWeight,
      trackedRequired,
      reason: `No shipping rows found for ${country || "Unknown"}`
    });
  }

  const eligible = rows
    .filter((record) => {
      if (trackedRequired && !recordIsTracked(record)) {
        return false;
      }

      const maxValue = recordNumber(record, ["max_value_eur", "maxValueEur", "max_value", "maxValue", "max_order_value", "maxOrderValue"]);
      if (Number.isFinite(maxValue) && maxValue > 0 && Number(orderValue || 0) > maxValue + 0.005) {
        return false;
      }

      const maxWeight = recordNumber(record, ["max_weight_g", "maxWeightG", "maxWeight", "weight_g", "weight"]);
      if (Number.isFinite(maxWeight) && maxWeight <= 0 && estimatedWeight > 0) {
        return false;
      }
      if (Number.isFinite(maxWeight) && maxWeight > 0 && estimatedWeight > maxWeight + 0.005) {
        return false;
      }

      return true;
    })
    .sort((left, right) => Number(left.price) - Number(right.price) || Number(recordIsTracked(left)) - Number(recordIsTracked(right)));

  // Rows marked fallbackOnly (the table rows of a seller whose own shipping dropdown was
  // read, see shipping-calibration.mjs) only count when none of the seller's own rows fits.
  const ownRows = eligible.filter((record) => !record.fallbackOnly);
  const pool = ownRows.length ? ownRows : eligible;
  const selected = pool[0];
  if (!selected) {
    return unresolvedShipping({
      country,
      cardCount,
      orderValue,
      estimatedWeight,
      trackedRequired,
      candidateCount: rows.length,
      reason: trackedRequired
        ? "No valid tracked option matched value and weight."
        : "No valid option matched value and weight."
    });
  }

  return {
    ok: true,
    cost: roundMoney(Number(selected.price)),
    basePrice: Number(selected.price),
    cardmarketFeeValue: 0,
    method: selected.method,
    tracked: recordIsTracked(selected),
    isRegistered: recordPaysFullTrusteeRate(selected),
    country,
    cardCount,
    orderValue: roundMoney(orderValue),
    estimatedWeight,
    trackedRequired,
    eligibleCount: pool.length,
    candidateCount: rows.length,
    cardmarketFeeIncluded: SHIPPING_DATA_INCLUDES_CARDMARKET_FEE,
    reason: trackedRequired
      ? "Tracked required because order value is at least EUR 25.00."
      : "Tracking not required below EUR 25.00."
  };
}

// Cardmarket's published letter limits (help.cardmarket.com/en/ShippingCosts):
// up to 20 g = max 4 cards, up to 50 g = max 17 cards, up to 100 g = max 40 cards.
// Above 40 cards there is no published limit; 11 + 2.22 g/card is a linear fit
// through those points and only an estimate.
// Known gap: tiers between those steps are not reachable. Austria's 75 g tracked letter
// is only picked for up to 17 cards (18–40 cards count as 100 g → parcel), which
// overestimates rather than underestimates shipping.
export function estimateShipmentWeight(cardCount) {
  const cards = Math.max(0, Number(cardCount || 0));
  if (cards === 0) return 0;
  if (cards <= 4) return 20;
  if (cards <= 17) return 50;
  if (cards <= 40) return 100;
  return Math.round((11 + 2.22 * cards) * 10) / 10;
}

export function calculateTrusteeFee({ articleValue, shippingMethod, tracked = false, isRegistered = false, sellerLifetimeSales = null }) {
  const normalizedArticleValue = roundMoney(articleValue);
  const hasLowSalesData = sellerLifetimeSales !== null && sellerLifetimeSales !== undefined && sellerLifetimeSales !== "" && Number.isFinite(Number(sellerLifetimeSales));
  const lowSalesTrigger = hasLowSalesData && Number(sellerLifetimeSales) < 5;
  const valueTrigger = moneyToCents(normalizedArticleValue) >= moneyToCents(TRUSTEE_VALUE_THRESHOLD);
  const applies = valueTrigger || lowSalesTrigger;
  const methodCategory = classifyTrusteeMethod(shippingMethod, tracked);
  const registered = isRegistered === true;
  const rate = registered ? REGISTERED_TRUSTEE_RATE : TRACKED_TRUSTEE_RATE;

  if (!applies) {
    return {
      applies: false,
      fee: 0,
      rawFee: 0,
      rate,
      methodCategory,
      isRegistered: registered,
      articleValue: normalizedArticleValue,
      valueTrigger,
      lowSalesTrigger,
      sellerLifetimeSales: hasLowSalesData ? Number(sellerLifetimeSales) : null,
      salesTriggerEvaluated: hasLowSalesData,
      reason: hasLowSalesData
        ? "Trustee not applied: article value below EUR 25.00 and seller has at least 5 completed sales."
        : "Trustee not applied: article value below EUR 25.00 and seller lifetime sales are unknown."
    };
  }

  const rawFee = normalizedArticleValue * rate;
  // Rounded up to the cent, in whole numbers: 28.00 × 0.01 is 0.28000000000000004 as a fraction,
  // which rounded up to 0.29.
  const fee = Math.ceil(moneyToCents(normalizedArticleValue) * Math.round(rate * 10000) / 10000) / 100;

  return {
    applies: true,
    fee: roundMoney(fee),
    rawFee,
    rate,
    methodCategory,
    isRegistered: registered,
    articleValue: normalizedArticleValue,
    valueTrigger,
    lowSalesTrigger,
    sellerLifetimeSales: hasLowSalesData ? Number(sellerLifetimeSales) : null,
    salesTriggerEvaluated: hasLowSalesData,
    reason: valueTrigger
      ? "Trustee applied because article value is at least EUR 25.00."
      : "Trustee applied because seller has fewer than 5 completed sales."
  };
}

export function recordIsTracked(record) {
  return record?.tracked === true || record?.tracked === "tracked";
}

// Which methods pay 1 % and which 0.5 %. Cardmarket's fee table says "0,5% to 1% of the order's total article
// value (depending on the selected shipping method)", rounded up to the next cent, so at least 0.01 €. It does not
// say which method costs what. That comes from real carts and Wizard results (September and December 2026):
//   1 %    every tracked letter, and the tracked parcels Cardmarket lists for orders up to 150 € (Italy
//          "Posteminibox Exprès", 0.72 € on 71.85 €; Spain "Paq Light Internacional", 0.41 € on 41.00 €)
//   0.5 %  the parcels listed up to 500 € or more (DHL Paket, Bpost Parcel, DPD, a 3 kg "registered" parcel)
// Never seen: a parcel with a limit between 150 and 500 €. It counts as 0.5 %.
// calculateShippingCost reports this as isRegistered, the flag calculateTrusteeFee turns into 1 %.
export const FULL_TRUSTEE_RATE_MAX_VALUE = 150;

export function recordPaysFullTrusteeRate(record) {
  if (recordIsRegistered(record) || recordIsTrackedLetter(record)) return true;
  if (!recordIsTracked(record)) return false;
  // A price read from a seller's dropdown carries an assumed limit; the calibration says what it knows.
  const known = record?.raw?.full_trustee_rate;
  if (typeof known === "boolean") return known;
  const maxValue = recordNumber(record, ["max_value_eur", "maxValueEur", "max_value", "maxValue", "max_order_value", "maxOrderValue"]);
  return maxValue > 0 && maxValue <= FULL_TRUSTEE_RATE_MAX_VALUE;
}

export function recordIsTrackedLetter(record) {
  return recordIsTracked(record) && Boolean(record?.raw?.is_letter ?? record?.is_letter);
}

export function recordIsRegistered(record) {
  const raw = record?.raw || {};
  const value = raw.isRegistered
    ?? raw.is_registered
    ?? raw.registered
    ?? raw.registeredMail
    ?? raw.registered_mail
    ?? raw.isRegisteredMail
    ?? raw.is_registered_mail
    ?? raw.registration
    ?? raw.registration_type
    ?? raw.registrationType
    ?? record?.isRegistered
    ?? record?.is_registered
    ?? record?.registered;

  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return value === 1;
  }
  const text = String(value ?? "").toLowerCase().trim();
  if (!text) {
    return false;
  }
  return ["true", "yes", "y", "1", "registered", "registered_mail", "registered-mail"].includes(text);
}

function unresolvedShipping(details) {
  return {
    ok: false,
    cost: Number.POSITIVE_INFINITY,
    basePrice: Number.POSITIVE_INFINITY,
    cardmarketFeeValue: 0,
    method: "",
    tracked: details.trackedRequired,
    eligibleCount: 0,
    candidateCount: details.candidateCount || 0,
    cardmarketFeeIncluded: SHIPPING_DATA_INCLUDES_CARDMARKET_FEE,
    ...details
  };
}

function recordNumber(record, keys) {
  const raw = record.raw || {};
  for (const key of keys) {
    const value = raw[key] ?? record[key];
    if (value === null || value === undefined || value === "") {
      continue;
    }
    const direct = Number(value);
    if (Number.isFinite(direct)) {
      return direct;
    }
    const parsed = parseMoney(value);
    if (parsed !== null) {
      return parsed;
    }
  }
  return Number.NaN;
}

export function normalizeCountryForLookup(value) {
  const text = String(value || "").toLowerCase().trim();
  if (!text) {
    return "";
  }
  if (text === "luxemburg") {
    return "luxembourg";
  }
  if (text === "deutschland") {
    return "germany";
  }
  return text;
}

function roundMoney(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function moneyToCents(value) {
  return Math.round(Number(value || 0) * 100);
}

function classifyTrusteeMethod(method, tracked) {
  const text = normalizeMethodText(method);
  const letterLike = /\b(letter|brief|brievenbus|mail|raccomandata|einschreiben|lettera)\b/.test(text);
  const parcelLike = /\b(parcel|paket|paeckchen|packet|colissimo|minibox|delivery|dpd|dhl|gls|dao|paq|package)\b/.test(text);
  const internationalLike = /\b(international|internacional|internationale|internazionale|int)\b/.test(text);
  const insuredLike = /\b(insured|insurance|versicher|assicur|secure|secur|seguro|ad valorem|wert)\b/.test(text);
  const priorityLike = /\b(priority|express|expres|expr[eè]s|fast)\b/.test(text);
  const signedLike = /\b(signed|signature|signed for)\b/.test(text);
  const registeredLike = /\b(registered|regist|raccomandata|einschreiben|suivie)\b/.test(text);

  if (parcelLike) {
    if (insuredLike) {
      return "parcel_insured";
    }
    if (priorityLike) {
      return "parcel_priority";
    }
    if (internationalLike && tracked) {
      return "parcel_international_tracked";
    }
    if (internationalLike) {
      return "parcel_international";
    }
    if (tracked) {
      return "parcel_tracked";
    }
    return "parcel_standard";
  }

  if (letterLike || !parcelLike) {
    if (signedLike) {
      return "letter_signed";
    }
    if (registeredLike) {
      return "letter_registered";
    }
    if (tracked) {
      return "letter_basic_tracked";
    }
    if (text.includes("standard") || text.includes("basic")) {
      return "letter_standard";
    }
    return "letter_basic";
  }

  return "default";
}

function normalizeMethodText(method) {
  return String(method || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
