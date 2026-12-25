// The panel's wants-list and Wizard reading without a screen: storing, automatic scanning, list
// recognition, and every failure handed to the step views.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

globalThis.window = { addEventListener() {}, dispatchEvent() {}, requestAnimationFrame: (run) => setTimeout(run, 0), setTimeout };
const { initPanelCaptures } = await import("../src/panel-captures.mjs?v=20261225m7");
const { parseExtractedCartPayload } = await import("../src/importer.mjs?v=20261225m7");
const { state, ui } = await import("../src/app-context.mjs?v=20261225m7");
const { CAPTURES_KEY } = await import("../src/page-captures.mjs?v=20261225m7");
ui.render = () => {};
const importCart = (payload) => {
  state.parsed = parseExtractedCartPayload(JSON.stringify(payload), state.shippingData).parsed;
  state.activeDemandGroups = null;
  state.variantPreferences = {}; // like the real import
};

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf8");
state.shippingData = JSON.parse(read("../shipping_data.json"));
const sandbox = vm.createContext({ URL });
for (const name of ["wants-parser", "wantslist-parser", "wizard-parser"]) vm.runInContext(read(`../extension/cartforge-${name}.js`), sandbox);
const plain = (value) => JSON.parse(JSON.stringify(value));
const wizardData = plain(sandbox.CartforgeWizardParser.parseWizardResults(read("fixtures/pages-2026-12/wizard-results.html")));
const wantsApi = Object.entries(sandbox).find(([key]) => /wantslist/i.test(key))[1];
const listData = plain(Object.values(wantsApi).find((value) => typeof value === "function")(read("fixtures/pages-2026-12/wants-list.html"), "https://www.cardmarket.com/en/Magic/Wants/90000001"));

const listCapture = (id = "90000001", hours = 0) => ({ schemaVersion: 1, kind: "wants-list", capturedAt: new Date(Date.now() - hours * 3600000).toISOString(), sourceUrl: `https://www.cardmarket.com/en/Magic/Wants/${id}`,
  data: { ...listData, id, name: `List ${id}` } });
const wizardCapture = { schemaVersion: 1, kind: "wizard", capturedAt: new Date().toISOString(), sourceUrl: "https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard/Result", data: wizardData };

