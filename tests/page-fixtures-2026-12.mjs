/**
 * Real Cardmarket pages captured 18 Dec 2026, anonymized with scripts/anonymize-page.mjs
 * (tests/fixtures/pages-2026-12). These tests pin down:
 *   1. the fixtures carry no tokens, handles or list names,
 *   2. the existing wants-page parser reads real seller offer pages,
 *   3. the structure later parsers will rely on (Wizard results, wants list),
 *      so a re-capture that changes it fails loudly.
 */
import { readFile } from "node:fs/promises";

await import("../extension/cartforge-wants-parser.js");
const { parseHtml, parseWantsPage, parseEuro } = globalThis.CartforgeWantsParser;

const DIR = new URL("./fixtures/pages-2026-12/", import.meta.url);
const FILES = ["wants-list.html", "wizard-results.html", "seller-singles-01.html", "seller-singles-03.html", "seller-wants-view.html", "cart.html"];
const pages = Object.fromEntries(await Promise.all(FILES.map(async (name) => [name, await readFile(new URL(name, DIR), "utf8")])));
const sourceUrl = (html) => (html.match(/<meta name="kaikata-source-url" content="([^"]*)"/) || [])[1] || "";

let failures = 0;
function check(label, condition, detail = "") {
  if (condition) {
    console.log(`✓ ${label}`);
  } else {
    failures += 1;
    console.error(`✗ ${label}${detail ? `: ${detail}` : ""}`);
  }
}

// ── Tree helpers (on the wants parser's tiny HTML tree) ────────────────────
function findAll(node, predicate, results = []) {
  for (const child of node.children || []) {
    if (child.tag === "#text") continue;
    if (predicate(child)) results.push(child);
    findAll(child, predicate, results);
  }
  return results;
}
const find = (node, predicate) => findAll(node, predicate)[0] || null;
const hasClass = (name) => (node) => ` ${node.attrs?.class || ""} `.replace(/\s+/g, " ").includes(` ${name} `);
const textOf = (node) => (node.tag === "#text" ? node.text : (node.children || []).map(textOf).join(" "));
const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
// <dl><dt>Label</dt><dd>Value</dd>…</dl> → { Label: "Value" }
function definitionList(dl) {
  const result = {};
  let label = "";
  for (const child of dl.children || []) {
    if (child.tag === "dt") label = clean(textOf(child));
    if (child.tag === "dd" && label) result[label] = clean(textOf(child));
  }
  return result;
}

// ── 1. Privacy ─────────────────────────────────────────────────────────────
for (const [name, html] of Object.entries(pages)) {
  const users = [...html.matchAll(/\/Users\/([A-Za-z0-9_-]+)/g)].map(([, user]) => user);
  check(`${name}: every /Users/ link is Buyer or SellerNN`, users.every((user) => /^(Buyer|Seller\d{2})$/.test(user)), [...new Set(users)].join(", "));
  check(`${name}: no form tokens`, !/name="__cmtkn"\s+value="(?!TOKEN")/.test(html) && !/value="(?!TOKEN")[^"]*"\s+name="__cmtkn"/.test(html) && !/[0-9a-f]{48,}/.test(html));
  check(`${name}: wants-list ids are fixture ids`, [...html.matchAll(/\/Wants\/(\d{5,})/g)].every(([, id]) => /^9000000\d$|^900000\d\d$/.test(id)));
  check(`${name}: no scripts`, !/<script\b/i.test(html));
  check(`${name}: buyer user id replaced`, [...html.matchAll(/idUser&quot;:(\d+)|name="idUser"\s+value="(\d+)"|value="(\d+)"\s+name="idUser"/g)].every((match) => match.slice(1).find(Boolean) === "1000001"));
  check(`${name}: seller and shipment ids replaced`,
    [...html.matchAll(/id="seller(\d+)"|name="idSeller"\s+value="(\d+)"|idShipment=(\d+)/g)].every((match) => /^[78]0000\d\d$/.test(match.slice(1).find(Boolean))));
  check(`${name}: source URL recorded`, sourceUrl(html).startsWith("https://www.cardmarket.com/en/Magic/"), sourceUrl(html));
}

