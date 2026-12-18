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
//   tooltip stay: rarity is an SVG icon), iframes, link/meta tags,
//   comments, product-image tooltips and inline styles that only carry sprites.
// - The buyer handle becomes "Buyer"; sellers become Seller01, Seller02, … in order of first
//   appearance; every occurrence is replaced (word boundaries, case-insensitive).
// - Form tokens (__cmtkn) become "TOKEN"; the Wizard idCalculation becomes a fixed value.
// - Wants-list ids become 90000001, 90000002, … and their names "List 01", "List 02", …
// - Seller article comments become "comment".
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
  for (const [, id] of html.matchAll(/<option[^>]*value="(\d{6,})"/g)) {
    if (!wantsLists.has(id)) wantsLists.set(id, { id: String(90000001 + wantsLists.size), name: "" });
  }
}
[...wantsLists.values()].forEach((entry, index) => {
  entry.name = `List ${String(index + 1).padStart(2, "0")}`;
});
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
    .replace(/\s+data-bs-title="&lt;img[^"]*"/gi, "")
    .replace(/\s+style="[^"]*background-image[^"]*"/gi, "")
    .replace(/\s+srcset="[^"]*"/gi, "")
    .replace(/(<img\b[^>]*\ssrc=")[^"]*(")/gi, "$1$2");
  return { title, main };
}

// Replaces every text node inside each <div class="product-comments …"> (nested divs included).
function stripProductComments(html) {
  const opener = /<div\b[^>]*class="[^"]*product-comments[^"]*"[^>]*>/gi;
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
    const inner = html.slice(start, end).replace(/>([^<]*[^<\s][^<]*)</g, ">comment<").replace(/^[^<]*[^<\s][^<]*/, "comment");
    output += html.slice(cursor, start) + inner;
    cursor = end;
    opener.lastIndex = end;
  }
  return output + html.slice(cursor);
}

function anonymize(text) {
  let result = text;
  for (const token of tokens) result = result.split(token).join("TOKEN");
  result = stripProductComments(result)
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
