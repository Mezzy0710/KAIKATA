// How often cards are played in tournaments, and when sets leave Standard, from the public file play.json. Pure.
//
//   { version: 1, source, link, from, to, decks: { legacy: 2671 }, cards: { "<oracle ID>": { legacy: 260 } },
//     rotation: { day, staying: ["fdn", …] } }
//
// decks: published paper decks of the last 12 months per format; a format is only listed when it has enough of
// them. cards: in how many of those decks a card is, from 1 % on. The key is Scryfall's ID of the card
// (oracle_id), which card-facts.mjs knows. TopDeck.gg must be named wherever a figure is shown.
import { PriceFileError } from "./price-files.mjs";

const NAMES = { standard: "Standard", pioneer: "Pioneer", modern: "Modern", legacy: "Legacy", pauper: "Pauper", vintage: "Vintage", premodern: "Premodern" };
const MAX_CARDS = 40000;
export const PLAY_CREDIT = Object.freeze({ name: "TopDeck.gg", url: "https://topdeck.gg" });

const isDay = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));
const count = (value) => Number.isInteger(value) && value > 0;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The checked content of play.json. A format this KAIKATA does not know is left out. */
export function readPlay(bytes) {
  let file;
  try { file = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new PriceFileError("damaged", "The tournament totals are not JSON"); }
  if (file?.version !== 1) throw new PriceFileError("version", `Tournament totals version ${file?.version}`);
  const damaged = () => new PriceFileError("damaged", "The tournament totals have another format");
  const { from, to, decks, cards, rotation } = file;
  if (!isDay(from) || !isDay(to) || !isObject(decks) || !isObject(cards) || Object.keys(cards).length > MAX_CARDS) throw damaged();
  if (!isDay(rotation?.day) || !Array.isArray(rotation.staying) || !rotation.staying.length || !rotation.staying.every((set) => typeof set === "string")) throw damaged();
  const formats = Object.keys(decks).filter((format) => Object.hasOwn(NAMES, format));
  if (!formats.every((format) => count(decks[format]))) throw damaged();
  const kept = {};
  for (const [id, counts] of Object.entries(cards)) {
    if (!isObject(counts)) throw damaged();
    const own = formats.filter((format) => Object.hasOwn(counts, format));
    if (!own.every((format) => count(counts[format]) && counts[format] <= decks[format])) throw damaged();
    if (own.length) kept[id] = Object.fromEntries(own.map((format) => [format, counts[format]]));
  }
  return { from, to, decks: Object.fromEntries(formats.map((format) => [format, decks[format]])), cards: kept, rotation: { day: rotation.day, staying: [...rotation.staying] } };
}

const list = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** { formats: [{ name, share }], measured, unmeasured }: share in percent, most played first; the names of the formats as text. */
export function playedIn(play, oracleId) {
  if (!play || !oracleId) return null;
  const known = Object.keys(play.decks), counts = play.cards[oracleId] || {};
  return {
    formats: known.filter((format) => counts[format]).map((format) => ({ name: NAMES[format], share: counts[format] / play.decks[format] * 100 })).sort((a, b) => b.share - a.share),
    measured: list(known.map((format) => NAMES[format])),
    unmeasured: list(Object.keys(NAMES).filter((format) => !known.includes(format)).map((format) => NAMES[format]))
  };
}

/**
 * What the next Standard rotation does to a card: { day, days, leaves }, or null when it is not in Standard,
 * the day has passed, or nothing is known. sets: codes of the sets the card is out in.
 */
export function rotationOf(play, { standard, sets }, today) {
  if (!standard || !sets.length || !play?.rotation || play.rotation.day <= today) return null;
  const { day, staying } = play.rotation;
  return { day, days: Math.round((Date.parse(day) - Date.parse(today)) / 86400000), leaves: !sets.some((set) => staying.includes(set)) };
}
