import assert from "node:assert/strict";
import { createAlertService, updateAlerts, alertText, ALERTS_KEY, OFFERS_KEY } from "../src/watchlist-alerts.mjs";
import { priceHit } from "../src/price-hit.mjs";
import { loadHomeData } from "../src/panel-home.mjs?v=20261228a1";
import { watchlistModel } from "../src/panel-watchlist.mjs?v=20261228a1";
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
assert.equal(sent[0].message, "Price hit: lowest offer €5.00, your price €5.00. Any country, condition or language.");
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
assert.equal(sent.length, 2, "the price fell while the watch was muted: unmuting tells it");
await run({ type: "mute", ruleId: "1", value: false });
await check();
assert.equal(sent.length, 2, "once");
sent.pop();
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
assert.equal(sent[1].message, "Price hit: Seller offers it for €4.00, your price €5.00. Check the stock before you buy.");
await seller(6, { available: 0 });
await seller(4);
assert.equal(sent.length, 2, "ineligible stock cannot re-arm");
await seller(6);
allowed = false;
const denied = await seller(4);
assert.equal(denied.history[0].kind, "offer");
assert.equal(denied.history.length, 5);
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
// Only a changed price or condition may alert a second time on one day (audit of 25 Dec 2026).
{
  const T = Date.parse("2026-12-24T12:00:00Z"), MIN = 60000, at = time => new Date(time).toISOString();
  const cache = (made, low, extra = {}) => ({ schemaVersion: 1, savedAt: made, priceGuideCreatedAt: at(made), products: [{ idProduct: 123, low, trend: 9, ...extra }, { idProduct: 124, low: 4 , trend: 9 }] });
  const offers = (time, ...rows) => ({ test: { offers: rows.map(([idArticle, price, language, available = 1]) => ({ productId: "123", idArticle, sellerName: "Seller", price, available, foil: false, conditionCode: "NM", language, capturedAt: at(time) })) } });
  const watch = { ...rule, paused: false, quantity: 1, targetCents: 500, filters: { condition: "EX", language: "English" }, createdAt: at(T - 86400000), updatedAt: at(T - 86400000) };
  const empty = { schemaVersion: 1, enabled: false, muted: [], history: [], crossings: {} };
  const edited = (change, time) => ({ ...watch, ...change, updatedAt: at(time) });
  const guide = cache(T - 3600000, 4.5), stock = offers(T - MIN, ["7", 4, "English", 9], ["8", 3, "German", 9]);
  const first = updateAlerts(empty, [watch], guide, stock, T);
  assert.deepEqual(first.added.map(item => [item.kind, item.unitCents]), [["guide", 450], ["offer", 400]]);
  const after = change => updateAlerts(first.next, [edited(change, T + MIN)], guide, stock, T + MIN + 500).added.length;
  assert.equal(after({ quantity: 2 }), 0, "copies");
  assert.equal(after({ filters: { condition: "EX", language: "German" } }), 0, "language, although a German offer fits now");
  assert.equal(after({ filters: { condition: "EX" } }), 0, "any language");
  assert.equal(after({ finish: "foil" }), 0, "no foil price");
  assert.equal(after({ printing: { productId: "124" } }), 0, "another printing the same day");
  assert.equal(after({ targetCents: 480 }), 2, "your price");
  assert.equal(after({ filters: { condition: "NM", language: "English" } }), 2, "the condition");
  assert.equal(after({ targetCents: 480, quantity: 2 }), 2, "your price together with something else");
  // There and back again: foil has no price, so nothing was compared in between.
  const foil = updateAlerts(first.next, [edited({ finish: "foil" }, T + MIN)], guide, stock, T + MIN + 500).next;
  assert.deepEqual(foil.crossings, {});
  assert.equal(updateAlerts(foil, [edited({}, T + 2 * MIN)], guide, stock, T + 2 * MIN + 500).added.length, 0, "back to regular");
  // The edit does not end the hit, and it silences nothing that is new.
  const german = edited({ filters: { condition: "EX", language: "German" } }, T + MIN);
  const calm = updateAlerts(first.next, [german], guide, stock, T + MIN + 500).next;
  assert.ok(priceHit(german, { guide, alerts: calm, now: T + 2 * MIN }).seen, "the German offer is the hit now");
  assert.equal(updateAlerts(calm, [german], cache(T + 13 * 3600000, 4.4), {}, T + 14 * 3600000).added.length, 0, "still low the next day: no alert, as without an edit");
  const late = T + 3 * MIN;
  assert.equal(updateAlerts(calm, [german], guide, offers(late, ["9", 2, "German"]), late + 500).added.length, 1, "an offer read after the edit");
  const higher = updateAlerts(calm, [german], cache(late, 6), {}, late + 500).next;
  assert.equal(updateAlerts(higher, [german], cache(late + MIN, 4), {}, late + 2 * MIN).added.length, 1, "up and down again");
  // A watch that has not alerted yet does so after any edit that makes it a hit.
  const none = updateAlerts(empty, [{ ...watch, printing: { productId: "999" } }], guide, {}, T).next;
  assert.equal(updateAlerts(none, [edited({ printing: { productId: "124" } }, T + MIN)], guide, {}, T + MIN + 500).added.length, 1);

  // Muted while the price fell, then unmuted: one alert if it is still a hit, whatever was read meanwhile.
  const muted = { ...empty, muted: [watch.id] };
  const quiet = updateAlerts(muted, [watch], guide, stock, T);
  assert.equal(quiet.added.length, 0);
  const unmute = (state, prices, captures, now = T + MIN) => updateAlerts({ ...state, muted: [] }, [watch], prices, captures, now, { unmuted: watch.id });
  const told = unmute(quiet.next, guide, stock);
  assert.deepEqual(told.added.map(item => [item.kind, item.unitCents]), [["offer", 400]], "one alert, for the offer that was read");
  assert.equal(updateAlerts(told.next, [watch], guide, stock, T + 2 * MIN).added.length, 0);
  assert.equal(unmute({ ...first.next, muted: [watch.id] }, guide, {}).added.length, 1, "also when it alerted before it was muted");
  assert.equal(unmute(quiet.next, cache(T, 6), {}).added.length, 0, "no hit any more");
  assert.equal(unmute(quiet.next, guide, {}, T + 40 * 3600000).added.length, 0, "nothing current to say");
}
// "Price hit" is one thing: the alert, the number on Home and the row agree on every watch.
{
  const NOW = Date.parse("2026-12-24T12:00:00Z"), at = time => new Date(time).toISOString(), H = 3600000;
  let seed = 7;
  const random = n => (seed = (seed * 48271) % 2147483647) % n, pick = list => list[random(list.length)];
  // Card 5: printings 10 and 11, and a collector edition (12, expansion 61) that is always the cheapest.
  const products = () => [[10, 1], [11, 2], [12, 61]].map(([idProduct, idExpansion]) => ({ idProduct, idExpansion, idMetacard: 5, low: idProduct === 12 ? 1 : pick([0, 2, 4, 5, 6, 30]), trend: pick([0, 3, 5]), "low-foil": pick([0, 5, 8]), "trend-foil": 5 }));
  let hits = 0;
  for (let run = 0; run < 3000; run += 1) {
    const guide = { schemaVersion: 1, savedAt: NOW, priceGuideCreatedAt: at(NOW - pick([1, 30, 35, 36, 50]) * H), products: products() };
    const entry = { ...rule, id: "w", printing: pick([{ productId: "10" }, { productId: "12" }, { metacardId: "5" }]), finish: pick(["nonfoil", "foil"]), quantity: 1, filters: { condition: "EX" },
      targetCents: pick([150, 400, 500]), targetBasis: pick(["unit", "unit", "unit", "delivered"]), paused: random(6) === 0, createdAt: at(NOW - 99 * H), updatedAt: at(NOW - 99 * H) };
    const captures = random(2) ? { s: { offers: [{ productId: "10", idArticle: "7", sellerName: "S", price: pick([1, 4, 5, 6]), available: 1, foil: false, conditionCode: pick(["NM", "GD"]), capturedAt: at(NOW - pick([1, 30]) * H) }] } } : {};
    const { added, next } = updateAlerts({ schemaVersion: 1, enabled: true, muted: [], history: [], crossings: {} }, [entry], guide, captures, NOW);
    const home = { [WATCHLIST_KEY]: { schemaVersion: 1, entries: [entry] }, [ALERTS_KEY]: next };
    const storage = { get: async keys => Object.fromEntries([keys].flat().map(key => [key, home[key]])), set: async () => {} };
    const counted = (await loadHomeData(storage, guide, NOW)).watchSummary.hits;
    const row = watchlistModel({ guide, entries: [entry], alerts: next, now: NOW }).watches[0];
    assert.deepEqual([counted, row.state === "hit"], [added.length ? 1 : 0, added.length > 0], JSON.stringify({ entry, guide, captures }));
    if (row.state === "hit") { hits += 1; assert.ok(added.some(item => `€${(item.unitCents / 100).toFixed(2)}` === row.shown)); }
  }
  assert.ok(hits > 300 && hits < 2700, `${hits} hits`);
  assert.equal(alertText({ kind: "guide", metric: "low", unitCents: 400, targetCents: 500, anyPrinting: true }), "Price hit: lowest offer €4.00, your price €5.00. Cheapest printing, any country, condition or language.");
}
console.log("✓ watchlist alerts: crossings, restart, permission, acknowledgement, mute, offers and retry");
