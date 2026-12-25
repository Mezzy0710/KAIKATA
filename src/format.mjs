// Money, country and field formatting and coercion. Pure: no DOM, no state.
import { formatMoney, parseMoney, COUNTRY_OPTIONS } from "./parser.mjs?v=20261225y2";

export function formatExtractedAtClock(iso) {
  if (!iso || typeof iso !== "string") {
    return "";
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return "";
  }
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function offerSubtotal(offers) {
  return offers.reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1) * Number(offer.unitPrice || 0), 0);
}

export function roundMoney(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

// Flag emojis come from a hardcoded internal map and are safe to render without escapeHtml.
export function countryFlag(countryName) {
  const FLAGS = {
    "germany": "🇩🇪", "italy": "🇮🇹", "france": "🇫🇷", "spain": "🇪🇸",
    "poland": "🇵🇱", "netherlands": "🇳🇱", "united kingdom": "🇬🇧",
    "austria": "🇦🇹", "belgium": "🇧🇪", "portugal": "🇵🇹",
    "czech republic": "🇨🇿", "slovakia": "🇸🇰", "hungary": "🇭🇺",
    "romania": "🇷🇴", "bulgaria": "🇧🇬", "greece": "🇬🇷",
    "croatia": "🇭🇷", "sweden": "🇸🇪", "finland": "🇫🇮",
    "denmark": "🇩🇰", "norway": "🇳🇴"
  };
  return FLAGS[String(countryName || "").toLowerCase().trim()] ?? "";
}

export function formatSavings(value) {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount)) {
    return "Needs review";
  }
  if (Math.abs(amount) < 0.005) {
    return "EUR 0.00";
  }
  return amount > 0 ? formatMoney(amount) : `+${formatMoney(Math.abs(amount))}`;
}

export function formatEstimatedMoney(value) {
  if (value === null || value === undefined || value === "") return "Needs review";
  return Number.isFinite(Number(value)) ? formatMoney(value) : "Needs review";
}

export function coerceSellerField(field, value) {
  if (["articleValue", "shippingValue", "trusteeValue", "total"].includes(field)) {
    return parseMoney(value) ?? 0;
  }
  return value;
}

export function coerceItemField(field, value) {
  if (field === "quantity") {
    const parsed = String(value).trim() === "" ? null : Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }
  if (field === "price") {
    const text = String(value).trim();
    if (!text) return null;
    const parsed = parseMoney(text);
    if (parsed !== null) return parsed;
    const normalized = text.replace(",", ".");
    return /^\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : null;
  }
  return value;
}

export function moneyInputValue(value) {
  return value === null || value === undefined || Number.isNaN(Number(value)) ? "" : Number(value).toFixed(2);
}

export function countryOptions() {
  return COUNTRY_OPTIONS;
}
