// What a card does, read from its own rules text, and how much more cards that do the same cost on average. Pure.
// Only roles that clearly make a difference are here; card draw, mana rocks and protection for everything did
// not (docs/card-roles.md). A card without a clear role gets no line. Never from community labels.
const plain = text => String(text || '').replace(/\([^)]*\)/g, ' ').replace(/’/g, "'");
const some = pattern => ({ lines }) => lines.some(line => pattern.test(line));
const protection = /(?:equipped|enchanted) creature (?:gets|has|gains) [^."]*\b(?:hexproof|shroud|indestructible|protection from)/i;
const guards = ({ type, lines }) => /Equipment|Aura/.test(type) && lines.some(line => protection.test(line));

// times: the average price against cards of the same rarity, age, mana cost and number of sets. Measured on
// 27 Dec 2026 with Cardmarket's usual prices, without lands and Reserved List cards. The highest one that fits is shown.
const ROLES = [
  { id: 'free', times: 3.1, text: 'can be cast without paying mana', fits: ({ lines }) => lines.some(line => /cast this spell without paying its mana cost/i.test(line) || (/rather than pay this spell's mana cost/i.test(line) && !/pay \{(?!0\})/i.test(line))) },
  { id: 'tutorAny', times: 2.8, text: 'finds any card in your deck', fits: some(/search your library for (?:a|two|three|up to \w+|x) cards?(?:,| and\b)/i) },
  { id: 'strongGear', times: 2.2, text: 'makes a creature stronger and protects it', fits: card => guards(card) && card.lines.some(line => /(?:equipped|enchanted) creature gets \+[1-9X]/i.test(line)) },
  { id: 'protectGear', times: 2.2, text: 'protects the creature it is attached to', fits: guards },
  { id: 'extraTurn', times: 2.2, text: 'can give you extra turns', fits: some(/(?<!that player )takes? (?:an|two|that many) extra turns?/i) },
  { id: 'tutorCreature', times: 2.2, text: 'finds a creature in your deck', fits: some(/search your library for (?:an?|up to \w+|x|two|any number of) (?:[\w'-]+ )*?creature(?: or [\w ]+)? cards?\b/i) },
  { id: 'tutorOther', times: 2.1, text: 'finds a certain kind of card in your deck', fits: some(/search your library for (?:an?|up to \w+) (?:[\w'-]+ |, )*?(?:artifact|enchantment|instant|sorcery|planeswalker|equipment|aura)(?:[\w ,]*)? cards?\b/i) },
  { id: 'untapAll', times: 2, text: 'untaps many cards at once', fits: some(/untap all (?:[\w-]+ )*?(?:creatures|lands|permanents|artifacts)/i) },
  { id: 'counterspell', times: 1.7, text: 'counters a spell for 2 mana or less', fits: ({ mana, lines }) => mana <= 2 && lines.some(line => /\bcounter target (?!.*\bability\b(?!.*spell))[^.]*spell/i.test(line)) },
  { id: 'costLess', times: 1.7, text: 'makes some of your spells cheaper to cast', fits: some(/\bspells?(?: you cast| of the chosen type)[^.]*costs? \{[^}]+\}(?:\{[^}]+\})* less/i) },
  { id: 'treasureAgain', times: 1.7, text: 'makes Treasures again and again', fits: some(/^(?:(?:whenever|at the beginning)\b|[^"]*(?:\{T\}|\{\d\})[^".]*: ).*create[^.]*treasure token/i) },
  { id: 'staxOpponents', times: 1.6, text: 'limits what your opponents can do', fits: some(/^(?:each opponent|your opponents|opponents|spells your opponents)[^.]*(?:can't|cost \{\d\} more)/i) },
  { id: 'stax', times: 1.6, text: 'limits what all players can do', fits: some(/^(?:players|each player|noncreature spells)[^.]*(?:can't|cost \{\d\} more)/i) },
  { id: 'landRamp', times: 1.5, text: 'puts lands from your deck onto the battlefield', fits: some(/search your library for [^.]*\b(?:land|forest|plains|island|swamp|mountain)\b[^.]*\bonto the battlefield/i) }
];

export function rolesOf({ type, text, mana }) {
  const card = { type, mana, lines: plain(text).split('\n').map(line => line.trim()).filter(Boolean) };
  return ROLES.filter(role => role.fits(card)).map(role => role.id);
}

/** card: one printing as Scryfall sends it. The ID of what it does that costs most, or ''. Lands and Reserved List cards were not measured. */
export function roleOf(card) {
  const faces = card.card_faces?.length ? card.card_faces : [card], type = card.type_line || faces.map(face => face?.type_line || '').join(' // ');
  if (card.reserved === true || /\bLand\b/.test(type.split(' // ')[0])) return '';
  return rolesOf({ type, text: faces.map(face => face?.oracle_text || '').join('\n'), mana: Number(card.cmc ?? 99) })[0] || '';
}

/** What the screen says about a role: { text, times }, or null. */
export const roleFact = id => { const role = ROLES.find(one => one.id === id); return role ? { text: role.text, times: role.times } : null; };
