// "Show" on a seller's page (KAIKATA_FIND_OFFER): the content scripts the manifest puts on that page run on
// an anonymized seller page, asked by the real extension host. Only the DOM and `chrome` are small fakes.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { createExtensionHost, FIND_OFFER_MESSAGE } from "../src/host.mjs?v=20261225z3";
import { createOfferSearch } from "../src/offer-search.mjs?v=20261225z3";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const manifest = JSON.parse(await read("extension/manifest.json"));
const fixture = await read("tests/fixtures/pages-2026-12-23/seller-01.html");
const URL_OF = "https://www.cardmarket.com/en/Magic/Users/Seller01/Offers/Singles?name=Cavern%20of%20Souls&sortBy=name_asc";
const CAVERN = "2179297259"; // Cavern of Souls, EX, 46.99 €, one copy
const matches = (pattern, url) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(url.split("?")[0]);
const scripts = manifest.content_scripts.filter((entry) => entry.matches.some((pattern) => matches(pattern, URL_OF))
  && !(entry.exclude_matches || []).some((pattern) => matches(pattern, URL_OF))).flatMap((entry) => entry.js);
const sources = await Promise.all(scripts.map((name) => read(`extension/${name}`)));

const parserOnly = { URL };
vm.runInNewContext(await read("extension/cartforge-wants-parser.js"), parserOnly);
const { parseHtml } = parserOnly.CartforgeWantsParser;