// ── 2. Seller offer pages through the existing parser ──────────────────────
const expectedSellerPages = {
  "seller-singles-01.html": {
    page: 2,
    first: "Aether Flash",
    sample: { cardName: "Akroma's Vengeance", conditionCode: "EX", language: "Italian", price: 6.76, available: 1 }
  },
  "seller-singles-03.html": {
    page: 3,
    first: "All of History, All at Once (V.2)",
    sample: { cardName: "Ambassador Oak", conditionCode: "NM", rarity: "Common", price: 0.1, available: 8 }
  }
};
const sellerOffers = [];
for (const [name, expected] of Object.entries(expectedSellerPages)) {
  const html = pages[name];
  const parsed = parseWantsPage(html, sourceUrl(html), "2026-12-18T00:00:00.000Z");
  sellerOffers.push(...parsed.offers);
  check(`${name}: not a challenge page`, parsed.isChallenge === false);
  check(`${name}: seller, country and page`, parsed.meta.sellerName === "Seller01" && parsed.meta.sellerCountry === "Germany" && parsed.meta.page === expected.page, JSON.stringify(parsed.meta));
  check(`${name}: 20 offers`, parsed.offers.length === 20, String(parsed.offers.length));
  check(`${name}: first offer in page order`, parsed.offers[0]?.cardName === expected.first, parsed.offers[0]?.cardName);
  check(`${name}: every offer has id, name, expansion, rarity, condition, language, price, amount`,
    parsed.offers.every((offer) => /^\d+$/.test(offer.idArticle) && offer.cardName && offer.expansion && offer.rarity && offer.conditionCode && offer.language && offer.price > 0 && offer.available >= 1),
    JSON.stringify(parsed.offers.find((offer) => !(offer.rarity && offer.expansion))));
  check(`${name}: seller comments are not read as card extras`, parsed.offers.every((offer) => offer.extras.every((extra) => /^(Foil|Signed|Altered|First Edition|Reverse Holo)$/i.test(extra))));
  const sample = parsed.offers.find((offer) => Object.entries(expected.sample).every(([key, value]) => offer[key] === value));
  check(`${name}: known row ${expected.sample.cardName}`, Boolean(sample));
}
check("seller pages: article ids are unique across pages", new Set(sellerOffers.map((offer) => offer.idArticle)).size === sellerOffers.length);
check("seller pages: foil flag read", sellerOffers.some((offer) => offer.foil) && sellerOffers.some((offer) => !offer.foil));

