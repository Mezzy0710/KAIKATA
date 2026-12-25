import assert from "node:assert/strict";
import { createAlertService, updateAlerts, ALERTS_KEY, OFFERS_KEY } from "../src/watchlist-alerts.mjs";
import { requestDesktopAlerts, desktopAlert, registerAlertClicks } from "../src/watchlist-desktop.mjs";
import { WATCHLIST_KEY } from "../src/watchlist.mjs";
import { createGuideStore } from "../src/guide-store.mjs";
import { memoryDatabase } from "./helpers/price-files.mjs";

let time = Date.parse("2026-12-20T12:00:00Z");
const iso = () => new Date(time).toISOString();
const rule = { id: "1", cardName: "Card", printing: { productId: "123" }, finish: "nonfoil",
  quantity: 2, targetBasis: "unit", targetCents: 500, paused: false, createdAt: iso(), updatedAt: iso() };
const data = { [WATCHLIST_KEY]: { schemaVersion: 1, entries: [rule] } };
let fail = false;
const storage = {
  async get(keys) { return structuredClone(Object.fromEntries([keys].flat().map(k => [k, data[k]]))); },
  async set(values) { if (fail) throw new Error("quota"); Object.assign(data, structuredClone(values)); }
};
let allowed = false;
const sent = [];
let clicked, opened;
const api = {
  permissions: { request: async () => allowed, contains: async () => allowed, onAdded: { addListener() {} } },
  runtime: { getURL: path => "chrome-extension://test/" + path },
  notifications: {
    create: async (id, opts) => sent.push({ id, ...opts }),
    onClicked: { addListener(fn) { clicked = fn; }, hasListener: () => false }
  },
  tabs: { create({ url }) { opened = url; } }
};
registerAlertClicks(api);
const database = memoryDatabase(), guides = createGuideStore({ storage, open: async () => database });
const storeGuide = value => guides.update(() => value);
const restart = () => createAlertService({ storage, guides, now: () => time, notify: item => desktopAlert(api, item) });
let run = restart();
const check = () => run({ type: "check" });
const guide = async (low, trend = 0) => {
  time += 1000;
  await storeGuide({ schemaVersion: 1, savedAt: time, priceGuideCreatedAt: iso(),
    products: [{ idProduct: 123, low, trend }] });
  return check();
};
assert.equal(await requestDesktopAlerts(api), false);
assert.equal((await guide(5)).history.length, 1);
assert.equal(sent.length, 0);
run = restart();
allowed = true;
await run({ type: "enable", value: await requestDesktopAlerts(api) });
await Promise.all([check(), check()]);
assert.equal(sent.length, 0);
await guide(0);
await guide(4);
assert.equal(sent.length, 0, "missing data cannot re-arm");
const stale = await guides.load();
stale.priceGuideCreatedAt = new Date(time - 86400000).toISOString();
stale.products[0].low = 6;
await storeGuide(stale);
await check();
await guide(5);
assert.equal(sent.length, 0);
await guide(5.01);
const second = await guide(5);
assert.equal(second.history.length, 2);
assert.equal(sent.length, 1);
assert.match(sent[0].message, /market signal only/);
clicked(sent[0].id);
assert.equal(opened, api.runtime.getURL("alerts.html#" + second.history[0].id));
await run({ type: "acknowledge", id: second.history[0].id });
run = restart();
assert.equal((await check()).history[0].acknowledged, true);
await guide(5, 4);
assert.equal(sent.length, 1, "a trend below the price raises nothing: the lowest offer was already below");
await run({ type: "mute", ruleId: "1", value: true });
await guide(6);
await guide(4);
await run({ type: "mute", ruleId: "1", value: false });
await check();
assert.equal(sent.length, 1, "no replay on unmute");
const seller = (price, extra = {}) => {
  time += 1000;
  data[OFFERS_KEY] = { test: { offers: [{ productId: "123", idArticle: "7", sellerName: "Seller",
    price, available: 2, foil: false, capturedAt: iso(), ...extra }] } };
  return check();
};
await seller(4, { available: 1 });
await seller(4, { foil: null });
assert.equal(sent.length, 1);
await seller(4);
assert.equal(sent.length, 2);
assert.match(sent[1].message, /verify stock/);
await seller(6, { available: 0 });
await seller(4);
assert.equal(sent.length, 2, "ineligible stock cannot re-arm");
await seller(6);
allowed = false;
const denied = await seller(4);
assert.equal(denied.history[0].kind, "offer");
assert.equal(denied.history.length, 4);
assert.equal(sent.length, 2);
allowed = true;
await seller(6);
fail = true;
await assert.rejects(seller(4), /quota/);
assert.equal(sent.length, 2);
fail = false;
await Promise.all([check(), check()]);
assert.equal(sent.length, 3, "failed persistence retries once");
rule.paused = true;
await guide(6);
await guide(4);
assert.equal(sent.length, 3);
data[ALERTS_KEY].schemaVersion = 2;
await assert.rejects(check(), /Unreadable/);
assert.equal(data[ALERTS_KEY].schemaVersion, 2);
// Editing a watch: the same observation is compared again with the new settings.
{
  const now = Date.parse("2026-12-24T12:00:00Z"), at = new Date(now - 1000).toISOString();
  const cache = { schemaVersion: 1, savedAt: now, priceGuideCreatedAt: at, products: [{ idProduct: 123, low: 4.5, trend: 0 }] };
  const watch = { ...rule, paused: false, targetCents: 500, filters: {}, createdAt: at, updatedAt: at };
  const empty = { schemaVersion: 1, enabled: false, muted: [], history: [], crossings: {} };
  const step = (state, entry) => updateAlerts(state, [entry], cache, {}, now);
  const below = state => Object.values(state.crossings).some(item => item.below);
  const hit = step(empty, watch);
  assert.deepEqual([hit.added.length, below(hit.next)], [1, true]);
  assert.equal(step(hit.next, watch).added.length, 0, "no repeat while nothing changed");
  assert.equal(step(hit.next, { ...watch, paused: false, updatedAt: new Date(now).toISOString() }).added.length, 0, "pause and resume is no edit");
  const lowered = step(hit.next, { ...watch, targetCents: 400 });
  assert.deepEqual([lowered.added.length, below(lowered.next)], [0, false], "a lower price ends the old hit");
  assert.equal(step(lowered.next, watch).added.length, 1, "a higher price finds the hit at once");
  assert.deepEqual(step(hit.next, { ...watch, finish: "foil" }).next.crossings, {}, "another version has no hit yet");
}
// The public day arrives about ten hours after Cardmarket made it (audit of 25 Dec 2026): a panel
// opened in the morning sees a day that is up to 34 hours old, and must still raise its alert.
{
  const made = Date.parse("2026-12-24T02:42:20+01:00"), at = new Date(made).toISOString();
  const watch = { ...rule, paused: false, targetCents: 500, filters: {}, createdAt: at, updatedAt: at };
  const empty = { schemaVersion: 1, enabled: false, muted: [], history: [], crossings: {} };
  const seenAt = (berlin, saved = berlin) => updateAlerts(empty, [watch],
    { schemaVersion: 1, savedAt: Date.parse(saved), priceGuideCreatedAt: at, products: [{ idProduct: 123, low: 4.5, trend: 9 }] }, {}, Date.parse(berlin));
  assert.equal(seenAt("2026-12-24T14:00:00+01:00").added.length, 1, "the afternoon of its day");
  assert.equal(seenAt("2026-12-25T09:00:00+01:00", "2026-12-24T14:00:00+01:00").added.length, 1, "the next morning, 30 hours old");
  assert.equal(seenAt("2026-12-25T12:30:00+01:00", "2026-12-24T14:00:00+01:00").added.length, 1, "until the next day can be there");
  assert.equal(seenAt("2026-12-25T15:00:00+01:00", "2026-12-24T14:00:00+01:00").added.length, 0, "an older day raises nothing");
  const offer = { test: { offers: [{ productId: "123", idArticle: "7", sellerName: "Seller", price: 4, available: 2, foil: false, capturedAt: at }] } };
  assert.equal(updateAlerts(empty, [watch], null, offer, made + 30 * 3600000).added.length, 0, "a seller's offer still counts for 24 hours only");
}
// A trend below "my price" while the lowest offer is far above (audit of 25 Dec 2026): nobody sells
// at the trend, and the Watchlist row says "above". One watch on one day raises one alert at most.
{
  const now = Date.parse("2026-12-24T12:00:00Z"), at = new Date(now - 1000).toISOString();
  const watch = { ...rule, paused: false, targetCents: 250, filters: {}, createdAt: at, updatedAt: at };
  const empty = { schemaVersion: 1, enabled: false, muted: [], history: [], crossings: {} };
  const seen = (low, trend) => updateAlerts(empty, [watch], { schemaVersion: 1, savedAt: now, priceGuideCreatedAt: at, products: [{ idProduct: 123, low, trend }] }, {}, now).added;
  assert.deepEqual(seen(9, 2), [], "lowest offer 9,00 €, trend 2,00 €");
  assert.deepEqual(seen(0, 2), [], "no offer at all");
  assert.deepEqual(seen(1, 2).map((item) => [item.metric, item.unitCents]), [["low", 100]], "both below: one alert, for the lowest offer");
  assert.deepEqual(seen(2, 9).map((item) => [item.metric, item.unitCents]), [["low", 200]]);
}
console.log("✓ watchlist alerts: crossings, restart, permission, acknowledgement, mute, offers and retry");
