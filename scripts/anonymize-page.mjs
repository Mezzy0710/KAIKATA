#!/usr/bin/env node
// Turns saved Cardmarket pages ("Save page as… → Webpage, complete" or "HTML only") into
// small, committable test fixtures.
//
//   node scripts/anonymize-page.mjs --buyer <your-handle> --out tests/fixtures/pages-2026-12 \
//     _private/captures-2026-12/*.html
//
// One seller mapping is shared by all input files, so a seller who appears on the Wizard
// page and on a seller offers page gets the same alias in both fixtures.
//
// - Keeps <title> and <main> only; drops scripts, styles, SVG drawings (the <svg> tag and its
//   tooltip stay: rarity is an SVG icon), iframes, link/meta tags, comments and inline styles
//   that only carry sprites. Product-image tooltips stay: their path holds the idProduct
//   (/1/<idExpansion>/<idProduct>/), the key into Cardmarket's price guide.
// - The buyer handle becomes "Buyer"; sellers become Seller01, Seller02, … in order of first
//   appearance; every occurrence is replaced (word boundaries, case-insensitive).
// - Form tokens (__cmtkn) become "TOKEN"; the Wizard idCalculation becomes a fixed value.
// - Account ids: the buyer's idUser becomes 1000001, seller account ids 7000001…, cart shipment
//   ids 8000001…
// - Wants-list ids become 90000001, 90000002, … and their names "List 01", "List 02", …
// - Seller article comments become "comment" (offer pages: product-comments; cart: data-comment
//   and <p class="comment">).
// - The cart's shipping-address block is emptied ("REDACTED"); --redact <text> (repeatable) replaces
//   any other exact string, e.g. your name or street, as a second line of defence.
// - Article ids, card names, expansions, conditions, prices and countries are kept: they are
//   what the parsers are tested on.
// - The page URL (from the "saved from url" marker, anonymized) is stored in
//   <meta name="kaikata-source-url">, because parsers take the page URL as input.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { basename, join } from "node:path";

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  if (index < 0) return "";
  const [value] = args.splice(index, 2).slice(1);
  return value || "";
};
const buyer = option("--buyer");
// --redact may repeat: exact strings (name, street, postcode…) that must never reach a fixture.
const redactions = [];
for (let value = option("--redact"); value; value = option("--redact")) redactions.push(value);
const outDir = option("--out");
const inputs = args;
if (!buyer || !outDir || inputs.length === 0) {
  console.error("Usage: node scripts/anonymize-page.mjs --buyer <handle> --out <dir> <page.html>…");
  process.exit(1);
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Word boundary that also treats "-" and "_" as part of a name (seller names use both).
const nameRegExp = (name) => new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(name)}(?![A-Za-z0-9_-])`, "gi");

const sources = await Promise.all(inputs.map(async (path) => ({ path, html: await readFile(path, "utf8") })));

// ── Pass 1: shared mappings ────────────────────────────────────────────────
const sellers = new Map(); // lowercase name → alias
const wantsLists = new Map(); // id → { id, name }
for (const { html } of sources) {
  for (const [, name] of html.matchAll(/\/Users\/([A-Za-z0-9_-]+)/g)) {
    const key = name.toLowerCase();
    if (key === buyer.toLowerCase() || sellers.has(key)) continue;
    sellers.set(key, { name, alias: `Seller${String(sellers.size + 1).padStart(2, "0")}` });
  }
  for (const [, id] of html.matchAll(/\/Wants\/(\d{5,})/g)) {
    if (!wantsLists.has(id)) wantsLists.set(id, { id: String(90000001 + wantsLists.size), name: "" });
  }
  for (const [, id] of html.matchAll(/idWantsList"\s+value="(\d{5,})"/g)) {
    if (!wantsLists.has(id)) wantsLists.set(id, { id: String(90000001 + wantsLists.size), name: "" });
  }
  for (const [, id] of html.matchAll(/&quot;label&quot;:&quot;[^&]*&quot;,&quot;value&quot;:(\d{7,})/g)) {
    if (!wantsLists.has(id)) wantsLists.set(id, { id: String(90000001 + wantsLists.size), name: "" });
  }
  // Only the wants page's Move/Copy dropdowns list wants lists; other dropdowns (the cart's
  // shipping methods) also use long numeric option values and must stay untouched.
  for (const [select] of html.matchAll(/<select\b[^>]*name="(?:move|copy)"[\s\S]*?<\/select>/gi)) {
    for (const [, id] of select.matchAll(/<option[^>]*value="(\d{6,})"/g)) {
      if (!wantsLists.has(id)) wantsLists.set(id, { id: String(90000001 + wantsLists.size), name: "" });
    }
  }
}
[...wantsLists.values()].forEach((entry, index) => {
  entry.name = `List ${String(index + 1).padStart(2, "0")}`;
});
// Numeric account ids: the buyer's user id, seller account ids, cart shipment ids.
const buyerIds = new Set();
const sellerIds = new Map(); // id → replacement
const shipmentIds = new Map();
for (const { html } of sources) {
  for (const [, id] of html.matchAll(/idUser&quot;:(\d+)/g)) buyerIds.add(id);
  for (const [, id] of html.matchAll(/value="(\d+)"\s+name="idUser"|name="idUser"\s+value="(\d+)"/g)) buyerIds.add(id);
  for (const [, id] of html.matchAll(/(?:id="seller|ShowProInfoModal\?idUser=|idSeller&quot;:)(\d+)/g)) {
    if (!buyerIds.has(id) && !sellerIds.has(id)) sellerIds.set(id, String(7000001 + sellerIds.size));
  }
  for (const [, id] of html.matchAll(/(?:name="idShipment"\s+value="|idShipment=)(\d+)/g)) {
    if (!shipmentIds.has(id)) shipmentIds.set(id, String(8000001 + shipmentIds.size));
  }
}
for (const id of buyerIds) sellerIds.delete(id);

// Session/CSRF tokens appear in hidden inputs and inside JSON attributes; replace every copy.
const tokens = new Set();
for (const { html } of sources) {
  for (const [, value] of html.matchAll(/name="__cmtkn"\s+value="([^"]+)"/g)) tokens.add(value);
  for (const [, value] of html.matchAll(/value="([^"]+)"\s+name="__cmtkn"/g)) tokens.add(value);
  for (const [, value] of html.matchAll(/csrftoken&quot;:&quot;([^&]+)&quot;/g)) tokens.add(value);
}
// Longest names first, so a name containing another is replaced whole.
const sellerList = [...sellers.values()].sort((a, b) => b.name.length - a.name.length);

// ── Pass 2: slim + anonymize each page ─────────────────────────────────────
function anonymizeUrl(url) {
  let result = url;
  for (const [id, entry] of wantsLists) result = result.split(id).join(entry.id);
  result = result.replace(/(ShoppingWizard\/Results\/)[^/?#"]+/, "$1fixture");
  return replaceNames(result);
}

function replaceNames(text) {
  let result = text.replace(nameRegExp(buyer), "Buyer");
  for (const { name, alias } of sellerList) result = result.replace(nameRegExp(name), alias);
  return result;
}

function slim(html) {
  const title = (html.match(/<title>[\s\S]*?<\/title>/i) || ["<title></title>"])[0];
  const heroUrl = html.match(/<meta\b(?=[^>]*\bproperty="og:image")(?=[^>]*\bcontent="([^"]+)"|[^>]*\bcontent='([^']+)')[^>]*>/i);
  const heroImageUrl = (heroUrl?.[1] || heroUrl?.[2] || "").match(/https?:\/\/product-images\.s3\.cardmarket\.com\/1\/\d+\/(\d+)\/[^?#"']+/i);
  const start = html.search(/<main\b/i);
  const end = html.toLowerCase().lastIndexOf("</main>");
  if (start < 0 || end < 0) throw new Error("no <main> element");
  let main = html.slice(start, end + "</main>".length);
  main = main
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/(<svg\b[^>]*>)[\s\S]*?<\/svg>/gi, "$1</svg>")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, "")
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(link|meta)\b[^>]*>/gi, "")
    .replace(/\s+style="[^"]*background-image[^"]*"/gi, "")
    .replace(/\s+srcset="[^"]*"/gi, "")
    .replace(/(<img\b[^>]*\ssrc=")([^"]*)(")/gi, (_all, before, value, after) => {
      // Product image IDs are public Cardmarket identifiers used by the parser
      // fixtures. Keep only the canonical path (no query or fragment); drop
      // every other image URL from saved pages.
      let productImage = value.match(/^(?:https?:)?\/\/product-images\.s3\.cardmarket\.com\/1\/\d+\/\d+\/[^?#\s"']+/i)?.[0] || "";
      // "Save page complete" rewrites the hero image src to a local asset.
      // Restore the canonical public URL only when its filename agrees with
      // the page's Cardmarket og:image idProduct, preserving the main image's
      // identity for fixture tests without adding inferred IDs to production.
      if (!productImage && heroImageUrl && value.match(new RegExp(`(?:^|/)${heroImageUrl[1]}\\.(?:jpg|jpeg|png|webp)$`, "i"))) productImage = heroImageUrl[0];
      return `${before}${productImage}${after}`;
    });
  return { title, main };
}

// Replaces every text node inside each <div class="<className> …"> (nested divs included).
function replaceTextInsideDivs(html, className, replacement) {
  const opener = new RegExp(`<div\\b[^>]*class="(?:[^"]*\\s)?${className}(?:\\s[^"]*)?"[^>]*>`, "gi");
  let output = "";
  let cursor = 0;
  for (let match = opener.exec(html); match; match = opener.exec(html)) {
    const start = match.index + match[0].length;
    const tag = /<\/?div\b[^>]*>/gi;
    tag.lastIndex = start;
    let depth = 1;
    let end = html.length;
    for (let next = tag.exec(html); next; next = tag.exec(html)) {
      depth += next[0][1] === "/" ? -1 : 1;
      if (depth === 0) {
        end = next.index;
        break;
      }
    }
    const inner = html.slice(start, end).replace(/>([^<]*[^<\s][^<]*)</g, `>${replacement}<`).replace(/^[^<]*[^<\s][^<]*/, replacement);
    output += html.slice(cursor, start) + inner;
    cursor = end;
    opener.lastIndex = end;
  }
  return output + html.slice(cursor);
}

function anonymize(text) {
  let result = text;
  for (const token of tokens) result = result.split(token).join("TOKEN");
  // Long ids (buyer, shipments) are replaced everywhere; shorter seller ids only in their contexts.
  for (const id of buyerIds) result = result.replace(new RegExp(`(?<!\\d)${id}(?!\\d)`, "g"), "1000001");
  for (const [id, replacement] of shipmentIds) result = result.replace(new RegExp(`(?<!\\d)${id}(?!\\d)`, "g"), replacement);
  const sellerId = (match, head, id) => (sellerIds.has(id) ? `${head}${sellerIds.get(id)}` : match);
  result = result
    .replace(/(seller|idUser=|idSeller&quot;:|name="idSeller"\s+value="|data-sgc=")(\d+)(?!\d)/gi, sellerId)
    .replace(/(value=")(\d+)(?="\s+name="idSeller")/g, sellerId);
  for (const value of redactions) result = result.replace(new RegExp(escapeRegExp(value), "gi"), "REDACTED");
  result = replaceTextInsideDivs(result, "shipping-address", "REDACTED");
  result = replaceTextInsideDivs(result, "product-comments", "comment")
    .replace(/(\sdata-comment=")[^"]+(")/gi, "$1comment$2")
    .replace(/(<p\b[^>]*class="(?:[^"]*\s)?comment(?:\s[^"]*)?"[^>]*>)[^<]+/gi, "$1comment")
    .replace(/(name="__cmtkn"\s+value=")[^"]*(")/gi, "$1TOKEN$2")
    .replace(/(name="idCalculation"\s+value=")[^"]*(")/gi, "$1fixture$2")
    .replace(/(class="[^"]*fonticon-comments[^"]*"[^>]*?)aria-label="[^"]*"/gi, '$1aria-label="comment"')
    .replace(/(class="[^"]*fonticon-comments[^"]*"[^>]*?)data-bs-original-title="[^"]*"/gi, '$1data-bs-original-title="comment"');
  // Wants-list option names: <option value="<id>">Name</option>
  result = result.replace(/(<option[^>]*value=")(\d{6,})("[^>]*>)[^<]*/g, (match, head, id, tail) => {
    const entry = wantsLists.get(id);
    return entry ? `${head}${entry.id}${tail}${entry.name}` : match;
  });
  // Wants-list names inside JSON attributes: {"label":"Name","value":<id>}
  result = result.replace(/(&quot;label&quot;:&quot;)([^&]*)(&quot;,&quot;value&quot;:)(\d{6,})/g, (match, head, label, middle, id) => {
    const entry = wantsLists.get(id);
    return entry ? `${head}${entry.name}${middle}${id}` : match;
  });
  for (const [id, entry] of wantsLists) result = result.split(id).join(entry.id);
  result = result.replace(/(ShoppingWizard\/Results\/)[^/?#"]+/g, "$1fixture");
  return replaceNames(result);
}

await mkdir(outDir, { recursive: true });
for (const { path, html } of sources) {
  const savedFrom = (html.match(/saved from url=\(\d+\)(\S+)/) || [])[1] || "";
  const { title, main } = slim(html);
  const sourceUrl = savedFrom ? anonymizeUrl(savedFrom.replace(/\s*-->.*$/, "")) : "";
  const output = [
    "<!DOCTYPE html>",
    "<html lang=\"en\"><head><meta charset=\"utf-8\">",
    `<meta name="kaikata-source-url" content="${sourceUrl}">`,
    "<meta name=\"kaikata-fixture\" content=\"anonymized by scripts/anonymize-page.mjs\">",
    anonymize(title),
    "</head><body>",
    anonymize(main),
    "</body></html>",
    ""
  ].join("\n");
  const outPath = join(outDir, basename(path));
  await writeFile(outPath, output);
  console.log(`${path} → ${outPath} (${(html.length / 1024).toFixed(0)} KB → ${(output.length / 1024).toFixed(0)} KB)`);
}
console.log(`Sellers: ${[...sellers.values()].map(({ alias }) => alias).join(", ") || "none"}`);
console.log(`Wants lists: ${wantsLists.size}`);