// ── 3. Wizard results structure ────────────────────────────────────────────
const wizard = parseHtml(pages["wizard-results.html"]);
const resultCards = findAll(wizard, hasClass("detailed-result-card"));
check("wizard: 10 seller result cards", resultCards.length === 10, String(resultCards.length));
const wizardSellers = resultCards.map((card) => {
  const link = find(card, (node) => node.tag === "a" && /\/Users\//.test(node.attrs.href || ""));
  const location = find(card, (node) => /^Item location: /.test(node.attrs["aria-label"] || ""));
  const values = definitionList(find(card, (node) => node.tag === "dl"));
  const amounts = findAll(card, (node) => node.tag === "input" && /^amount\[\d+\]$/.test(node.attrs.name || ""));
  const tableRows = findAll(find(card, (node) => node.tag === "table") || { children: [] }, (node) => node.tag === "tr").slice(1);
  return {
    seller: clean(link ? textOf(link) : ""),
    country: (location?.attrs["aria-label"] || "").replace("Item location: ", ""),
    wanted: Number(values["Wanted Articles"]),
    value: parseEuro(values["Articles Value"]),
    shipping: parseEuro(values["Shipping Cost"]),
    total: parseEuro(values.Total),
    amount: amounts.reduce((sum, input) => sum + Number(input.attrs.value), 0),
    cards: tableRows.map((row) => clean(textOf(find(row, hasClass("card-name")) || { children: [] })))
  };
});
const round = (value) => Math.round(value * 100) / 100;
const sum = (key) => round(wizardSellers.reduce((total, seller) => total + seller[key], 0));
check("wizard: every result has a seller, a country and a total", wizardSellers.every((seller) => /^Seller\d{2}$/.test(seller.seller) && seller.country && seller.total > 0), JSON.stringify(wizardSellers.find((seller) => !seller.country)));
check("wizard: the buyer is never a seller", wizardSellers.every((seller) => seller.seller !== "Buyer"));
check("wizard: per seller, value + shipping = total", wizardSellers.every((seller) => round(seller.value + seller.shipping) === seller.total));
check("wizard: per seller, 'Wanted Articles' = rows in its card table", wizardSellers.every((seller) => seller.cards.length === seller.wanted));
check("wizard: summed article value is 276,83 €", sum("value") === 276.83, String(sum("value")));
check("wizard: summed shipping is 59,45 €", sum("shipping") === 59.45, String(sum("shipping")));
check("wizard: summed total is 336,28 € (summary strip)", sum("total") === 336.28, String(sum("total")));
check("wizard: 30 copies across all sellers", sum("amount") === 30, String(sum("amount")));
const summary = clean(textOf(wizard)).match(/Results Summary Wanted Articles (\d+) Articles Value ([\d.,]+) € Articles (\d+) Shipping Cost ([\d.,]+) € Shipments (\d+) Total ([\d.,]+) €/);
check("wizard: summary strip reads 30 articles, 10 shipments, 336,28 €", summary && summary[3] === "30" && summary[5] === "10" && parseEuro(summary[6]) === 336.28, summary?.[0]);

// ── 4. Wants list structure ────────────────────────────────────────────────
const wants = parseHtml(pages["wants-list.html"]);
const wantsSection = find(wants, (node) => node.attrs?.id === "WantsListTable");
check("wants: heading reads 12 Wants - 30 Cards", /12 Wants - 30 Cards/.test(clean(textOf(find(wantsSection, (node) => node.tag === "h2")))));
const wantsTable = find(wantsSection, (node) => node.tag === "table");
const headers = findAll(wantsTable, (node) => node.tag === "th").map((th) => (th.attrs.class || "").split(/\s+/)[0]);
check("wants: desktop table columns", ["amount", "name", "expansion", "languages", "condition", "buyPrice", "mailAlert"].every((column) => headers.includes(column)), headers.join(","));
const wantRows = findAll(find(wantsTable, (node) => node.tag === "tbody"), (node) => node.tag === "tr");
check("wants: 12 rows", wantRows.length === 12, String(wantRows.length));
// "Any" expansion → card link (/Cards/<name>); a specific expansion → product link (/Products/Singles/<set>/<name>).
const wantLinks = wantRows.map((row) => find(row, (node) => node.tag === "a" && /\/Magic\/(Cards|Products\/Singles)\//.test(node.attrs.href || "")));
const wantNames = wantLinks.map((link) => clean(link ? textOf(link) : ""));
check("wants: every row links a card or product", wantNames.every(Boolean), JSON.stringify(wantNames));
const productWants = wantLinks.filter((link) => /\/Products\/Singles\//.test(link?.attrs.href || "")).length;
check("wants: 5 wants name an expansion, 7 accept any", productWants === 5 && wantLinks.length - productWants === 7, String(productWants));
const moveOptions = findAll(find(wants, (node) => node.tag === "select" && node.attrs.name === "move"), (node) => node.tag === "option" && /^[1-9]\d*$/.test(node.attrs.value || ""));
check("wants: the move dropdown lists the 12 other wants lists", moveOptions.length === 12, String(moveOptions.length));
const sellersWithMost = find(wants, (node) => node.attrs?.id === "SellersWithMostCards");
check("wants: the buyer's own account appears under 'Sellers with the Most Cards'", /\/Users\/Buyer/.test(JSON.stringify(findAll(sellersWithMost, (node) => node.tag === "a").map((node) => node.attrs.href))));

// ── 4b. Seller page in the "Articles on My Wants List" view ────────────────
const wantsView = parseWantsPage(pages["seller-wants-view.html"], sourceUrl(pages["seller-wants-view.html"]), "2026-12-18T00:00:00.000Z");
check("wants view: URL carries the wants-list id", wantsView.meta.wantsListId === "90000001" && wantsView.meta.sellerName === "Seller01", JSON.stringify(wantsView.meta));
check("wants view: 1 hit on 1 page", wantsView.meta.hits === 1 && wantsView.meta.pages === 1 && wantsView.offers.length === 1, JSON.stringify(wantsView.meta));
const [wantedOffer] = wantsView.offers;
check("wants view: the hit is Hardened Scales NM 14,45 € (2 available)",
  wantedOffer?.cardName === "Hardened Scales" && wantedOffer.conditionCode === "NM" && wantedOffer.price === 14.45 && wantedOffer.available === 2 && wantedOffer.wantsListId === "90000001",
  JSON.stringify(wantedOffer));
const wizardSeller01 = resultCards.find((card) => find(card, (node) => node.tag === "a" && /\/Users\/Seller01$/.test(node.attrs.href || "")));
const wizardArticleIds = findAll(wizardSeller01 || { children: [] }, (node) => node.tag === "input" && /^idArticle\[\d+\]$/.test(node.attrs.name || "")).map((node) => node.attrs.name.slice(10, -1));
check("wants view ↔ wizard: same article as the Wizard picked at Seller01", wizardArticleIds.length === 1 && wizardArticleIds[0] === wantedOffer?.idArticle, wizardArticleIds.join(","));

// ── 4c. Cart page structure ────────────────────────────────────────────────
const cart = parseHtml(pages["cart.html"]);
const cartSections = findAll(cart, (node) => node.tag === "section" && /^seller\d+$/.test(node.attrs.id || ""));
check("cart: 10 seller sections (section[id^=seller], the extension's anchor)", cartSections.length === 10, String(cartSections.length));
const address = find(cart, hasClass("shipping-address"));
check("cart: shipping address is redacted", address && clean(textOf(address)).split(" ").every((word) => word === "REDACTED"), clean(textOf(address || { children: [] })));
const cartRows = findAll(cart, (node) => node.tag === "tr" && node.attrs["data-article-id"]);
const uniqueCartRows = new Map(cartRows.map((row) => [row.attrs["data-article-id"], row]));
check("cart: 12 articles (each row appears twice in the markup)", uniqueCartRows.size === 12 && cartRows.length === 24, `${uniqueCartRows.size}/${cartRows.length}`);
check("cart: 30 copies", [...uniqueCartRows.values()].reduce((total, row) => total + Number(row.attrs["data-amount"]), 0) === 30);
check("cart: rows carry name, expansion, number, condition, language and price as data attributes",
  [...uniqueCartRows.values()].every((row) => ["data-name", "data-expansion-name", "data-number", "data-condition", "data-language", "data-price"].every((key) => row.attrs[key] !== undefined)));
check("cart: seller comments are anonymized", [...uniqueCartRows.values()].every((row) => ["", "comment"].includes(row.attrs["data-comment"] ?? "")));
const cartSwamps = [...uniqueCartRows.values()].filter((row) => /^Swamp \(V\.\d\)$/.test(row.attrs["data-name"]));
check("cart: three Swamp versions, 7 copies each", cartSwamps.length === 3 && cartSwamps.every((row) => row.attrs["data-amount"] === "7"));

// ── 5. Wants list ↔ Wizard result ──────────────────────────────────────────
const wizardCards = new Set(wizardSellers.flatMap((seller) => seller.cards));
check("wants ↔ wizard: the Wizard covers exactly the cards on the wants list",
  wantNames.length === wizardCards.size && wantNames.every((name) => wizardCards.has(name)),
  `${[...wizardCards].filter((name) => !wantNames.includes(name))} | ${wantNames.filter((name) => !wizardCards.has(name))}`);

// ── 6. Price guide subset (tests/fixtures/price-guide-2026-12.json) ─────────
const priceGuide = JSON.parse(await readFile(new URL("./fixtures/price-guide-2026-12.json", import.meta.url), "utf8"));
const priceById = new Map(priceGuide.products.map((entry) => [entry.idProduct, entry]));
const productIdOf = (row) => Number((JSON.stringify(row, (key, value) => (key === "parent" ? undefined : value)).match(/product-images\.s3\.cardmarket\.com\/1\/\d+\/(\d+)\//) || [])[1]);
const wantProductIds = wantRows.map(productIdOf);
check("price guide: every want row carries an idProduct in its image path", wantProductIds.every(Number.isInteger), JSON.stringify(wantProductIds));
check("price guide: every want row's product has a trend entry", wantProductIds.every((id) => priceById.get(id)?.trend !== undefined));
check("price guide: cart products (data-product-id) all have entries", [...uniqueCartRows.values()].every((row) => priceById.has(Number(row.attrs["data-product-id"]))));
check("price guide: Hardened Scales 877388 trend 13,18 €", priceById.get(877388)?.trend === 13.18);
check("price guide: the three Swamp versions are separate products with foil trends",
  [907348, 907349, 907350].every((id) => priceById.get(id)?.name === "Swamp" && priceById.get(id)["trend-foil"] > 0));
check("price guide: trend 0 occurs (means no data, not free)", priceGuide.products.some((entry) => entry.trend === 0));
check("price guide: 'Any' wants get all printings (same idMetacard)",
  priceGuide.products.filter((entry) => entry.name === "Ancient Tomb").length > 1 && new Set(priceGuide.products.filter((entry) => entry.name === "Ancient Tomb").map((entry) => entry.idMetacard)).size === 1);

if (failures > 0) {
  console.error(`\n❌ ${failures} page-fixture check(s) failed`);
  process.exit(1);
}
console.log("\n✅ All page-fixture checks passed");