// ── a document over the parser's tree, with what the content scripts use ───────────────────
function fakeDom(html) {
  const log = { scrolled: [], clicks: [], events: [] };
  const wrapped = new WeakMap();
  const wrap = (node) => {
    if (!node) return null;
    if (!wrapped.has(node)) wrapped.set(node, element(node));
    return wrapped.get(node);
  };
  const textOf = (node) => (node.tag === "#text" ? node.text : (node.children || []).map(textOf).join(""));
  const descendants = (node) => (node.children || []).filter((child) => child.tag !== "#text").flatMap((child) => [child, ...descendants(child)]);
  // tag, #id, .class and [attr], [attr="v"], [attr^="v"]; a space means "somewhere below".
  const fitsOne = (node, selector) => {
    const parts = selector.match(/^[a-z0-9-]+|[#.][\w-]+|\[[^\]]+\]/gi);
    assert.equal(parts?.join(""), selector, `this fake DOM cannot read the selector ${selector}`);
    return parts.every((part) => {
      if (part.startsWith("#")) return node.attrs.id === part.slice(1);
      if (part.startsWith(".")) return ` ${node.attrs.class || ""} `.includes(` ${part.slice(1)} `);
      if (!part.startsWith("[")) return node.tag === part;
      const [, name, how, value] = part.match(/^\[([\w-]+)(?:(\^?=)"(.*)")?\]$/);
      const has = node.attrs[name];
      return has !== undefined && (!how || (how === "=" ? has === value : has.startsWith(value)));
    });
  };
  const find = (root, selector) => selector.split(/\s+/).reduce((nodes, step) => [...new Set(nodes.flatMap((node) => descendants(node).filter((one) => fitsOne(one, step))))], [root]);
  function element(node) {
    return {
      node,
      style: {},
      get id() { return node.attrs.id || ""; },
      get textContent() { return textOf(node); },
      set textContent(value) { node.children = [{ tag: "#text", text: String(value), parent: node }]; },
      setAttribute(name, value) { node.attrs[name] = String(value); },
      querySelector: (selector) => wrap(find(node, selector)[0]),
      querySelectorAll: (selector) => find(node, selector).map(wrap),
      prepend(child) { child.node.parent = node; node.children.unshift(child.node); },
      remove() { node.parent.children = node.parent.children.filter((one) => one !== node); },
      addEventListener() {},
      scrollIntoView() { log.scrolled.push(node.attrs.id); },
      click() { log.clicks.push(node.attrs.id || node.tag); },
      submit() { log.clicks.push("submit"); },
      requestSubmit() { log.clicks.push("submit"); },
      dispatchEvent(event) { log.events.push(event.type); }
    };
  }
  const root = parseHtml(html);
  const document = {
    documentElement: { outerHTML: html },
    body: {},
    querySelector: (selector) => wrap(find(root, selector)[0]),
    querySelectorAll: (selector) => find(root, selector).map(wrap),
    getElementById: (id) => wrap(descendants(root).find((node) => node.attrs.id === id)),
    createElement: (tag) => wrap({ tag, attrs: {}, children: [] }),
    addEventListener() {}
  };
  return { document, log };
}

// ── the page as Cardmarket's tab: its content scripts, and what they stored ────────────────
function sellerTab({ html = fixture, url = URL_OF, stored = {}, holdStorage = false } = {}) {
  const { document, log } = fakeDom(html);
  const listeners = [], changes = [], waiting = [];
  const chrome = {
    runtime: { onMessage: { addListener: (listener) => listeners.push(listener) } },
    storage: {
      local: {
        get(keys, callback) {
          const answer = () => Object.fromEntries([].concat(keys).filter((key) => key in stored).map((key) => [key, stored[key]]));
          if (!callback) return Promise.resolve(answer());
          if (holdStorage) waiting.push(() => callback(answer())); else queueMicrotask(() => callback(answer()));
        },
        set: async (values) => { Object.assign(stored, values); },
        remove: async (key) => { delete stored[key]; }
      },
      onChanged: { addListener: (listener) => changes.push(listener) }
    }
  };
  const address = new URL(url);
  const scope = vm.createContext({ document, chrome, location: { href: url, pathname: address.pathname }, URL, setTimeout, clearTimeout,
    MutationObserver: class { observe() {} }, Event: class { constructor(type) { this.type = type; } } });
  sources.forEach((source, index) => vm.runInContext(source, scope, { filename: scripts[index] }));
  // As Chrome does it: every listener hears the message; the one that answers later returns true.
  const send = (message) => new Promise((resolve, reject) => {
    const copy = vm.runInContext(`(${JSON.stringify(message)})`, scope);
    const later = listeners.map((listener) => listener(copy, {}, (answer) => resolve(JSON.parse(JSON.stringify(answer))))).includes(true);
    if (!later) reject(new Error("no content script answered"));
  });
  const marks = (articleId) => document.getElementById(`stockRow${articleId}`)?.querySelectorAll("[data-cartforge-add]").map((mark) => mark.textContent) ?? [];
  return { send, marks, log, stored, document, release: () => waiting.splice(0).forEach((run) => run()) };
}

const hostFor = (tab) => createExtensionHost({ answerPauseMs: 0, chrome: { storage: { local: {}, onChanged: { addListener() {} } },
  tabs: { sendMessage: (tabId, message) => tab.send(message) } } });
const ask = (tab, changes = {}) => hostFor(tab).findOffer(4, { articleId: CAVERN, sellerName: "Seller01", inCart: 0, left: 1, maxPrice: 46.995, ...changes });
const planRow = (articleId, changes = {}) => ({ articleId, decision: "add", addQuantity: 1, selectedQuantity: 1, sellerDisplayName: "Seller01", ...changes });
const planStored = (rows) => ({ cartforgeConfirmedPlanV3: { plan: { optimizationSessionId: "s1", rows } } });
const untouched = (tab) => assert.deepEqual([tab.log.clicks, tab.log.events], [[], []], "KAIKATA presses nothing");

assert.ok(scripts.includes("wants-page.js") && scripts.indexOf("cartforge-wants-parser.js") >= 0, "the manifest puts the scripts on a seller's page");

// The offer is there: its price, copies and condition, marked and scrolled to. Nothing is pressed.
{
  const tab = sellerTab({ stored: planStored([planRow(CAVERN)]) });
  assert.deepEqual(await ask(tab), { ok: true, pages: 1, cartCopies: 0, offer: { price: 46.99, available: 1, condition: "EX" } });
  assert.deepEqual(tab.marks(CAVERN), ["ADD ×1"]);
  assert.deepEqual(tab.log.scrolled, [`stockRow${CAVERN}`]);
  untouched(tab);
}

// The cart count comes from the page header (cut from the fixture, so it is put back as Cardmarket writes it).
{
  const header = '<a id="cart" href="#"><span class="badge text-bg-success main-nav-badge">3</span><span>12,34 €</span></a>';
  assert.equal((await ask(sellerTab({ html: fixture.replace("<body>", `<body>${header}`) }))).cartCopies, 3);
}

// Not on this page: an answer without an offer, no mark, no scrolling.
{
  const tab = sellerTab({ stored: planStored([planRow("999")]) });
  assert.deepEqual(await ask(tab, { articleId: "999" }), { ok: true, pages: 1, cartCopies: 0, offer: null });
  assert.deepEqual([tab.log.scrolled, tab.document.querySelectorAll("[data-cartforge-add]").length], [[], 0]);
}

// Dearer than planned: shown, but not offered to be added.
{
  const tab = sellerTab({ stored: planStored([planRow(CAVERN)]) });
  assert.equal((await ask(tab, { maxPrice: 40 })).offer.price, 46.99);
  assert.deepEqual(tab.marks(CAVERN), []);
}

// A card the plan keeps gets a mark only once the panel asks for it; copies in the cart are named.
{
  const tab = sellerTab({ stored: planStored([planRow(CAVERN, { decision: "selected", addQuantity: undefined, selectedQuantity: 2 })]) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(tab.marks(CAVERN), [], "not asked for yet");
  await ask(tab, { inCart: 1 });
  assert.deepEqual(tab.marks(CAVERN).sort(), ["ADD ×1", "In cart ×1"]);
  await ask(tab, { inCart: 1 });
  assert.equal(tab.marks(CAVERN).length, 2, "asking again does not add marks");
}

// The panel asks right after opening the page: the answer waits for the stored plan.
{
  const tab = sellerTab({ stored: planStored([planRow(CAVERN)]), holdStorage: true });
  let answer = null;
  const pending = ask(tab).then((result) => { answer = result; });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(answer, null);
  tab.release();
  await pending;
  assert.deepEqual([answer.ok, tab.marks(CAVERN)], [true, ["ADD ×1"]]);
}

// The pages that must never read as "sold".
{
  const code = async (tab, changes) => { const answer = await ask(tab, changes); assert.equal(answer.ok, false, JSON.stringify(answer)); assert.ok(answer.error); return answer.code; };
  assert.equal(await code(sellerTab(), { sellerName: "Seller02" }), "wrong-page");
  assert.equal((await ask(sellerTab(), { sellerName: "SELLER01" })).ok, true, "the name's case does not matter");
  assert.equal(await code(sellerTab({ html: "<html><body><h1>Just a moment</h1><p>Checking your browser</p></body></html>" })), "challenge");

  // One article's row, changed. The other rows stay as they are.
  const inRow = (change) => {
    const from = fixture.indexOf(`id="stockRow${CAVERN}"`), to = fixture.indexOf('id="stockRow', from + 20);
    const changed = change(fixture.slice(from, to));
    assert.notEqual(changed, fixture.slice(from, to), "the change hit the row");
    return fixture.slice(0, from) + changed + fixture.slice(to);
  };
  assert.equal(await code(sellerTab({ html: inRow((row) => row.replace(/46,99\s*€/g, "—")) })), "unreadable", "no price");
  assert.equal(await code(sellerTab({ html: inRow((row) => row.replace(/(class="item-count[^"]*">)1</g, "$1<")) })), "unreadable", "no quantity");
}

// The panel's search end to end: found, dearer, and gone after both addresses.
{
  const row = { index: 3, articleId: CAVERN, sellerDisplayName: "Seller01", cardName: "Cavern of Souls", condition: "Excellent", unitPrice: 46.99 };
  const search = async (changes) => {
    const tab = sellerTab(), host = hostFor(tab), opened = [];
    const run = createOfferSearch({ redraw() {}, host: { findOffer: host.findOffer, openPage: async (url) => { opened.push(url); return { ok: true, tabId: 4 }; } } });
    const error = await run.show({ ...row, ...changes }, { sessionId: "s1", inCart: 0, left: 1, copies: 0 });
    return [error, run.current.state, opened.length];
  };
  assert.deepEqual(await search({}), ["", "found", 1]);
  assert.deepEqual(await search({ unitPrice: 40 }), ["", "dearer", 1]);
  assert.deepEqual(await search({ articleId: "999" }), ["", "sold", 2]);
}

// The host's message name is the one the page listens for; other messages are not answered by it.
assert.equal(FIND_OFFER_MESSAGE, "KAIKATA_FIND_OFFER");
await assert.rejects(sellerTab().send({ type: "KAIKATA_SOMETHING_ELSE" }), /no content script answered/);

console.log("✓ find-offer: Show on a seller's page, from the host's message to the mark on the offer");
