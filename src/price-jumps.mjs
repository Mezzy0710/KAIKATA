// Sudden price jumps of single cards with their likely reason, from the public file jumps.json. Pure.
//
//   { version: 1, lastDay, since, rulesSince, jumps: [{ card, day, from, up, moved, versions, reasons }] }
//
// card: Cardmarket's card ID (idMetacard). day: when the jump was noticed; from: the day it was compared
// with. moved: how many of the versions (printing and finish) went the same way. reasons: a ban, unban or
// new printing shortly before: { kind, format, day }, with texts made here from fixed words. Or an article a
// daily web search found: { kind: "report", day, text, url }, day = published. Its sentence is outside text: it
// is checked here and only shown as text. The timing fits, which is no proof. The amounts come from the price
// line on screen, never from the file.
import { PriceFileError } from "./price-files.mjs";

export const RECENT_DAYS = 14;           // marked in the lists and on Home
const OLD_ARTICLE_DAYS = 14;             // an article this much older than the move says so
const RUN_DAYS = 21;                     // a jump goes on for up to three weeks
const MOVED = 0.1, MOVED_EUR = 0.2;      // below that the line on screen did not jump
const NEAR_DAYS = 5;                     // a missing price is taken from up to five days before
const MAX_JUMPS = 5000;

const FORMATS = { standard: "Standard", pioneer: "Pioneer", modern: "Modern", legacy: "Legacy", vintage: "Vintage", pauper: "Pauper", commander: "Commander" };
const RULES = { banned: "it was banned in", restricted: "it was restricted to one copy in", unbanned: "it was unbanned in", unrestricted: "it may be played without restriction again in" };

const euro = (value) => `€${value.toFixed(2)}`; // no panel module here: the extension's worker loads this too
const gap = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;
const isDay = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));
const count = (value) => Number.isInteger(value) && value > 0;
const shortDay = (day) => new Date(day).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const longDay = (day) => new Date(day).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

