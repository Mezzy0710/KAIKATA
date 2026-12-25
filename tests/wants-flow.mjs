import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { __testing } from "../src/app.mjs";

// Load the extension's pure scripts the way Chrome does (classic scripts → globalThis).
const sandbox = { URL };
vm.runInNewContext(await readFile(new URL("../extension/cartforge-wants-parser.js", import.meta.url), "utf8"), sandbox);
vm.runInNewContext(await readFile(new URL("../extension/cartforge-wants-flow.js", import.meta.url), "utf8"), sandbox);
const Flow = sandbox.CartforgeWantsFlow;
const { parseHtml } = sandbox.CartforgeWantsParser;

const NOW = Date.parse("2026-09-26T12:00:00.000Z");
const minutesAgo = (minutes) => new Date(NOW - minutes * 60000).toISOString();
const plain = (value) => JSON.parse(JSON.stringify(value)); // sandbox objects → this realm

// --- 1. Cart extraction: wants link from a seller block.
function anchors(node, out = []) {
  if (node.tag === "a") {
    const text = (function textOf(n) { return n.tag === "#text" ? n.text : (n.children || []).map(textOf).join(""); })(node);
    out.push({ text: text.replace(/\s+/g, " ").trim(), href: node.attrs.href || "" });
  }
  (node.children || []).forEach((child) => anchors(child, out));
  return out;
}
const block = await readFile(new URL("./fixtures/cart-seller-block.html", import.meta.url), "utf8");
const links = anchors(parseHtml(block));
assert.equal(links.length, 5, "Seller, more articles, wants list and two card links.");
const wantsLink = plain(Flow.findWantsLink(links, "https://www.cardmarket.com/en/Magic/ShoppingCart"));
assert.deepEqual(wantsLink, {
  wantsUrl: "https://www.cardmarket.com/en/Magic/Users/SampleSeller/Offers/Singles?sortBy=name_asc&idWantslist=25431729",
  wantsListId: "25431729"
}, "The id comes from the link; the link without idWantslist is skipped.");

// The href decides, not the (language-dependent) link text.
assert.equal(Flow.findWantsLink([{ text: "Artikel des Verkäufers auf meiner Wants-Liste", href: "/de/Magic/Users/X/Offers/Singles?idWantslist=77" }]).wantsListId, "77");
assert.equal(Flow.findWantsLink([{ text: "Seller's Articles on My Wants List", href: "/en/Magic/Users/X/Offers/Singles" }]).wantsListId, "");
assert.equal(Flow.findWantsLink([]).wantsUrl, "");

// Card names use exactly KAIKATA's grouping key (src/app.mjs normalizeOfferKey).
for (const name of [
  "Sephiroth, Fabled SOLDIER // Sephiroth, One-Winged Angel (V.3)",
  "Sol Ring (V.1)",
  "Squee, the Immortal",
  "Lim-Dûl's Vault",
  "Asmoranomardicadaistinaculdacar",
  "  Jötun Grunt  ",
  "Fire // Ice",
  "Borrowing 100,000 Arrows"
]) {
  assert.equal(Flow.normalizeCardKey(name), __testing.normalizeOfferKey(name), `Same key as KAIKATA for "${name}"`);
}

// --- 2. Transfer filter (captures → KAIKATA).
const capture = (sellerName, wantsListId, capturedAt, offers = 3) => ({
  sellerName,
  wantsListId,
  capturedAt,
  offers: Array.from({ length: offers }, (_, i) => ({ idArticle: `${sellerName}-${i}`, cardName: "Grave Pact", price: 20 }))
});
const stored = {
  sampleseller: capture("SampleSeller", "25431729", minutesAgo(12), 4),
  otherlist: capture("OtherList", "999", minutesAgo(30), 2),
  oldone: capture("OldOne", "25431729", minutesAgo(25 * 60), 5),
  extraseller: capture("ExtraSeller", "25431729", minutesAgo(5), 6)
};
const transfer = plain(Flow.filterCapturesForTransfer(stored, ["25431729"], NOW));
assert.deepEqual(transfer.sellers.map((entry) => entry.sellerName), ["SampleSeller", "ExtraSeller"]);
assert.deepEqual(transfer.excluded, { stale: 1, otherWantsList: 1 });
assert.equal(transfer.fallback, false);

// Fallback: a cart without wantsListIds (older extension, pasted cart) → age rule only.
const fallback = plain(Flow.filterCapturesForTransfer(Object.values(stored), [], NOW));
assert.deepEqual(fallback.sellers.map((entry) => entry.sellerName), ["SampleSeller", "OtherList", "ExtraSeller"]);
assert.deepEqual(fallback.excluded, { stale: 1, otherWantsList: 0 });
assert.equal(fallback.fallback, true);
assert.equal(Flow.filterCapturesForTransfer(stored, undefined, NOW).fallback, true);
assert.equal(Flow.filterCapturesForTransfer(stored, ["25431729"], NOW + 24 * 3600000).sellers.length, 0, "Everything is stale a day later.");

console.log(JSON.stringify({ wantsFlow: "ok", transferred: transfer.sellers.length, excluded: transfer.excluded }));
