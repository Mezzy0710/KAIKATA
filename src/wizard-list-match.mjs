// Which of the wants lists read so far a Wizard result was made from. The Wizard page names no
// list, so its articles are held against each list with the rules the plan uses. Pure.
import { normalizeOfferKey } from "./offer-groups.mjs?v=20261225y4";
import { candidateOfferEligible } from "./offer-demand-adapter.mjs?v=20261225y4";
import { captureAge } from "./page-captures.mjs?v=20261225y4";

// Every copy needs a row that accepts it, and a row takes at most the copies it wants.
export function listFits(sellers, list) {
  const wants = Array.isArray(list?.wants) ? list.wants : [];
  const room = wants.map((want) => (Number.isInteger(want.quantity) && want.quantity > 0 ? want.quantity : 0));
  const copies = (sellers || []).flatMap((seller) => (seller.items || []).flatMap((item) => {
    const rows = wants.flatMap((want, index) => (
      room[index] && normalizeOfferKey(want.cardName) === normalizeOfferKey(item.cardName) && candidateOfferEligible({ want, offer: item }) ? [index] : []));
    return Array.from({ length: Math.max(1, Math.trunc(Number(item.quantity)) || 1) }, () => rows);
  }));
  if (!copies.length || copies.length > room.reduce((sum, count) => sum + count, 0)) return false;

  // Bipartite matching: a copy may push another one to its next possible row.
  const taken = wants.map(() => []);
  const place = (copy, tried) => copies[copy].some((row) => {
    if (tried.has(row)) return false;
    tried.add(row);
    if (taken[row].length < room[row]) { taken[row].push(copy); return true; }
    const at = taken[row].findIndex((other) => place(other, tried));
    if (at < 0) return false;
    taken[row][at] = copy;
    return true;
  });
  return copies.every((_, copy) => place(copy, new Set()));
}

// lists: the stored list entries ({ id, name, capture }). kind "one" is the only one that may be
// used without asking; "old" fits but was read more than 24 hours ago.
export function recognizeWantsList({ sellers = [], lists = [], now = Date.now() }) {
  const fits = lists.filter((entry) => entry.capture && listFits(sellers, entry.capture.data));
  const ids = fits.map((entry) => entry.id);
  if (!fits.length) return { kind: "none", ids };
  if (fits.length > 1) return { kind: "several", ids };
  return { kind: captureAge(fits[0].capture, now).stale ? "old" : "one", ids };
}