// One plain sentence, no markup and no address. The same rules as in the archive (src/move-reasons.mjs there), change both.
const isSentence = (text) => typeof text === "string" && text.length >= 10 && text.length <= 60 && /^[A-Z0-9][A-Za-zÀ-ÖØ-öø-ÿ0-9 ,'’:+&/()-]*$/.test(text) && !text.includes("//");
function isArticle(url) {
  if (typeof url !== "string" || url.length > 200) return false;
  try {
    const { href, protocol, username, password, port, search, hash, pathname } = new URL(url);
    return href === url && protocol === "https:" && !username && !password && !port && !search && !hash && pathname.length > 5;
  } catch { return false; }
}
const siteOf = (url) => new URL(url).hostname.replace(/^www\./, "");

/** The checked content of jumps.json. A kind of reason this KAIKATA does not know is left out. */
export function readJumps(bytes) {
  let file;
  try { file = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new PriceFileError("damaged", "The jumps are not JSON"); }
  if (file?.version !== 1) throw new PriceFileError("version", `Jumps version ${file?.version}`);
  const good = (jump) => count(jump?.card) && isDay(jump.day) && isDay(jump.from) && jump.from < jump.day && typeof jump.up === "boolean" && count(jump.moved) && count(jump.versions) && Array.isArray(jump.reasons);
  if (!Array.isArray(file.jumps) || file.jumps.length > MAX_JUMPS || !file.jumps.every(good)) throw new PriceFileError("damaged", "The jumps have another format");
  const known = (reason) => isDay(reason?.day) && (reason.kind === "printing" || (reason.kind === "report" && isSentence(reason.text) && isArticle(reason.url)) || (Object.hasOwn(RULES, reason.kind) && Object.hasOwn(FORMATS, reason.format)));
  return {
    rulesSince: isDay(file.rulesSince) ? file.rulesSince : "",
    jumps: file.jumps.map(({ card, day, from, up, moved, versions, reasons }) => ({
      card, day, from, up, moved, versions, reasons: reasons.filter(known).map(({ kind, format = "", day: on, text, url }) => (kind === "report" ? { kind, format: "", day: on, text, url } : { kind, format, day: on }))
    }))
  };
}

function priceOn(days, prices, day) {
  for (let i = days.length - 1; i >= 0; i--) if (days[i] <= day && Number.isFinite(prices[i])) return gap(days[i], day) <= NEAR_DAYS ? prices[i] : null;
  return null;
}

// The whole move in this line: from just before the jump to its furthest price within three weeks.
function moveOf(days, prices, jump) {
  const before = priceOn(days, prices, jump.from);
  if (!before) return { before: null, end: null, endDay: "", visible: false };
  let end = before, endDay = jump.from;
  days.forEach((day, i) => {
    if (day > jump.from && gap(jump.from, day) <= RUN_DAYS && Number.isFinite(prices[i]) && (prices[i] - end) * (jump.up ? 1 : -1) > 0) { end = prices[i]; endDay = day; }
  });
  return { before, end, endDay, visible: Math.abs(end / before - 1) >= MOVED && Math.abs(end - before) >= MOVED_EUR - 1e-9 };
}

/**
 * The newest jump of a card within this price line: one the line itself shows, otherwise one of other versions
 * (`visible: false`). Null without any. `at`: the place of its mark in the line, `ago`: days before the end.
 */
export function jumpIn(stored, metacardId, days, prices) {
  const found = (stored?.jumps || []).filter((jump) => String(jump.card) === String(metacardId) && jump.from >= days[0] && jump.day <= days.at(-1))
    .map((jump) => ({ ...jump, ...moveOf(days, prices, jump), ago: gap(jump.day, days.at(-1)) })).sort((a, b) => a.ago - b.ago);
  const jump = found.find((one) => one.visible) || found[0];
  if (!jump) return null;
  let at = days.indexOf(jump.day);
  while (at < days.length - 1 && !Number.isFinite(prices[at])) at++;
  return { ...jump, at: jump.visible && Number.isFinite(prices[at]) ? at : null };
}

export const jumpHeadline = ({ up, visible, before, end, day }) => (visible
  ? `${up ? "Rose" : "Fell"} suddenly by ${euro(Math.abs(end - before))} around ${shortDay(day)}`
  : `Other versions of this card ${up ? "rose" : "fell"} suddenly around ${shortDay(day)}`);

const SHORT = { printing: "New printing", banned: "Banned in", restricted: "Restricted in", unbanned: "Unbanned in", unrestricted: "No longer restricted in" };
/** A few words for a list; the list itself must say that a reason only fits in time. */
export const jumpReason = ({ reasons: [reason], day }) => (!reason ? `No known reason, ${shortDay(day)}`
  : reason.kind === "report" ? `Possibly: ${reason.text}` : reason.kind === "printing" ? SHORT.printing : `${SHORT[reason.kind]} ${FORMATS[reason.format]}`);

/** The article behind a possible reason: { site, url, when }. Null without one. */
export function jumpSource({ reasons, from }) {
  const article = reasons.find(({ kind }) => kind === "report");
  if (!article) return null;
  const weeks = Math.round(gap(article.day, from) / 7);
  return { site: siteOf(article.url), url: article.url, when: `${longDay(article.day)}${gap(article.day, from) > OLD_ARTICLE_DAYS ? `, about ${weeks} weeks before this move` : ""}` };
}

/** The newest jump of each card in the last two weeks, newest first. lastDay: the end of the price lines. */
export function recentJumps(stored, lastDay) {
  const cards = new Map();
  for (const jump of [...(stored?.jumps || [])].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0))) {
    if (jump.day <= lastDay && gap(jump.day, lastDay) <= RECENT_DAYS && !cards.has(jump.card)) cards.set(jump.card, jump);
  }
  return [...cards.values()];
}

/**
 * What is known about a jump, the reason first. Facts and how sure they are, no advice.
 * otherLine: the line on screen is not of the printing whose price is shown.
 */
export function jumpDetails(jump, rulesSince = "") {
  const { up, visible, before, end, endDay, moved, versions, reasons, day, otherLine } = jump;
  const lines = [];
  for (const reason of reasons) {
    lines.push(reason.kind === "report" ? `Possible reason: ${reason.text}. An article says so, but that is no proof.`
      : reason.kind === "printing"
        ? `Possible reason: a new printing came to Cardmarket on ${longDay(reason.day)}, so more copies may be on offer. The timing fits, but that is no proof.`
        : `Likely reason: ${RULES[reason.kind]} ${FORMATS[reason.format]} on ${longDay(reason.day)}. The timing fits, but that is no proof.`);
  }
  if (!reasons.length) {
    lines.push(`No known reason: ${rulesSince && day < rulesSince ? `our list of bans only starts on ${longDay(rulesSince)}` : up ? "no unban shortly before" : "no ban or new printing shortly before"}. In our test, about 1 in 4 such moves was probably coincidence.`);
  }
  lines.push(visible ? `From ${euro(before)} to ${euro(end)}, reached on ${longDay(endDay)}.`
    : otherLine ? "The line shown here is of the other printings."
      : before === null ? "This printing has no price from before that move." : "The price shown here hardly moved.");
  const compared = moved < versions ? `${moved} of the ${versions}` : versions === 2 ? "Both" : `All ${versions}`;
  lines.push(moved > 1 ? `${compared} versions compared (printings, regular and foil) moved the same way${reasons.length ? ", so one odd sale is unlikely to be behind it" : ""}.`
    : "Only one version had clearly moved when this was noticed, so one odd sale may be behind it.");
  return lines;
}
