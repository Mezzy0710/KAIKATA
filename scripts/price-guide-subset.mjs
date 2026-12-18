#!/usr/bin/env node
// Cuts Cardmarket's public daily price guide down to the products a set of page fixtures
// refers to, so trend-price logic can be tested offline.
//
//   curl -o _private/price_guide_1.json https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json
//   curl -o _private/products_singles_1.json https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_1.json
//   node scripts/price-guide-subset.mjs _private/price_guide_1.json _private/products_singles_1.json \
//     tests/fixtures/pages-2026-12 tests/fixtures/price-guide-2026-12.json
//
// Product ids come from product-image paths (/1/<idExpansion>/<idProduct>/) and cart
// data-product-id attributes. For every such product, all printings with the same idMetacard
// are kept too (an "Any expansion" want can be filled by any of them), except for cards with
// more than 40 printings (basic lands), where only the referenced products are kept.
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const [guidePath, productsPath, pagesDir, outPath] = process.argv.slice(2);
if (!outPath) {
  console.error("Usage: node scripts/price-guide-subset.mjs <price_guide_1.json> <products_singles_1.json> <pages dir> <out.json>");
  process.exit(1);
}
const MAX_PRINTINGS = 40;

const guide = JSON.parse(await readFile(guidePath, "utf8"));
const catalog = JSON.parse(await readFile(productsPath, "utf8"));
const referenced = new Set();
for (const file of (await readdir(pagesDir)).filter((name) => name.endsWith(".html"))) {
  const html = await readFile(join(pagesDir, file), "utf8");
  for (const [, id] of html.matchAll(/product-images\.s3\.cardmarket\.com\/1\/\d+\/(\d+)\//g)) referenced.add(Number(id));
  for (const [, id] of html.matchAll(/data-product-id="(\d+)"/g)) referenced.add(Number(id));
}

const productById = new Map(catalog.products.map((product) => [product.idProduct, product]));
const byMetacard = new Map();
for (const product of catalog.products) {
  if (!byMetacard.has(product.idMetacard)) byMetacard.set(product.idMetacard, []);
  byMetacard.get(product.idMetacard).push(product);
}
const keep = new Set(referenced);
for (const id of referenced) {
  const printings = byMetacard.get(productById.get(id)?.idMetacard) || [];
  if (printings.length <= MAX_PRINTINGS) printings.forEach((product) => keep.add(product.idProduct));
}

const priceById = new Map(guide.priceGuides.map((entry) => [entry.idProduct, entry]));
const products = [...keep].sort((a, b) => a - b).map((id) => {
  const product = productById.get(id);
  return {
    ...(product ? { name: product.name, idExpansion: product.idExpansion, idMetacard: product.idMetacard } : { name: null }),
    referenced: referenced.has(id),
    ...(priceById.get(id) || { idProduct: id })
  };
});
const output = {
  source: {
    priceGuide: "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json",
    productList: "https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_1.json",
    priceGuideCreatedAt: guide.createdAt,
    productListCreatedAt: catalog.createdAt
  },
  products
};
await writeFile(outPath, `${JSON.stringify(output, null, 1)}\n`);
const missing = [...referenced].filter((id) => !priceById.has(id));
console.log(`${outPath}: ${products.length} products (${referenced.size} referenced), ${missing.length} without price${missing.length ? `: ${missing.join(", ")}` : ""}`);