async function start({ stored, pages = [], answers = {}, options = {} } = {}) {
  const data = stored ? { [CAPTURES_KEY]: stored } : {};
  const fake = { failGet: false, failSet: false, listener: null, data, answers, pages };
  fake.host = {
    surface: "panel",
    storage: {
      get: async () => { if (fake.failGet) throw new Error("locked"); return structuredClone(data); },
      set: async (values) => { if (fake.failSet) throw new Error("QUOTA_BYTES"); Object.assign(data, structuredClone(values)); }
    },
    getActivePage: async () => fake.active || { tabId: 9, url: "" },
    getOpenCapturePages: async () => fake.pages,
    readCapturePage: async (kind, page) => fake.answers[page?.tabId ?? 9] || { ok: false, error: "Reload that tab." },
    onActivePageChanged: (listener) => { fake.listener = listener; }
  };
  Object.assign(fake, options.before || {});
  await initPanelCaptures(fake.host, { saved: null, importCart, ...options, onChange: (api) => { fake.api = api; } });
  return fake;
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

state.parsed = { sellers: [] };
// Open list pages are read by themselves and stored; the Wizard result then finds its list.
let panel = await start({ pages: [{ tabId: 1, url: "https://www.cardmarket.com/en/Magic/Wants/90000001" }], answers: { 1: { ok: true, capture: listCapture() }, 9: { ok: true, capture: wizardCapture } } });
assert.equal(panel.api.view.lists.find((list) => list.capture)?.id, "90000001");
assert.ok(panel.data[CAPTURES_KEY].lists["90000001"].capture, "the automatic read is stored");
const wizardRead = await panel.api.readWizard();
assert.equal(wizardRead, true, panel.api.view.error);
assert.equal(state.parsed.source, "wizard-capture");
assert.deepEqual([panel.api.view.recognized.kind, panel.api.view.applied?.capture.data.id], ["one", "90000001"]);
assert.equal(state.activeDemandGroups.length, 12);
panel.api.choose(true); assert.equal(panel.api.view.choosing, true);
await panel.api.useStored("90000001"); assert.equal(panel.api.view.choosing, false);

// A minimum condition chosen for a row whose list shows none is saved, holds after a re-apply and can be asked again.
{
  const blank = listCapture();
  blank.data = { ...blank.data, wants: blank.data.wants.map((want, index) => index ? want : { ...want, minCondition: null }) };
  const id = String(blank.data.wants[0].idWant);
  const chooser = await start({ stored: { schemaVersion: 1, selectedListId: "90000001", wizard: null, lists: { 90000001: { id: "90000001", name: "List", capture: blank } } }, answers: { 9: { ok: true, capture: wizardCapture } } });
  await chooser.api.readWizard();
  await chooser.api.useStored("90000001");
  const rule = () => state.activeDemandGroups.find((group) => group.wantId === id).selectedWant.minCondition;
  const open = () => state.demandAmbiguities.filter((entry) => entry.key === id).length;
  assert.deepEqual([rule(), open()], [null, 1]);
  chooser.api.chooseCondition(id, "GD");
  assert.deepEqual([rule(), open(), chooser.api.view.overrides[id]], ["GD", 0, ["choice:minCondition:GD"]]);
  await chooser.api.useStored("90000001");
  assert.deepEqual([rule(), open()], ["GD", 0]);
  chooser.api.chooseCondition(id, null);
  assert.deepEqual([rule(), open(), chooser.api.view.overrides[id]], [null, 1, undefined]);
}

// Two fitting lists: a question. Later scans never apply one either; the user's answer does.
const two = { schemaVersion: 1, selectedListId: "90000001", wizard: null, lists: Object.fromEntries(["90000001", "90000002"].map((id) => [id, { id, name: `List ${id}`, capture: listCapture(id) }])) };
panel = await start({ stored: two, answers: { 9: { ok: true, capture: wizardCapture } } });
await panel.api.readWizard();
assert.deepEqual([panel.api.view.recognized.kind, panel.api.view.applied], ["several", null]);
await panel.api.useStored("90000002");
assert.equal(panel.api.view.applied.capture.data.id, "90000002");

// An old match is not used until its page was read again; the scan does that.
const old = { ...two, lists: { 90000001: { id: "90000001", name: "List", capture: listCapture("90000001", 25) } } };
panel = await start({ stored: old, answers: { 9: { ok: true, capture: wizardCapture }, 1: { ok: true, capture: listCapture() } } });
await panel.api.readWizard();
assert.deepEqual([panel.api.view.recognized.kind, panel.api.view.applied], ["old", null]);
panel.pages = [{ tabId: 1, url: "https://www.cardmarket.com/en/Magic/Wants/90000001" }];
panel.listener(); await settle();
assert.deepEqual([panel.api.view.recognized.kind, panel.api.view.applied?.capture.data.id], ["one", "90000001"]);

// Once the user went on without a list, nothing is applied behind their back.
panel = await start({ stored: { ...two, lists: { 90000001: two.lists["90000001"] } }, answers: { 9: { ok: true, capture: wizardCapture } }, options: { mayUseList: () => false } });
await panel.api.readWizard();
assert.equal(panel.api.view.applied, null);

// The same before Lists was accepted: the list is recognized again, and the changed quantity stays. A list
// read again in the meantime counts with its new quantities, except where the user chose their own.
for (const reread of [false, true]) {
  panel = await start({ stored: { ...two, lists: { 90000001: two.lists["90000001"] } }, answers: { 9: { ok: true, capture: wizardCapture } } });
  await panel.api.readWizard();
  assert.equal(panel.api.view.applied?.capture.data.id, "90000001");
  const names = Object.keys(state.desiredQuantityByCard).filter((name) => state.desiredQuantityByCard[name] > 1);
  state.desiredQuantityByCard[names[0]] = 1;
  if (reread) {
    const newer = listCapture();
    newer.data = { ...newer.data, wants: newer.data.wants.map((want) => ({ ...want, quantity: want.quantity + 1 })) };
    panel.pages = [{ tabId: 1, url: "https://www.cardmarket.com/en/Magic/Wants/90000001" }];
    panel.answers[1] = { ok: true, capture: newer };
    panel.listener(); await settle();
  }
  const listed = state.desiredQuantityByCard[names[1]];
  panel.answers[9] = { ok: true, capture: { ...plain(wizardCapture), capturedAt: new Date().toISOString() } };
  await panel.api.readWizard();
  assert.equal(state.desiredQuantityByCard[names[0]], 1, `changed quantity, list read again: ${reread}`);
  assert.equal(state.desiredQuantityByCard[names[1]], listed + (reread ? 1 : 0));
}

// A second, dearer result of the same list: the cheaper one stays imported, list and changed
// quantities stay, and the new one is ready to add its offers. Lists was already accepted by then.
let accepted = false;
panel = await start({ stored: { ...two, lists: { 90000001: two.lists["90000001"] } }, answers: { 9: { ok: true, capture: wizardCapture } }, options: { mayUseList: () => !accepted } });
await panel.api.readWizard();
accepted = true;
const [changedCard] = Object.keys(state.desiredQuantityByCard);
state.desiredQuantityByCard[changedCard] = 1;
const second = plain({ ...wizardCapture, sourceUrl: "https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard/Results/2" });
Object.assign(second.data.sellers[0], { sellerName: "Other", shipping: 40, total: second.data.sellers[0].articleValue + 40 });
panel.answers[9] = { ok: true, capture: second };
await panel.api.readWizard();
assert.equal(state.wizardResults.length, 2);
assert.ok(!state.parsed.sellers.some((seller) => seller.sellerName === "Other"));
assert.equal(panel.api.view.applied?.capture.data.id, "90000001");
assert.equal(state.desiredQuantityByCard[changedCard], 1);
assert.equal(panel.data[CAPTURES_KEY].wizards.length, 2, "both are stored");

// A version the user excluded stays excluded after another result was read, with and without a list.
for (const lists of [{ 90000001: two.lists["90000001"] }, {}]) {
  panel = await start({ stored: { ...two, lists }, answers: { 9: { ok: true, capture: wizardCapture } } });
  await panel.api.readWizard();
  const [card] = Object.keys(state.desiredQuantityByCard);
  state.variantPreferences = { [card]: { "some version": "exclude" }, "Not in this order": { any: "exclude" } };
  panel.answers[9] = { ok: true, capture: second };
  await panel.api.readWizard();
  assert.deepEqual(state.variantPreferences, { [card]: { "some version": "exclude" } });
  // Another order starts without them.
  const other = plain(second);
  other.sourceUrl += "3"; other.data.sellers = other.data.sellers.slice(0, 1);
  panel.answers[9] = { ok: true, capture: other };
  await panel.api.readWizard();
  if (!Object.keys(lists).length) assert.deepEqual(state.variantPreferences, {});
}

// The same results page opened again was not calculated again: its first time counts, also for the import.
panel = await start({ answers: { 9: { ok: true, capture: second } } });
const early = { ...second, capturedAt: new Date(Date.now() - 3600000).toISOString() };
panel.answers[9] = { ok: true, capture: early };
await panel.api.readWizard();
panel.answers[9] = { ok: true, capture: { ...plain(second), capturedAt: new Date().toISOString() } };
await panel.api.readWizard();
assert.deepEqual([state.parsed.extractedAt, state.wizardResults.map((entry) => entry.capturedAt)], [early.capturedAt, [early.capturedAt]]);

// Sellers of the list's seller table, without those of the imported result; dear parcels last.
const [inOrder] = state.parsed.sellers;
const seller = (sellerName, country, copies) => ({ sellerName, country, sellerType: "Professional", copies, percent: 90 });
const topSellers = { loaded: true, unreadRows: 0, sellers: [seller(inOrder.sellerName, "Germany", 30), seller("Far", "Spain", 29), seller("Near", "Germany", 29), seller("Few", "Germany", 20)] };
const withTable = listCapture();
panel.answers[9] = { ok: true, capture: { ...withTable, data: { ...withTable.data, topSellers } } };
await panel.api.readList();
const listId = withTable.data.id;
assert.deepEqual(panel.api.topSellers(listId).sellers.map(({ sellerName }) => sellerName), ["Near", "Far", "Few"]);
assert.deepEqual([panel.api.topSellers(listId).found, panel.api.topSellers("1").state], [4, "missing"]);
// Reading that table again changes neither the list in use nor the user's quantities.
const [ownCard] = Object.keys(state.desiredQuantityByCard);
state.desiredQuantityByCard[ownCard] = 7;
const inUse = panel.api.view.applied;
assert.equal(await panel.api.readTopSellers(listId), "");
assert.deepEqual([panel.api.view.applied, state.desiredQuantityByCard[ownCard]], [inUse, 7]);
assert.match(await panel.api.readTopSellers("1"), /another wants list/);
panel.answers[9] = { ok: true, capture: { ...listCapture(), data: { ...listCapture().data, topSellers: { loaded: false, sellers: [], unreadRows: 0 } } } };
assert.equal(await panel.api.readTopSellers(listId), "", "the table read before still counts");
panel.answers[9] = { ok: false, error: "Cardmarket page changed." };
assert.equal(await panel.api.readTopSellers(listId), "Cardmarket page changed.");
assert.equal(panel.api.view.error, "", "not said a second time in Cart");

// The list's missing cards: off for a cart, added on a press, kept over a reload and a new reading of the list, gone with another cart.
{
  const cartOf = () => ({ source: "cartforge-cardmarket-extension", sellers: wizardData.sellers.filter((one) => !one.articles.some((article) => article.cardName === "Ancient Tomb"))
    .map((one) => ({ sellerName: one.sellerName, sellerCountry: one.country, items: one.articles.map((article) => ({ articleId: article.idArticle, productId: article.idProduct, cardName: article.cardName, condition: article.condition, language: article.language, quantity: article.quantity, price: article.unitPrice, foil: article.foil })) })) });
  const missing = () => state.activeDemandGroups.filter((group) => group.missingFromResult).map((group) => group.displayCardName);
  const stored = { schemaVersion: 1, selectedListId: "90000001", wizard: null, lists: { 90000001: { id: "90000001", name: "List", capture: listCapture() } } };
  const key = String(listData.wants.find((want) => want.cardName === "Ancient Tomb").idWant);
  importCart(cartOf());
  let one = await start({ stored, answers: { 9: { ok: true, capture: listCapture() } } });
  await one.api.useStored("90000001");
  const kept = Object.keys(state.desiredQuantityByCard)[0];
  state.desiredQuantityByCard[kept] = 3;
  state.variantPreferences[kept] = { some: "prefer" };
  assert.deepEqual([missing(), one.api.view.adding], [[], false]);
  one.api.addMissing();
  assert.deepEqual([missing(), one.api.view.adding, one.api.view.lifted], [["Ancient Tomb"], true, {}]);
  assert.deepEqual([state.desiredQuantityByCard[kept], state.variantPreferences[kept]], [3, { some: "prefer" }], "the user's own choices stay");
  await one.api.readList();
  assert.deepEqual(missing(), ["Ancient Tomb"], "the same list read again");
  // Left out by hand, added again, undone.
  one.api.accept(key);
  assert.deepEqual(missing(), []);
  one.api.addMissing();
  assert.deepEqual(missing(), ["Ancient Tomb"]);
  const saved = plain({ listId: "90000001", overrides: one.api.view.overrides, addMissing: one.api.view.lifted, quantities: state.desiredQuantityByCard });
  importCart(cartOf());
  one = await start({ stored, options: { saved } });
  assert.deepEqual([missing(), one.api.view.adding], [["Ancient Tomb"], true], "after a reload");
  one.api.undoMissing();
  assert.deepEqual([missing(), one.api.view.adding, one.api.view.overrides[key].length], [[], false, 1]);
  one.api.addMissing();
  one.api.dropMissing([{ missingFromResult: true, wantId: key, cardName: `want:${key}:Ancient Tomb`, missingQuantity: 1 }]);
  assert.deepEqual(missing(), []);
  one.api.addMissing();
  importCart(cartOf());
  await one.api.useStored("90000001");
  assert.deepEqual([missing(), one.api.view.adding], [[], false], "another cart starts without them");
}

// Failures reach the views: a page that could not be read by itself, a full storage, a lost store.
panel = await start({ pages: [{ tabId: 3, url: "https://www.cardmarket.com/en/Magic/Wants/7" }], answers: { 3: { ok: false, error: "Cardmarket page changed: no rows." } } });
assert.match(panel.api.view.readErrors[0].text, /Cardmarket page changed: no rows\./);
panel.pages = []; panel.listener(); await settle();
assert.deepEqual(panel.api.view.readErrors, [], "gone with its tab");
panel.answers[9] = { ok: true, capture: listCapture() }; panel.failSet = true;
await panel.api.readList();
assert.match(panel.api.view.saveError, /not saved/i);
assert.ok(panel.api.view.lists.length, "kept in the panel");
panel.failSet = false; await panel.api.retry();
assert.equal(panel.api.view.saveError, "");
panel = await start({ options: { before: { failGet: true } } });
assert.equal(panel.api.view.loadError, true);
assert.equal(await panel.api.readList(), false, "never writes over data that could not be read");
panel.failGet = false; await panel.api.retry();
assert.deepEqual([panel.api.view.loadError, panel.api.view.saveError], [false, ""]);
console.log("✓ panel-captures: scan, store, recognition, failures");
process.exit(0);
