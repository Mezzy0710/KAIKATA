import { COUNTRY_OPTIONS, buildShippingIndex, formatMoney, parseMoney } from "./parser.mjs?v=20260924c";
import { parseObservedShipping } from "./shipping-calibration.mjs?v=20261218a";

const CARTFORGE_PAYLOAD_PREFIX = "CARTFORGE_CART=";

export function parseExtractedCartPayload(rawInput, shippingData = null) {
  const decoded = decodeCartForgePayload(rawInput);
  if (!decoded.ok) {
    return { ok: false, error: decoded.error || "Input is not a CartForge extracted cart payload." };
  }

  const warnings = Array.isArray(decoded.payload.warnings) ? decoded.payload.warnings.filter(Boolean) : [];
  const shippingIndex = buildShippingIndex(shippingData);
  const sellers = normalizeSellers(decoded.payload.sellers || [], warnings, shippingIndex, decoded.payload.extractedAt || null, decoded.payload.source || "");

  return {
    ok: true,
    parsed: {
      rawText: JSON.stringify(decoded.payload, null, 2),
      lineCount: 0,
      sellerCount: sellers.length,
      itemCount: sellers.reduce((sum, seller) => sum + seller.items.length, 0),
      sellers,
      cartOverview: [],
      warnings,
      shippingIndex: {
        loaded: shippingIndex.length > 0,
        recordCount: shippingIndex.length
      },
      source: decoded.payload.source || "cartforge-extracted-cart",
      sourceUrl: decoded.payload.url || decoded.payload.sourceUrl || "",
      extractedAt: decoded.payload.extractedAt || "",
      wizardCapturedAt: decoded.payload.source === "wizard-capture" ? decoded.payload.wizardCapturedAt || null : null,
      wizardSummary: decoded.payload.source === "wizard-capture" ? decoded.payload.wizardSummary || null : null,
      // The cart's wants list(s), read from each seller's wants link (extension ≥ 1.2).
      // Empty for older payloads: wants stock then falls back to the 24 h rule only.
      wantsListIds: readWantsListIds(decoded.payload, sellers)
    }
  };
}

function readWantsListIds(payload, sellers) {
  const ids = Array.isArray(payload.wantsListIds) ? payload.wantsListIds : sellers.map((seller) => seller.wantsListId);
  return [...new Set(ids.map((id) => cleanupValue(id)).filter(Boolean))];
}

