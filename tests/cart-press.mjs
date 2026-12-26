// Changing the real cart (spec.md section 7): what may be pressed, that it is pressed once and proven on the
// page, and the order of a whole run. The pages are the anonymized December pages; Cardmarket is played here.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { createExtensionHost, CART_PRESS_KEY, CART_PRESS_STALE_MS, PRESS_CART_MESSAGE } from "../src/host.mjs?v=20261226b1";
import { fakeDom } from "./helpers/page-dom.mjs";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const manifest = JSON.parse(await read("extension/manifest.json"));
const sellerHtml = await read("tests/fixtures/pages-2026-12-23/seller-01.html");
const cartHtml = await read("tests/fixtures/pages-2026-12/cart.html");
const SELLER_URL = "https://www.cardmarket.com/en/Magic/Users/Seller01/Offers/Singles?name=Cavern", CART_URL = "https://www.cardmarket.com/en/Magic/ShoppingCart";
const CAVERN = "2179297259"; // Cavern of Souls, EX, 46.99 €, one copy
const plain = (value) => JSON.parse(JSON.stringify(value));

const scripts = new Map();
for (const file of ["cartforge-language.js", "cartforge-wants-parser.js", "cartforge-additions.js", "cartforge-cart-press.js", "cart-press-content.js", "wants-page.js", "cartforge-matching.js"]) scripts.set(file, await read(`extension/${file}`));
const pure = vm.createContext({});
for (const file of ["cartforge-cart-press.js", "cartforge-additions.js", "cartforge-matching.js"]) vm.runInContext(scripts.get(file), pure);
const { decideAdd, decideRemove, pressed, PRESS_KEY, RECORD_KEY } = pure.CartforgeCartPress;

