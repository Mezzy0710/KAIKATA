// Reads a pasted deck: one card per line with a number, as Archidekt and other deck sites export it. Pure.
// Sets, collector numbers, categories, labels and finishes may stay in the line; only the number and the name count.
// Nothing is dropped in silence: a line that is no known card comes back in `unknown`.
import { cardNameKey } from './upcoming-printings.mjs';
import { playable } from './price-hit.mjs';

const MOST_COPIES = 999;
export const isBasic = name => /^(snow-covered )?(plains|island|swamp|mountain|forest|wastes)$/i.test(String(name));
const isToken = name => /\btoken\b(\s*\(.*\))?$/i.test(name);

// Both sides of a card, however the slashes are written, then the front alone.
const keysOf = name => {
  const both = cardNameKey(String(name).replace(/[’‘`]/g, "'").replace(/\s*\/+\s*/g, ' // '));
  return [...new Set([both, both.split(' / ')[0], cardNameKey(name)])].filter(Boolean);
};

const finders = new WeakMap();
/**
 * The cards of Cardmarket's product list by name, as { find(name), startingWith(text) }.
 * find: { id, name } with Cardmarket's own spelling, or null. guide: the stored daily prices.
 */
export function cardFinder(guide) {
  if (!finders.has(guide)) finders.set(guide, createFinder(guide));
  return finders.get(guide);
}
function createFinder(guide) {
  const whole = new Map(), front = new Map();
  // Cardmarket has a few cards twice under one name: the one with more versions is meant.
  const put = (map, key, card) => {
    const before = map.get(key);
    if (!before || (before.id !== card.id && playable(guide, card.id).length > playable(guide, before.id).length)) map.set(key, card);
  };
  for (const [id, listed] of Object.entries(guide?.names || {})) {
    const name = listed.replace(/""/g, '"'); // the product list doubles them
    if (isToken(name)) continue;
    const [key, first] = keysOf(name);
    if (!key) continue;
    put(whole, key, { id, name });
    if (first && first !== key) put(front, first, { id, name });
  }
  return {
    find: name => { const keys = keysOf(name); return keys.map(key => whole.get(key)).find(Boolean) || keys.map(key => front.get(key)).find(Boolean) || null; },
    startingWith(text, most = 10) {
      const wanted = cardNameKey(text), found = [];
      if (wanted.length > 2) for (const [key, card] of whole) if (key.startsWith(wanted)) found.push(card.name);
      return found.sort((a, b) => a.length - b.length || a.localeCompare(b)).slice(0, most);
    }
  };
}

const ASIDE = /^(maybe ?board|side ?board|considering)\b/i;
// "Ramp (12)", "// Lands", "Commander:", "[Maybeboard{noDeck}]" → the words alone.
const heading = line => line.replace(/^(\/\/|#)+/, '').replace(/\(\d+\)|\{[^}]*\}|[:[\]]/g, '').trim();
const isHeading = line => /:$|\(\d+\)$|^\[.*\]$/.test(line) || ASIDE.test(heading(line)) || /^(commanders?|deck|main ?deck|main ?board|companion)$/i.test(heading(line));
// "[Maybeboard{noDeck}{noPrice},Ramp]" → its categories. Only the first one decides where the card is.
const categories = line => (line.match(/\[[^\]]*\]/g) || []).flatMap(one => one.slice(1, -1).split(',')).map(one => one.trim());
const bare = text => text.replace(/\^[^^]*\^/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/\*[a-z]+\*/gi, ' ').replace(/\s#.*$/, '')
  .replace(/\s\([a-z0-9][a-z0-9:_-]{1,11}\)(\s+[^\s(]+)?\s*$/i, '').replace(/\s+/g, ' ').trim();

/**
 * cards: [{ id, name, qty }] in the order of the list, each card once. commander: names.
 * left: copies on the maybeboard, the sideboard, or tokens. unknown: [{ qty, text }], every line that is no known card.
 */
export function readDeckList(text, { find }) {
  const lines = String(text ?? '').split(/\r?\n/).map(line => line.trim());
  const counted = lines.some(line => /^\d+\s*x?\s/i.test(line));
  const cards = new Map(), unknown = [], commander = new Set();
  let aside = false, leads = false, left = 0, alone = true; // alone: nothing stands directly above the line
  for (const line of lines) {
    const above = alone;
    alone = !line;
    if (!line) continue;
    if (/^(\/\/|#)/.test(line)) { aside = ASIDE.test(heading(line)); leads = /^commander/i.test(heading(line)); alone = true; continue; }
    const [, side, number, rest] = line.match(/^(sb:\s*)?(?:(\d+)\s*x?\s+)?(.*)$/i);
    const after = !number && rest.match(/^(.+?)\s+x(\d+)$/i), name = bare(after ? after[1] : rest);
    const card = find(after ? after[1] : rest) || (name && find(name)) || null;
    if (!card && !number && !after && (isHeading(line) || (counted && above))) {
      aside = ASIDE.test(heading(line)) || /\{nodeck\}/i.test(line); leads = /^commander/i.test(heading(line));
      continue;
    }
    const qty = Math.min(MOST_COPIES, Number(number || after?.[2]) || 1), own = categories(line);
    if (aside || side || /\{nodeck\}/i.test(own[0]) || ASIDE.test(own[0]) || (!card && isToken(name))) { left += qty; continue; }
    if (!card) { unknown.push({ qty, text: name || line }); continue; }
    const known = cards.get(card.id);
    if (known) known.qty = Math.min(MOST_COPIES, known.qty + qty); else cards.set(card.id, { ...card, qty });
    if (leads || own.some(one => /^commander\b/i.test(one))) commander.add(card.name);
  }
  return { cards: [...cards.values()], commander: [...commander], left, unknown };
}
