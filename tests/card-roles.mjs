// What a card does, read from its rules text. Invented cards; the wording is how Magic cards are worded.
import assert from "node:assert/strict";
import { roleFact, roleOf } from "../src/card-roles.mjs";

const role = (oracle_text, over = {}) => roleOf({ type_line: "Sorcery", cmc: 3, oracle_text, ...over });
const cases = {
  free: ["If you control a commander, you may cast this spell without paying its mana cost.\nCounter target noncreature spell.", "You may exile a blue card from your hand rather than pay this spell's mana cost.", "You may pay {0} rather than pay this spell’s mana cost."],
  tutorAny: ["Search your library for a card, put that card into your hand, then shuffle.", "Search your library for a card, then shuffle and put that card on top."],
  tutorCreature: ["Search your library for a green creature card with mana value X or less, put it onto the battlefield, then shuffle."],
  tutorOther: ["Search your library for an artifact or enchantment card, reveal it, then shuffle and put that card on top."],
  extraTurn: ["Take an extra turn after this one.", "Target player takes an extra turn after this one."],
  untapAll: ["Untap all permanents you control during each other player's untap step."],
  costLess: ["Instant and sorcery spells you cast cost {1} less to cast."],
  treasureAgain: ["Whenever an opponent draws a card, that player may pay {2}. If the player doesn't, you create a Treasure token."],
  staxOpponents: ["Your opponents can't cast spells during your turn."],
  stax: ["Players can't gain life."],
  landRamp: ["Search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle."],
  "": ["Draw two cards.", "Whenever an opponent casts a spell, you may draw a card.", "Creatures you control gain hexproof and indestructible until end of turn.", "{T}: Add {C}{C}.",
    "You may pay {W}{U}{B}{R}{G} rather than pay this spell's mana cost.", "This spell costs {1} less to cast for each creature you control.", "Create a Treasure token.",
    "Gain control of target player during that player's next turn. After that turn, that player takes an extra turn.", "Flying (Search your library for a card, then shuffle.)", "Search your library for a basic land card, reveal it, put it into your hand, then shuffle.", ""]
};
for (const [wanted, texts] of Object.entries(cases)) for (const text of texts) assert.equal(role(text), wanted, text);

const gear = { type_line: "Artifact — Equipment" };
assert.equal(role("Equipped creature gets +2/+2 and has protection from red and from blue.\nEquip {2}", gear), "strongGear");
assert.equal(role("Equipped creature has shroud.\nEquip {1}", gear), "protectGear");
assert.equal(role("Equipped creature gets +2/+2.\nEquip {2}", gear), "");
assert.deepEqual([2, 3, undefined].map((cmc) => role("Counter target spell.", { cmc })), ["counterspell", "", ""], "only a cheap one costs clearly more");
assert.equal(role("Counter target activated ability.", { cmc: 1 }), "");
// Not measured, so no line: lands and the Reserved List.
assert.equal(role("{T}, Sacrifice this land: Search your library for a Forest card, put it onto the battlefield, then shuffle.", { type_line: "Land" }), "");
assert.equal(role("Search your library for a card, put that card into your hand, then shuffle.", { reserved: true }), "");
// Two sides: the text of both, and a back that is a land does not matter.
const sides = { type_line: "Legendary Artifact // Land", oracle_text: undefined, cmc: 4, card_faces: [{ oracle_text: "Red spells you cast cost {1} less to cast." }, { oracle_text: "{T}: Add {R}." }] };
assert.equal(roleOf(sides), "costLess");
assert.equal(roleOf({}), "");

for (const id of Object.keys(cases).filter(Boolean).concat("strongGear", "protectGear", "counterspell")) {
  const { text, times } = roleFact(id);
  assert.ok(times >= 1.5 && text && !/[.€]/.test(text), id);
}
assert.equal(roleFact(""), null);
console.log("✓ what a card does: rules text, no line without a clear role");