assert.equal(PRESS_KEY, CART_PRESS_KEY, "panel and page mean the same consent");
for (const file of ["cart-press-content.js", "cartforge-cart-press.js"]) {
  assert.doesNotMatch(scripts.get(file).replace(/\/\/.*$/gm, ""), /fetch\(|XMLHttpRequest|BuyAllForm|requestSubmit|\.submit\(|createElement|innerHTML/, `${file}: only Cardmarket's own buttons`);
}

const NOW = Date.now(), iso = (ago) => new Date(NOW - ago).toISOString();
const planRow = (changes = {}) => ({ sellerIndex: 0, sellerDisplayName: "Seller01", cardName: "Cavern of Souls", condition: "Excellent", articleId: CAVERN, decision: "add", addQuantity: 1, selectedQuantity: 1, unitPrice: 46.99, ...changes });
const stored = (rows = [planRow()], changes = {}) => ({
  entry: { plan: { optimizationSessionId: "s1", sellers: [{ sellerIndex: 0, sellerDisplayName: "Seller01", decision: "keep" }], rows }, expiresAt: iso(-3_600_000) },
  consent: { runId: "r1", sessionId: "s1", kind: "add", rows: rows.map((_, index) => index), startedAt: NOW - 5000, heartbeatAt: NOW - 1000 },
  check: { schemaVersion: 1, status: "ok", sessionId: "s1", rows: [], cartCount: 0, loadedAt: iso(4000), updatedAt: iso(4000) },
  added: undefined, record: undefined, now: NOW, ...changes
});
const offer = { idArticle: CAVERN, price: 46.99, available: 1, conditionCode: "EX" };
const ask = (changes = {}, more = {}) => plain(decideAdd({ ...stored(), runId: "r1", row: 0, quantity: 1, seller: "Seller01", offer, ...changes, ...more }));
const code = (...args) => { const answer = ask(...args); assert.equal(answer.ok, false, JSON.stringify(answer)); assert.ok(answer.error); return answer.code; };

// ── may it be added? one reason each ───────────────────────────────────────────────────────
{
  assert.deepEqual([ask().ok, ask().articleId, ask().quantity], [true, CAVERN, 1]);
  const base = stored();
  assert.equal(code({ consent: undefined }), "no-consent");
  assert.equal(code({ consent: { ...base.consent, sessionId: "older plan" } }), "no-consent");
  assert.equal(code({ consent: { ...base.consent, kind: "remove" } }), "no-consent", "yes to adding is not yes to removing");
  assert.equal(code({ consent: { ...base.consent, rows: [7] } }), "no-consent", "only the cards named in the question");
  assert.equal(code({ runId: "r2" }), "no-consent", "another panel's run");
  assert.equal(code({ runId: undefined, consent: { ...base.consent, runId: undefined } }), "no-consent");
  assert.equal(code({ consent: { ...base.consent, heartbeatAt: NOW - 31_000 } }), "no-consent", "the panel is gone");
  assert.equal(code({ entry: undefined }), "no-plan");
  assert.equal(code({ entry: { ...base.entry, expiresAt: iso(1) } }), "no-plan");
  assert.equal(code({ row: 5 }), "no-plan", "a card outside the plan");
  assert.equal(code({ check: undefined }), "cart-unread");
  assert.equal(code({ check: { ...base.check, carried: true } }), "cart-unread");
  assert.equal(code({ check: { ...base.check, cartCount: null } }), "cart-unread", "a login page is not an empty cart");
  assert.equal(code({ seller: "Seller02" }), "wrong-page");
  assert.equal(code({ offer: null }), "missing");
  assert.equal(code({ offer: { ...offer, idArticle: "1" } }), "missing");
  assert.equal(code({ offer: { ...offer, price: 47 } }), "dearer");
  assert.equal(ask({ offer: { ...offer, price: 40 } }).ok, true, "cheaper is fine");
  assert.equal(code({ offer: { ...offer, price: null } }), "unreadable");
  assert.equal(code({ offer: { ...offer, stockUnknown: true } }), "unreadable");
  assert.equal(code({ offer: { ...offer, conditionCode: "GD" } }), "worse");
  assert.equal(code({ offer: { ...offer, conditionCode: "" } }), "worse", "an unread condition is not the planned one");
  assert.equal(code({ quantity: 2 }), "not-planned", "never more copies than planned");
  assert.equal(code({ quantity: 0 }), "not-planned");
  const two = stored([planRow({ addQuantity: 2, selectedQuantity: 2 })]);
  assert.equal(code({ ...two, quantity: 2 }), "fewer");
  assert.equal(code({ ...two, quantity: 2, offer: { ...offer, available: 5 }, added: { sessionId: "s1", quantities: { [CAVERN]: 1 } } }), "not-planned", "one of two is in already");
  assert.equal(code({ check: { ...base.check, rows: [{ row: 0, quantity: 1 }] } }), "not-planned", "the cart page shows it");
  assert.equal(code({ ...stored([planRow({ decision: "rejected", selectedQuantity: 0, addQuantity: 0 })]) }), "not-planned", "a card the plan drops is never added");
  assert.equal(code({ ...stored([planRow({ decision: "manual_review" })]) }), "not-planned");

  // A press without proof is never repeated, until a cart page opened later was read.
  const record = plain(pressed(undefined, "s1", `add:${CAVERN}`, NOW - 6000));
  assert.equal(code({ record, check: { ...base.check, loadedAt: iso(7000) } }), "unproven");
  assert.equal(ask({ record }).ok, true, "the cart was read since, and the card is not in it");
  assert.equal(code({ record, check: { ...base.check, cartCount: 3 } }), "cart-unread", "3 in the header, none on the page: not read");
  assert.equal(code({ record: { ...record, pressedAt: NOW - 1000 } }), "too-soon");

  // The seller lowered the price: the copy is added and the cart page knows it by its article ID, so it is in the cart.
  // Under another article ID it cannot be assigned ("?"), and one more copy must not follow it either.
  assert.equal(ask({ offer: { ...offer, price: 40, available: 3 } }).ok, true);
  for (const [articleId, row, answer] of [[CAVERN, 0, "not-planned"], ["999999", null, "unmatched"]]) {
    const cart = pure.CartforgeMatching.buildCheckProgress(base.entry.plan, { sellers: [{ name: "Seller01", items: [{ articleId, cardName: "Cavern of Souls", condition: "Excellent", price: "40,00 €", quantity: 1 }] }] });
    assert.equal(cart.rows[0].row, row);
    assert.equal(code({ check: { ...base.check, ...plain(cart), cartCount: 1 }, offer: { ...offer, price: 40, available: 2 } }), answer);
  }
  const unmatched = (changes) => ({ check: { ...base.check, cartCount: 1, rows: [{ row: null, quantity: 1, sellerName: "seller01", cardName: "Cavern of Souls", ...changes }] } });
  assert.equal(code(unmatched({})), "unmatched");
  assert.equal(code(unmatched({ cardName: "Cavern of Souls (V.2)" })), "unmatched", "another version of the card, too");
  assert.equal(ask(unmatched({ sellerName: "Seller02" })).ok, true, "another seller's copy is not this one");
  assert.equal(ask(unmatched({ cardName: "Cavern of Souls Token" })).ok, true, "another card");
  assert.equal(ask(unmatched({ quantity: 0 })).ok, true);
}

// ── the last copy: Cardmarket takes the row off the page ───────────────────────────────────
{
  const { confirmed } = pure.CartforgeAdditions, one = [{ articleId: "1", quantity: 1 }];
  const before = { cartCount: 3, cartValue: 10, stock: { 1: 1, 2: 5 }, rows: ["1", "2"] }, after = { cartCount: 4, cartValue: 12, stock: { 2: 5 }, rows: ["2"] };
  assert.deepEqual(plain(confirmed(before, after, one)), one);
  assert.deepEqual(plain(confirmed(before, { ...after, cartCount: 3 }, one)), [], "gone, but not into this cart: another buyer");
  assert.deepEqual(plain(confirmed(before, { ...after, cartCount: 5 }, one)), [], "something else was added, too");
  assert.deepEqual(plain(confirmed(before, { ...after, rows: ["1", "2"] }, one)), [], "still there, but its count can't be read");
  assert.deepEqual(plain(confirmed({ ...before, stock: { 1: 4 } }, after, one)), [], "four copies do not go with one press");
}

// ── on the seller's page: one press, proven by the page ────────────────────────────────────
const header = '<a id="cart" href="#"><span class="badge main-nav-badge">3</span><span id="value">12,34 €</span></a>';
function tab({ html, url, files, values, onClick }) {
  const dom = fakeDom(html, { onClick: (what, element) => onClick?.(dom, what, element) }), listeners = [];
  dom.document.documentElement.lang = "en";
  dom.document.documentElement.outerHTML = html;
  const chrome = {
    runtime: { onMessage: { addListener: (listener) => listeners.push(listener) } },
    storage: { local: {
      async get(keys) { return Object.fromEntries([].concat(keys).filter((key) => values[key] !== undefined).map((key) => [key, plain(values[key])])); },
      async set(changes) { Object.assign(values, plain(changes)); }
    }, onChanged: { addListener() {} } }
  };
  let clock = NOW;
  const scope = vm.createContext({ document: dom.document, chrome, location: { href: url, pathname: new URL(url).pathname }, URL,
    Date: class extends Date { static now() { return clock; } }, setTimeout: (run, ms) => { clock += ms; setImmediate(run); }, clearTimeout() {},
    Event: class { constructor(type) { this.type = type; } } });
  for (const file of files) vm.runInContext(scripts.get(file), scope);
  const send = (message) => new Promise((resolve) => { const later = listeners.map((listener) => listener({ type: PRESS_CART_MESSAGE, ...message }, {}, (answer) => resolve(plain(answer)))); if (!later.includes(true)) resolve(null); });
  return { ...dom, scope, values, send, waited: () => clock - NOW };
}
const SELLER_FILES = ["cartforge-language.js", "cartforge-wants-parser.js", "cartforge-additions.js", "cartforge-cart-press.js", "cart-press-content.js"];
const valuesOf = ({ entry, consent, check, added, record }) => ({ cartforgeConfirmedPlanV3: entry, cartforgeCheckProgressV1: check, cartforgeAddProgressV1: added, [PRESS_KEY]: consent, [RECORD_KEY]: record });
const sellerTab = ({ html = sellerHtml, values = valuesOf(stored()), url = SELLER_URL, answers = true } = {}) => tab({ html: html.replace("<body>", `<body>${header}`), url, files: SELLER_FILES, values,
  onClick({ document }) {
    if (!answers) return;
    document.getElementById(`stockRow${CAVERN}`).remove();
    document.querySelector(".main-nav-badge").textContent = "4";
    document.getElementById("value").textContent = "63,33 €";
  } });
const press = { action: "add", runId: "r1", row: 0, quantity: 1 };
{
  const page = sellerTab();
  assert.deepEqual(await page.send(press), { ok: true, pressed: true, proven: true });
  assert.deepEqual(page.log.clicks, ["button"], "one press of the row's own button");
  assert.deepEqual(page.values[RECORD_KEY].open, {}, "nothing left open");

  // No proof within 15 seconds: said so, and the same press is refused from then on, also after a reload.
  const silent = sellerTab({ answers: false });
  assert.deepEqual(await silent.send(press), { ok: true, pressed: true, proven: false });
  assert.ok(silent.waited() >= 15_000 && silent.waited() < 17_000);
  assert.deepEqual(Object.keys(silent.values[RECORD_KEY].open), [`add:${CAVERN}`]);
  assert.equal((await silent.send(press)).ok, false);
  const again = sellerTab({ values: { ...silent.values, [RECORD_KEY]: { ...silent.values[RECORD_KEY], pressedAt: NOW - 3000, open: { [`add:${CAVERN}`]: NOW - 3000 } } } });
  assert.equal((await again.send(press)).code, "unproven");
  assert.deepEqual([silent.log.clicks.length, again.log.clicks.length], [1, 0]);

  // Two messages at once: one press.
  const twice = sellerTab();
  const answers = await Promise.all([twice.send(press), twice.send(press)]);
  assert.deepEqual([answers.map((one) => one.code || one.proven).sort(), twice.log.clicks.length], [["busy", true], 1]);

  // The message alone is never enough, and pages that are not the offer's stay untouched.
  const refusals = {
    "no-consent": sellerTab({ values: valuesOf(stored(undefined, { consent: undefined })) }),
    "wrong-page": sellerTab({ url: SELLER_URL.replace("Seller01", "Seller02") }),
    challenge: sellerTab({ html: "<html><body><h1>Just a moment</h1><p>Checking your browser</p></body></html>" }),
    dearer: sellerTab({ values: valuesOf(stored([planRow({ unitPrice: 40 })])) }),
    missing: sellerTab({ values: valuesOf(stored([planRow({ articleId: "999" })])) }),
    language: sellerTab({ url: SELLER_URL.replace("/en/", "/de/") }),
    "page-changed": sellerTab({ html: sellerHtml.replaceAll("data-id-amount=", "data-id-number=") })
  };
  for (const [why, one] of Object.entries(refusals)) {
    const answer = await one.send(press);
    assert.deepEqual([answer.ok, answer.code, one.log.clicks.length], [false, why, 0], why);
    assert.ok(answer.error);
  }
  for (const path of ["/en/Magic/ShoppingCart/Checkout/Users/Seller01/Offers/Singles", "/en/Magic/Payment/Users/Seller01/Offers/Singles"]) {
    const checkout = sellerTab({ url: `https://www.cardmarket.com${path}?name=Cavern` });
    assert.deepEqual([(await checkout.send(press)).code, checkout.log.clicks.length], ["wrong-page", 0], "nothing is pressed on a checkout page, whatever loaded the script there");
  }
  assert.equal((await sellerTab().send({ ...press, action: "remove" })).code, "wrong-page");
  assert.equal((await sellerTab().send({ ...press, action: "buy" })).code, "wrong-page");

  // Stopped while the page was getting ready: the consent is read again right before the press.
  const stopped = sellerTab(), answer = stopped.send(press);
  delete stopped.values[PRESS_KEY];
  assert.deepEqual([(await answer).code, stopped.log.clicks.length], ["no-consent", 0]);
}
// Several copies: the page's own select gets the number first.
{
  const row = sellerHtml.indexOf(`id="stockRow${CAVERN}"`), end = sellerHtml.indexOf('id="stockRow', row + 20);
  const several = sellerHtml.slice(0, row) + sellerHtml.slice(row, end).replace(/(class="item-count[^"]*">)1</g, "$14<")
    .replace('<form method="POST"', `<select name="amount[${CAVERN}]" form="BuyAllForm">${[1, 2, 3, 4].map((n) => `<option value="${n}">${n}</option>`).join("")}</select><form method="POST"`) + sellerHtml.slice(end);
  const values = valuesOf(stored([planRow({ addQuantity: 2, selectedQuantity: 2 })]));
  let chosen = null;
  const page = tab({ html: several.replace("<body>", `<body>${header}`), url: SELLER_URL, files: SELLER_FILES, values, onClick({ document }) {
    const row = document.getElementById(`stockRow${CAVERN}`);
    chosen = row.querySelector("select").value;
    for (const count of row.querySelectorAll(".item-count")) count.textContent = "2";
    document.querySelector(".main-nav-badge").textContent = "5"; document.getElementById("value").textContent = "106,32 €";
  } });
  assert.deepEqual(await page.send({ ...press, quantity: 2 }), { ok: true, pressed: true, proven: true });
  assert.equal(chosen, "2");
  assert.ok(page.log.events.includes("change"), "Cardmarket's script hears the choice");
}

// ── which cart rows may be removed ─────────────────────────────────────────────────────────
{
  const { planRemovals } = pure.CartforgeMatching;
  const item = (articleId, cardName, quantity = 1, more = {}) => ({ articleId, cardName, quantity, condition: "Near Mint", price: "2,00 €", rawLine: `${quantity}x\n${cardName}`, ...more });
  const row = (sellerIndex, articleId, cardName, more = {}) => ({ sellerIndex, sellerDisplayName: `Seller0${sellerIndex}`, articleId, cardName, condition: "Near Mint", unitPrice: 2, quantity: 1, selectedQuantity: 1, decision: "selected", ...more });
  const plan = { optimizationSessionId: "s1", sellers: [{ sellerIndex: 1, sellerDisplayName: "Seller01", decision: "keep" }, { sellerIndex: 2, sellerDisplayName: "Seller02", decision: "drop" }],
    rows: [row(1, "1", "Sol Ring"), row(1, "2", "Swamp", { quantity: 3 }), row(2, "3", "Forest", { selectedQuantity: 0, decision: "rejected" }), row(1, "4", "Island", { decision: "add", addQuantity: 1, quantity: 0 })] };
  const cart = (...first) => [{ name: "Seller01", items: first }, { name: "Seller02", items: [item("3", "Forest"), item("9", "Black Lotus")] }, { name: "Seller07", items: [item("8", "Mox Pearl")] }];
  const full = plain(planRemovals(plan, cart(item("1", "Sol Ring"), item("2", "Swamp", 3), item("4", "Island"))));
  assert.deepEqual([full.complete, full.removals], [true, [{ articleId: "2", row: 1, quantity: 2, cartQty: 3 }, { articleId: "3", row: 2, quantity: 1, cartQty: 1 }]], "never the cards the plan does not know");
  const short = plain(planRemovals(plan, cart(item("1", "Sol Ring"), item("2", "Swamp", 3))));
  assert.equal(short.complete, false);

  const base = stored(plan.rows), ready = { ...base, entry: { ...base.entry, plan }, consent: { ...base.consent, kind: "remove", rows: [1, 2] }, check: { ...base.check, rows: [{ row: 0, quantity: 1 }], cartCount: null }, runId: "r1" };
  const decide = (changes) => { const answer = plain(decideRemove({ ...ready, row: 1, page: full, ...changes })); return answer.ok ? [answer.articleId, answer.quantity, answer.cartQty] : answer.code; };
  assert.deepEqual(decide({}), ["2", 2, 3]);
  assert.equal(decide({ page: short }), "incomplete", "nothing is removed before every new card is in");
  assert.equal(decide({ row: 0 }), "no-consent");
  assert.equal(decide({ row: 0, consent: { ...ready.consent, rows: [0] } }), "not-planned", "a card the plan keeps");
  assert.equal(decide({ consent: { ...ready.consent, kind: "add" } }), "no-consent");
  assert.equal(decide({ record: plain(pressed(undefined, "s1", "remove:2", NOW - 4500)), check: { ...ready.check, loadedAt: iso(5000) } }), "unproven");
}

// ── on the cart page: the article's own bin, with the copies to remove ─────────────────────
{
  const SWAMP = "2227256618"; // seven copies
  const rows = [planRow({ cardName: "Swamp (V.1)", articleId: SWAMP, decision: "selected", quantity: 7, selectedQuantity: 4, unitPrice: 0.47 })];
  const base = stored(rows, { check: { ...stored().check, rows: [{ row: 0, quantity: 7 }], cartCount: null } });
  const removeTab = (removal, state = base, answers = true) => {
    const cart = { [SWAMP]: 7, 2226977109: 1 };
    let chosen = null;
    const page = tab({ html: cartHtml, url: CART_URL, files: ["cartforge-language.js", "cartforge-cart-press.js", "cart-press-content.js"], values: valuesOf({ ...state, consent: { ...state.consent, kind: "remove" } }),
      onClick({ document }) { chosen = document.querySelector(`select[name="amount-${SWAMP}"]`).value; if (answers) cart[SWAMP] -= Number(chosen); } });
    page.scope.KaikataCartPage = { read: () => ({ ok: true, complete: true, removals: [removal], articles: { ...cart } }) };
    return { page, cart, chosen: () => chosen };
  };
  const remove = { action: "remove", runId: "r1", row: 0 };
  let one = removeTab({ articleId: SWAMP, row: 0, quantity: 3, cartQty: 7 });
  assert.deepEqual(await one.page.send(remove), { ok: true, pressed: true, proven: true });
  assert.deepEqual([one.chosen(), one.cart[SWAMP], one.page.log.clicks], ["3", 4, ["button"]]);
  one = removeTab({ articleId: SWAMP, row: 0, quantity: 3, cartQty: 6 });
  assert.deepEqual([(await one.page.send(remove)).code, one.page.log.clicks.length], ["page-changed", 0], "the page offers other copies than KAIKATA read");
  one = removeTab({ articleId: "404", row: 0, quantity: 1, cartQty: 1 });
  assert.deepEqual([(await one.page.send(remove)).code, one.page.log.clicks.length], ["page-changed", 0]);
  one = removeTab({ articleId: SWAMP, row: 0, quantity: 3, cartQty: 7 }, base, false);
  assert.deepEqual(await one.page.send(remove), { ok: true, pressed: true, proven: false });
}

// ── consent and lock in the panel, and a press that is sent once ───────────────────────────
{
  const values = {}; let time = 1_000_000;
  const chrome = (send) => ({ storage: { local: { get: async (key) => ({ [key]: values[key] }), set: async (one) => { Object.assign(values, one); }, remove: async (key) => { delete values[key]; } }, onChanged: { addListener() {} } }, tabs: { sendMessage: send } });
  const hostWith = (send) => createExtensionHost({ chrome: chrome(send), now: () => time, answerPauseMs: 0, pageTimeoutMs: 20 });
  const host = hostWith(async () => ({ ok: true })), claim = (runId) => host.claimCartPress({ runId, sessionId: "s1", kind: "add", rows: [0] });
  assert.equal(await claim("a"), true);
  assert.equal(await claim("b"), false, "a second panel waits");
  assert.equal(await host.beatCartPress("b"), false);
  await host.releaseCartPress("b");
  assert.equal(values[CART_PRESS_KEY].runId, "a", "nobody else ends the run");
  time += CART_PRESS_STALE_MS;
  assert.equal(await claim("b"), true, "a closed panel does not block forever");
  await host.releaseCartPress("b");
  assert.equal(values[CART_PRESS_KEY], undefined);
  assert.deepEqual((await Promise.all([claim("c"), claim("d")])).filter(Boolean).length, 1, "both at the same moment: one wins");

  for (const send of [async () => { throw new Error("the page was left"); }, async () => undefined, () => new Promise(() => {})]) {
    let sent = 0;
    assert.deepEqual(await hostWith((...args) => { sent += 1; return send(...args); }).pressCart(4, { action: "add" }), { ok: true, pressed: true, proven: false });
    assert.equal(sent, 1, "never sent again: it may have been pressed");
  }
}

// ── no script that presses runs on a checkout page ─────────────────────────────────────────
{
  const fits = (pattern, url) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(url);
  const runsOn = (entry, url) => entry.matches.some((one) => fits(one, url)) && !(entry.exclude_matches || []).some((one) => fits(one, url));
  const pressing = manifest.content_scripts.filter((entry) => entry.js.includes("cart-press-content.js"));
  assert.equal(pressing.length, 2);
  for (const host of ["www.cardmarket.com", "m.cardmarket.com"]) for (const language of ["en", "de", "fr", "es", "it"]) for (const path of ["Magic/ShoppingCart/Checkout", "Magic/ShoppingCart/Checkout/", "Magic/ShoppingCart/Checkout/Payment", "Magic/Checkout", "ShoppingCart/Checkout", "Magic/Orders/1", "Magic/Wants/ShoppingWizard"]) {
    assert.ok(!pressing.some((entry) => runsOn(entry, `https://${host}/${language}/${path}`)), `${host}/${language}/${path}`);
  }
  assert.ok(pressing.some((entry) => runsOn(entry, CART_URL)) && pressing.some((entry) => runsOn(entry, SELLER_URL)));
}
console.log("✓ cart-press: consent, every refusal, one proven press, lock, checkout");
