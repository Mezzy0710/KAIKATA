// The cart page's script adds nothing to the page while there is no confirmed plan, and leaves again with the plan.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const manifest = JSON.parse(await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"));
const group = manifest.content_scripts.find((entry) => entry.js.includes("content-script.js"));

async function open(stored) {
  const created = [], observing = new Set(), changed = [], messages = [];
  const document = {
    documentElement: { lang: "en" }, body: {}, readyState: "complete",
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
    createElement: (tag) => { created.push(tag); return { style: {}, setAttribute() {}, append() {} }; }
  };
  const context = vm.createContext({
    URL, console, setTimeout, clearTimeout, document, location: { href: "https://www.cardmarket.com/en/Magic/ShoppingCart", reload() {} },
    MutationObserver: class { observe() { observing.add(this); } disconnect() { observing.delete(this); } },
    chrome: {
      storage: { local: { get: (_keys, done) => { setTimeout(() => done(stored), 0); }, set() {} }, onChanged: { addListener: (listener) => changed.push(listener) } },
      runtime: { onMessage: { addListener: (listener) => messages.push(listener) } }
    }
  });
  for (const file of group.js) vm.runInContext(await readFile(new URL(`../extension/${file}`, import.meta.url), "utf8"), context);
  await new Promise((resolve) => setTimeout(resolve, 5));
  return { created, observing, change: (value) => changed.forEach((listener) => listener({ cartforgeConfirmedPlanV3: value }, "local")), messages };
}

const plan = { optimizationSessionId: "s1", sellers: [{ sellerIndex: 0, sellerDisplayName: "Seller01", decision: "keep" }], rows: [] };
const empty = await open({});
assert.deepEqual(empty.created, [], "No logo, no box.");
assert.equal(empty.observing.size, 0, "And nothing watches the page.");
assert.equal(empty.messages.length, 1, "The side panel can still ask for the cart.");

empty.change({ newValue: { plan } });
assert.equal(empty.observing.size, 1, "A confirmed plan marks the open cart page.");
empty.change({});
assert.equal(empty.observing.size, 0, "A cleared plan takes its marks with it.");

const planned = await open({ cartforgeConfirmedPlanV3: { plan } });
assert.equal(planned.observing.size, 1);
assert.deepEqual(planned.created, [], "Marks go on seller blocks and rows only.");
console.log("The cart page shows only the marks of a confirmed plan: ok");