export function decodeCartForgeHash(hashValue) {
  const hash = String(hashValue || "").replace(/^#/, "");
  const params = new URLSearchParams(hash);
  const payload = params.get("cartforge");
  return payload ? decodeCartForgePayload(payload) : { ok: false, error: "No cartforge payload found in URL hash." };
}

export function encodeCartForgePayload(payload) {
  return base64UrlEncode(JSON.stringify(payload));
}

export function decodeCartForgePayload(value) {
  const text = String(value || "").trim();
  if (!text) {
    return { ok: false, error: "No payload provided." };
  }

  const jsonText = text.startsWith(CARTFORGE_PAYLOAD_PREFIX)
    ? text.slice(CARTFORGE_PAYLOAD_PREFIX.length).trim()
    : text;

  const candidates = [];
  if (jsonText.startsWith("{")) {
    candidates.push(jsonText);
  }
  candidates.push(base64UrlDecode(jsonText));

  for (const candidate of candidates.filter(Boolean)) {
    try {
      const payload = JSON.parse(candidate);
      if (payload && Array.isArray(payload.sellers)) {
        return { ok: true, payload };
      }
    } catch {
      // Try the next representation.
    }
  }

  return { ok: false, error: "Payload is not valid CartForge cart JSON." };
}

function normalizeSellers(sellers, warnings, shippingIndex, extractedAt = null, payloadSource = "") {
  return sellers.map((seller, sellerIndex) => {
    const sellerName = cleanupValue(seller.sellerName) || `Seller ${sellerIndex + 1}`;
    const rawText = seller.rawText || "";
    const shippingMethod = normalizeShippingMethod(seller.shippingMethod || seller.shippingOption || rawText);
    const shippingValue = parseMoney(seller.shippingValue ?? seller.shippingCost ?? seller.shippingPrice) ?? readMoneyNear(rawText, /shipping|shipment|postage/i);
    const articleValue = parseMoney(seller.articleValue ?? seller.itemValue) ?? readMoneyNear(rawText, /article value|articles value|contents/i);
    const trusteeValue = parseMoney(seller.trusteeValue ?? seller.trusteeFee) ?? readSummaryTrustee(rawText);
    const total = parseMoney(seller.total ?? seller.totalValue) ?? readMoneyNear(rawText, /total|grand total|seller total/i);
    const items = normalizeItems(seller.items || [], sellerName, sellerIndex, warnings);
    const trackingStatus = normalizeTracking(seller.trackingStatus ?? seller.tracked);
    const countryInference = inferSellerCountry({
      explicitCountry: seller.sellerCountry || seller.country || seller.location,
      sellerName,
      shippingMethod,
      shippingValue,
      trackingStatus,
      shippingIndex
    });
    const sellerCountry = countryInference.country || "Unknown";

    if (seller.items && !items.length) {
      warnings.push(`${sellerName}: no usable item rows were extracted.`);
    }

    return {
      id: seller.id || (seller.sellerId ? `seller-${seller.sellerId}` : `seller-${sellerIndex + 1}`),
      sellerId: cleanupValue(seller.sellerId || seller.idSeller || ""),
      sellerName,
      sellerProfileUrl: cleanupValue(seller.sellerProfileUrl || seller.profileUrl || ""),
      shipmentId: cleanupValue(seller.shipmentId || seller.idShipment || ""),
      sellerType: cleanupValue(seller.sellerType || seller.type || ""),
      wantsUrl: cleanupValue(seller.wantsUrl || ""),
      wantsListId: cleanupValue(seller.wantsListId || ""),
      shippingMethod,
      shippingMethodRaw: cleanupValue(seller.shippingMethodRaw || shippingMethod),
      // Full dropdown as seen in the cart (selected method + category prices).
      observedShipping: parseObservedShipping(seller.shippingMethod || seller.shippingOption || rawText, extractedAt),
      trackingStatus,
      articleValue: articleValue ?? sumItems(items),
      shippingValue,
      trusteeValue,
      trusteeUnknown: seller.trusteeUnknown === true,
      shippingCostOverride: seller.shippingCostOverride !== null && seller.shippingCostOverride !== undefined && Number.isFinite(Number(seller.shippingCostOverride)) ? Number(seller.shippingCostOverride) : null,
      shippingCostObserved: seller.shippingCostObserved === true,
      total,
      sellerCountry,
      countrySource: countryInference.source,
      countryInference,
      items,
      rawText,
      sourceLine: null,
      source: seller.source || payloadSource || "page_extractor"
    };
  });
}

function normalizeItems(items, sellerName, sellerIndex, warnings) {
  const normalized = items.map((item, itemIndex) => {
    const cardName = cleanupValue(item.cardName || item.name);
    const rawSetName = cleanupValue(item.setName || item.set || item.expansion || "");
    const rawQuantity = item.quantity ?? item.qty;
    const parsedQuantity = rawQuantity === null || rawQuantity === undefined || rawQuantity === ""
      ? null
      : Number(rawQuantity);
    const quantity = Number.isInteger(parsedQuantity) && parsedQuantity > 0 ? parsedQuantity : null;
    const price = parseStructuredMoney(item.price ?? item.unitPrice ?? item.unit_price);

    if (!cardName) {
      warnings.push(`${sellerName}: item ${itemIndex + 1} is missing a card name.`);
    }
    if (price === null) {
      warnings.push(`${sellerName}: ${cardName || `item ${itemIndex + 1}`} is missing a price.`);
    }
    if (quantity === null) {
      warnings.push(`${sellerName}: ${cardName || `item ${itemIndex + 1}`} is missing or has an invalid quantity${item.articleId || item.idArticle ? ` (article ${item.articleId || item.idArticle})` : ""}.`);
    }
    for (const warning of Array.isArray(item.warnings) ? item.warnings : []) {
      const context = `${sellerName}: ${cardName || `item ${itemIndex + 1}`}${item.articleId || item.idArticle ? ` (article ${item.articleId || item.idArticle})` : ""}: ${warning}`;
      if (!warnings.includes(context)) warnings.push(context);
    }

    return {
      id: item.id || (item.articleId ? `article-${item.articleId}` : `item-${sellerIndex + 1}-${itemIndex + 1}`),
      articleId: cleanupValue(item.articleId || item.idArticle || ""),
      productId: cleanupValue(item.productId || item.idProduct || ""),
      productUrl: cleanupValue(item.productUrl || item.url || ""),
      cardName: cardName || "Unknown card",
      setName: /^#\d+[a-z]?$/i.test(rawSetName) ? "" : rawSetName,
      expansionId: cleanupValue(item.expansionId || item.expansion || ""),
      collectorNumber: cleanupValue(item.collectorNumber || (/^#\d+[a-z]?$/i.test(rawSetName) ? rawSetName : "")),
      rarity: normalizeRarity(item.rarity),
      rarityCode: cleanupValue(item.rarityCode || ""),
      condition: normalizeCondition(item.condition),
      conditionCode: cleanupValue(item.conditionCode || ""),
      language: cleanupValue(item.language || item.lang || ""),
      languageCode: cleanupValue(item.languageCode || ""),
      foil: typeof item.foil === "boolean" ? item.foil : null,
      signed: typeof item.signed === "boolean" ? item.signed : null,
      altered: typeof item.altered === "boolean" ? item.altered : null,
      extras: Array.isArray(item.extras) ? item.extras.map(cleanupValue).filter(Boolean) : [],
      quantity,
      price,
      comment: cleanupValue(item.comment || ""),
      rawLine: item.rawLine || buildRawLine(item),
      sourceLine: null,
      source: item.source || "cart",
      warnings: Array.isArray(item.warnings) ? item.warnings : []
    };
  });

  return dedupeItems(normalized).map((item) => ({
    ...item,
    id: item.id || `item-${sellerIndex + 1}`
  }));
}

function normalizeCountry(value) {
  const text = cleanupValue(value);
  if (!text) {
    return "Unknown";
  }

  const exact = COUNTRY_OPTIONS.find((country) => country.toLowerCase() === text.toLowerCase());
  return exact || text;
}

function parseStructuredMoney(value) {
  const parsed = parseMoney(value);
  if (parsed !== null) {
    return parsed;
  }

  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().replace(",", ".");
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) {
    return null;
  }

  const amount = Number.parseFloat(normalized);
  return Number.isFinite(amount) ? amount : null;
}

function normalizeTracking(value) {
  if (value === true) {
    return "tracked";
  }
  if (value === false) {
    return "untracked";
  }

  const text = String(value || "").toLowerCase();
  if (/untracked|no tracking|without tracking/.test(text)) {
    return "untracked";
  }
  if (/tracked|tracking|registered|insured/.test(text)) {
    return "tracked";
  }
  return "unknown";
}

function normalizeShippingMethod(value) {
  const text = cleanupValue(value);
  if (!text) {
    return "";
  }

  const lines = String(value || "").split(/\n+/).map((line) => cleanupValue(line)).filter(Boolean);
  const start = lines.findIndex((line) => /select shipping method|shipping method|shipment method/i.test(line));
  if (start >= 0) {
    const selected = lines.slice(start + 1, start + 8).find((line) => {
      return parseMoney(line) !== null && !/^(letter|tracked letter|tracked parcel|more shipping options)$/i.test(line);
    });
    if (selected) {
      return selected;
    }
  }

  return text;
}

function normalizeRarity(value) {
  const text = cleanupValue(value);
  const match = text.match(/\b(common|uncommon|rare|mythic|mythic rare)\b/i);
  return match ? match[1].replace(/\b\w/g, (char) => char.toUpperCase()) : text;
}

function normalizeCondition(value) {
  const text = cleanupValue(value);
  const normalized = text.toLowerCase();
  const aliases = {
    m: "Mint",
    mt: "Mint",
    nm: "Near Mint",
    "near mint": "Near Mint",
    ex: "Excellent",
    exc: "Excellent",
    excellent: "Excellent",
    gd: "Good",
    good: "Good",
    lp: "Light Played",
    "light played": "Light Played",
    pl: "Played",
    played: "Played",
    po: "Poor",
    poor: "Poor"
  };
  return aliases[normalized] || text || "Unknown";
}

function sumItems(items) {
  const total = items.reduce((sum, item) => sum + Number(item.quantity || 1) * Number(item.price || 0), 0);
  return Number.isFinite(total) ? total : null;
}

// The extension used to extract each cart row twice: once clean (multi-line rawLine)
// and once flattened ("1xFecundityFecundity#145EX00150,39 €1"), where a seller comment
// can glue onto the price and a 2x row can parse as quantity 1.
function isFlattenedRow(item) {
  const rawLine = String(item.rawLine || "");
  return !rawLine.includes("\n") && /^\d+x\S/i.test(rawLine);
}

function cardIdentityKey(item) {
  return [item.cardName, item.collectorNumber]
    .map((part) => String(part || "").toLowerCase().replace(/\s+/g, ""))
    .join("|");
}

function dedupeItems(items) {
  // Safety net for old payloads: drop a flattened copy whenever the seller has a clean
  // row for the same card and collector number, regardless of quantity or price.
  const cleanKeys = new Set(items.filter((item) => !isFlattenedRow(item)).map(cardIdentityKey));
  const withoutFlattenedCopies = items.filter((item) => !(isFlattenedRow(item) && cleanKeys.has(cardIdentityKey(item))));

  // Collapse exact repeats only. Same card and number with a different condition or
  // price are two real listings and must both stay.
  const byKey = new Map();
  withoutFlattenedCopies.forEach((item) => {
    const key = item.articleId
      ? `article:${item.articleId}`
      : [
        item.cardName,
        item.setName || item.collectorNumber,
        item.quantity,
        item.condition,
        item.price
      ].map((part) => String(part ?? "").toLowerCase().replace(/\s+/g, "")).join("|");
    const existing = byKey.get(key);
    if (!existing || itemScore(item) > itemScore(existing)) {
      byKey.set(key, item);
    }
  });

  return [...byKey.values()];
}

function itemScore(item) {
  return [
    item.condition && item.condition !== "Unknown" ? 4 : 0,
    item.price !== null ? 4 : 0,
    item.rawLine?.includes("\n") ? 3 : 0,
    item.setName ? 2 : 0,
    item.rarity ? 1 : 0
  ].reduce((sum, value) => sum + value, 0);
}

// The cart's per-seller summary lists "Shipping", an optional "Trustee Service" and "Total".
// A summary without a Trustee line means the cart charges none (0), not "unknown".
function readSummaryTrustee(text) {
  const match = String(text || "").match(/Shipping\s*\n\s*[\d.,]+\s*€\s*\n(?:\s*Trustee Service\s*\n\s*([\d.,]+)\s*€\s*\n)?\s*Total\s*\n\s*[\d.,]+\s*€/i);
  if (!match) {
    return null;
  }
  return match[1] === undefined ? 0 : parseMoney(match[1]);
}

function readMoneyNear(text, labelPattern) {
  const lines = String(text || "").split(/\n+/).map((line) => cleanupValue(line)).filter(Boolean);
  for (let index = 0; index < lines.length; index += 1) {
    if (!labelPattern.test(lines[index])) {
      continue;
    }

    const sameLineMoney = parseMoney(lines[index]);
    if (sameLineMoney !== null) {
      return sameLineMoney;
    }

    for (let offset = 1; offset <= 2; offset += 1) {
      const nextLineMoney = parseMoney(lines[index + offset]);
      if (nextLineMoney !== null) {
        return nextLineMoney;
      }
    }
  }
  return null;
}

function inferCountryFromSellerName(sellerName) {
  const suffix = String(sellerName || "").match(/([A-Z]{2})$/)?.[1];
  const aliases = {
    AT: "Austria",
    BE: "Belgium",
    CZ: "Czech Republic",
    DE: "Germany",
    ES: "Spain",
    FR: "France",
    IT: "Italy",
    NL: "Netherlands",
    PL: "Poland",
    PT: "Portugal",
    UK: "United Kingdom"
  };
  return aliases[suffix] || "";
}

function inferSellerCountry({ explicitCountry, sellerName, shippingMethod, shippingValue, trackingStatus, shippingIndex }) {
  const explicit = normalizeCountry(explicitCountry);
  if (explicit !== "Unknown") {
    return {
      country: explicit,
      source: "page_extractor",
      confidence: 1,
      ambiguous: false,
      matches: []
    };
  }

  const sellerNameCountry = inferCountryFromSellerName(sellerName);
  if (sellerNameCountry) {
    return {
      country: sellerNameCountry,
      source: "seller_name_suffix",
      confidence: 0.92,
      ambiguous: false,
      matches: []
    };
  }

  const alias = inferCountryByShippingAlias(shippingMethod);
  if (alias) {
    return {
      country: alias.country,
      source: "shipping_method_alias",
      confidence: alias.confidence,
      ambiguous: false,
      matches: []
    };
  }

  const matches = inferCountryByShippingData(shippingMethod, shippingValue, trackingStatus, shippingIndex);
  if (matches.length === 1) {
    return {
      country: matches[0].country,
      source: "shipping_data",
      confidence: matches[0].score,
      ambiguous: false,
      matches
    };
  }

  return {
    country: "",
    source: "unknown",
    confidence: 0,
    ambiguous: matches.length > 1,
    matches
  };
}

function inferCountryByShippingAlias(shippingMethod) {
  const method = String(shippingMethod || "");
  const aliases = [
    { pattern: /\bstandardbrief\b/i, country: "Germany", confidence: 0.95 },
    { pattern: /\blettre internationale\b/i, country: "France", confidence: 0.95 },
    { pattern: /\bcarta ordinaria\b/i, country: "Spain", confidence: 0.95 },
    { pattern: /\ba'? priority letter\b/i, country: "Greece", confidence: 0.9 }
  ];
  return aliases.find((alias) => alias.pattern.test(method)) || null;
}

function inferCountryByShippingData(shippingMethod, shippingValue, trackingStatus, shippingIndex) {
  if (!shippingMethod || !shippingIndex.length) {
    return [];
  }

  const methodTokens = tokenizeShippingMethod(shippingMethod);
  const matches = shippingIndex
    .map((record) => {
      const recordTokens = tokenizeShippingMethod(record.method);
      const sharedTokens = methodTokens.filter((token) => recordTokens.includes(token));
      const methodScore = sharedTokens.length / Math.max(recordTokens.length, 1);
      const priceMatches = shippingValue === null || record.price === null || Math.abs(record.price - shippingValue) < 0.005;
      const trackingMatches = trackingStatus === "unknown" || record.tracked === "unknown" || record.tracked === trackingStatus;
      const score = methodScore + (priceMatches ? 0.5 : 0) + (trackingMatches ? 0.25 : 0);
      return {
        country: record.country,
        method: record.method,
        score
      };
    })
    .filter((match) => match.score >= 1.4);

  const bestByCountry = new Map();
  matches.forEach((match) => {
    const existing = bestByCountry.get(match.country);
    if (!existing || match.score > existing.score) {
      bestByCountry.set(match.country, match);
    }
  });

  return [...bestByCountry.values()].sort((a, b) => b.score - a.score);
}

function tokenizeShippingMethod(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\bmax\.?\s*weight\b.*$/i, " ")
    .replace(/[^a-z\u00c0-\u017f]+/gi, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2)
    .filter((token) => !["letter", "priority", "tracked", "tracking", "regular", "small", "parcel"].includes(token));
}

function buildRawLine(item) {
  return [
    item.quantity ? `${item.quantity}x` : "",
    item.cardName || item.name || "",
    item.setName || item.set || "",
    item.rarity || "",
    item.condition || "",
    item.price !== undefined ? formatMoney(parseMoney(item.price) ?? 0) : ""
  ].filter(Boolean).join(" | ");
}

function cleanupValue(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function base64UrlEncode(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value) {
  try {
    const padded = String(value || "").replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(String(value || "").length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}
