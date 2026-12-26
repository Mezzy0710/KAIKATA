// An invented Wizard order in the shape of the one that started this: a dear card from a country with dear
// shipping, and a page of that card with cheaper copies nearby (real page, anonymized).
import vm from "node:vm";
import { LIST, plain, read, start, state } from "./december.mjs";
import { applyWantsCapture } from "../../src/candidates-flow.mjs?v=20261227b1";
import { parseExtractedCartPayload } from "../../src/importer.mjs?v=20261227b1";
import { wizardCaptureToCartPayload } from "../../src/offer-demand-adapter.mjs?v=20261227b1";

export const box = { URL };
for (const name of ["wants-parser", "card-parser", "stock-capture", "card-sync"]) vm.runInNewContext(await read(`../extension/cartforge-${name}.js`), box);
export const cavernPage = await read("fixtures/pages-2026-12-25/card-cavern-of-souls.html");
export const parsePage = (html, url = "", at = undefined) => plain(box.CartforgeCardParser.parseCardPage(html, url, at));

const article = (idArticle, idProduct, cardName, unitPrice, quantity = 1) => ({
  idArticle: String(idArticle), idProduct, cardName, expansion: "", idExpansion: 1, condition: "NM", conditionName: "Near Mint", language: "English", quantity, unitPrice, foil: false, extras: [], warnings: []
});
export const wizardSeller = (sellerName, country, shipping, articles) => {
  const articleValue = Math.round(articles.reduce((sum, one) => sum + one.unitPrice * one.quantity, 0) * 100) / 100;
  return { sellerName, country, articleValue, shipping, total: Math.round((articleValue + shipping) * 100) / 100, warnings: [], articles };
};
export const want = (cardName, idProduct, changes = {}) => ({
  idWant: `w${idProduct}`, cardName, quantity: 1, idProduct, idExpansion: 1, productPath: "any", pagePath: null, expansion: null, languages: ["English"], languageAny: false,
  minCondition: "EX", conditionName: "Excellent", foil: "no", signed: "no", altered: "no", buyPrice: null, emailAlarm: false, warnings: [], ...changes
});
export { article };

// Cavern alone in a Spanish parcel: 44.95 + 12.71 = 57.66 €.
export const cavernSellers = [
  wizardSeller("Iberia", "Spain", 12.71, [article(501, 366215, "Cavern of Souls", 44.95)]),
  wizardSeller("Isar", "Germany", 1.25, [article(502, 9001, "Sol Ring", 1.2), article(503, 9002, "Arcane Signet", 0.8)])
];
export const cavernWants = [want("Cavern of Souls", 366215, { pagePath: "Cards/Cavern-of-Souls" }), want("Sol Ring", 9001), want("Arcane Signet", 9002)];

export function order(sellers = cavernSellers, wants = cavernWants) {
  const { parsed } = parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload({ capturedAt: new Date(Date.now() - 60000).toISOString(), data: { sellers, warnings: [] } })), state.shippingData);
  start(parsed);
  state.cardPages = [];
  if (wants) applyWantsCapture({ data: { id: LIST, name: "List", wants, warnings: [] } });
  return parsed;
}

// One run of the reader against invented answers. pages: url → { status, html, url } or a function of it.
export async function readPages(targets, answer, options = {}) {
  const stored = options.stored || {}, asked = [], waits = [], progress = [];
  const result = await box.CartforgeCardSync.run({
    parser: box.CartforgeCardParser, isReadableOffer: box.CartforgeStockCapture.isReadableOffer, targets, random: () => 0.5, sleep: async ms => { waits.push(ms); },
    fetchPage: async url => { asked.push(url); const page = await answer(url, asked.length); return { status: page.status ?? 200, url: page.url ?? url, text: async () => page.html ?? "" }; },
    storage: { get: async key => ({ [key]: stored[key] }), set: async values => { Object.assign(stored, plain(values)); } }, onProgress: event => progress.push(event), ...options
  });
  return { result: plain(result), stored, asked, waits, progress };
}
