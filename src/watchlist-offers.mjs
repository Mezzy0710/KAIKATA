import { acceptedLanguages, validateWatchEntry } from "./watchlist.mjs";

const DAY = 24 * 60 * 60 * 1000;
const grades = ["M", "NM", "EX", "GD", "LP", "PL", "PO"];
const names = ["mint", "near mint", "excellent", "good", "light played", "played", "poor"];
const countries = new Intl.DisplayNames(["en"], { type: "region" });
const languages = new Intl.DisplayNames(["en"], { type: "language" });

function text(value) {
  if (typeof value !== "string") return null;
  const clean = value.trim().toLowerCase();
  return !clean || ["unknown", "?", "n/a", "any"].includes(clean) ? null : clean;
}

function language(value) {
  const name = text(value);
  return /^[a-z]{2}$/.test(name) ? text(languages.of(name)) : name;
}

function country(value) {
  const name = text(value);
  if (name === "czech republic") return "czechia";
  return /^[a-z]{2}$/.test(name) ? text(countries.of(name.toUpperCase())) : name;
}

function grade(value) {
  const code = text(value)?.toUpperCase();
  const index = grades.indexOf(code === "MT" ? "M" : code);
  const rank = index < 0 ? names.indexOf(text(value)) : index;
  return rank < 0 ? null : rank;
}

function identifier(value) {
  return Number.isSafeInteger(value) && value > 0 ? String(value) : text(value);
}

function freshness(at, now) {
  const time = typeof at === "string" ? Date.parse(at) : NaN;
  if (!Number.isFinite(time) || !Number.isFinite(now) || time > now) return "invalid-time";
  return now - time >= DAY ? "stale" : null;
}

function evaluate(rule, offer, capturedAt, now, { checkUnitTarget = true, checkQuantity = true } = {}) {
  const rejected = [];
  const uncertain = [];
  function check(field, actual, expected, passes = (a, b) => a === b) {
    if (actual == null || expected == null) uncertain.push(field);
    else if (!passes(actual, expected)) rejected.push(field);
  }

  const { printing, filters } = rule;
  const product = identifier(offer.productId ?? offer.idProduct);
  const meta = identifier(offer.metacardId ?? offer.idMetacard);
  if (printing.productId) check("product", product, identifier(printing.productId));
  // A printing the watch leaves out. An offer that does not say which it is cannot be told apart.
  if (printing.excluded) check("printing", product, printing.excluded, (id, out) => !out.includes(id));
  if (printing.metacardId && (!printing.productId || meta)) {
    check("metacard", meta, identifier(printing.metacardId));
  }
  if (printing.expansion) check("expansion", text(offer.expansion), text(printing.expansion));
  if (printing.name) check("printing-name", text(offer.cardName), text(printing.name));
  check("foil", offer.foil === true || offer.foil === false ? offer.foil : null, rule.finish === "foil");
  if (filters.condition) check("condition", grade(offer.conditionCode || offer.condition), grade(filters.condition), (a, b) => a <= b);
  const spoken = acceptedLanguages(filters);
  if (spoken.length) check("language", language(offer.language), spoken.map(language), (one, list) => list.includes(one));
  if (filters.sellerCountry) check("country", country(offer.sellerCountry), country(filters.sellerCountry));
  if (filters.reputationMin !== undefined) {
    const score = offer.sellerReputation;
    check("reputation", Number.isFinite(score) && score >= 0 && score <= 100 ? score : null,
      filters.reputationMin, (a, b) => a >= b);
  }

  const cents = Number.isFinite(offer.price) ? Math.round(offer.price * 100) : null;
  const unitCents = Number.isSafeInteger(cents) && cents > 0 && cents / 100 === offer.price ? cents : null;
  if (checkUnitTarget) check("price", unitCents, rule.targetCents, (a, b) => a <= b);
  else if (unitCents === null) uncertain.push("price");
  const available = !offer.stockUnknown && Number.isSafeInteger(offer.available) && offer.available >= 0
    ? offer.available : null;
  if (checkQuantity) check("quantity", available, rule.quantity, (a, b) => a >= b);
  else if (available === null) uncertain.push("quantity");
  const time = offer.capturedAt ?? capturedAt;
  const issue = freshness(time, now);
  if (issue) uncertain.push(issue);
  if (!text(offer.sellerName)) uncertain.push("seller");
  const articleId = identifier(offer.idArticle ?? offer.articleId);
  if (!articleId) uncertain.push("article");
  const status = rejected.length ? "rejected" : uncertain.length ? "review" : "match";
  return { status, rejected, uncertain, articleId, seller: offer.sellerName ?? null,
    unitCents, available, requested: rule.quantity, capturedAt: time,
    productPath: offer.productPath ?? null, offerUrl: offer.offerUrl ?? null };
}

// A5 uses the same printing and filter checks as A4 but applies its price ceiling to
// the delivered basket and allocates stock across several watches itself. Keep A4's
// one-listing/full-quantity/unit-price contract in matchWatchOffers below unchanged.
export function inspectWatchOffer(entry, offer, capturedAt, now) {
  const rule = validateWatchEntry(entry);
  return evaluate(rule, offer ?? {}, capturedAt, now, { checkUnitTarget: false, checkQuantity: false });
}

// One rule and one user capture. Never aggregate listings or infer coverage outside this capture.
export function matchWatchOffers(entry, capture, now) {
  const rule = validateWatchEntry(entry);
  const result = { ruleId: rule.id, checkedAt: now, requiresFreshCheck: true, gaps: [], rows: [] };
  if (rule.paused || rule.targetBasis !== "unit") {
    return { ...result, status: rule.paused ? "paused" : "delivered-unsupported" };
  }
  if (!Array.isArray(capture?.offers) || capture.isChallenge) {
    return { ...result, status: "unavailable", gaps: ["missing-capture"] };
  }
  if (capture.stoppedReason || (capture.totalPages ?? capture.meta?.pages) > (capture.pagesFetched ?? 1)
      || (capture.hits ?? capture.meta?.hits) > capture.offers.length) result.gaps.push("partial-capture");
  if (capture.capturedAt != null || !capture.offers.length) {
    const issue = freshness(capture.capturedAt, now);
    if (issue) result.gaps.push(issue);
  }
  for (const offer of capture.offers) {
    const row = evaluate(rule, offer ?? {}, capture.capturedAt, now);
    for (const gap of result.gaps) {
      if (gap !== "partial-capture" && !row.uncertain.includes(gap)) row.uncertain.push(gap);
    }
    if (row.uncertain.length && row.status === "match") row.status = "review";
    result.rows.push(row);
  }
  const status = result.rows.some(row => row.status === "match") ? "match"
    : result.rows.some(row => row.status === "review") ? "review"
    : result.gaps.length ? "unavailable" : "no-match";
  return { ...result, status };
}
