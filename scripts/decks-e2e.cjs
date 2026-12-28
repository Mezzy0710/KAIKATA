// "My decks" in the packaged extension: paste, tick, try a cheaper card, copy, test, restart. Invented prices, no network.
// node scripts/package-extension.mjs --no-zip && node scripts/decks-e2e.cjs
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createShots, routePictures, checkCameras } = require("./panel-e2e-tools.cjs");
let failed = 0;
const shots = createShots((name, ok, detail) => { if (!ok) { failed += 1; console.error("✗", name, detail); } else console.log("✓", name); });
const ext = path.resolve(__dirname, "../dist/kaikata-extension");
const LIST = `Commander
1x Krenko, Mob Boss (dd2) 9 [Commander{top}]

Payoffs
1x Purphoros, God of the Forge (ths) 135 [Payoffs]
1x The One Ring (ltr) 246 [Draw]
1x Damnation [Removal]

Ramp
1x Sol Ring (c21) 263 [Ramp] ^Have,#37d67a^
1x Arcane Signet (cmm) 933 [Ramp]
25x Mountain (neo) 299 [Land]
1x Goblin Chieftan (m12) 138 [Creature]

Maybeboard
1x Lightning Bolt (clu) 141 [Maybeboard{noDeck}{noPrice},Removal]`;
(async () => {
  const { compactPriceGuide } = await import("../src/price-guide-loader.mjs");
  const { replacementsOf } = await import("../src/cheaper-cards.mjs");
  const instead = replacementsOf("Purphoros, God of the Forge")[0][0];
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true, deviceScaleFactor: 2,
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext, "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    context.setDefaultTimeout(8000);
    const asked = [];
    await context.route(/^https?:/, (route) => { asked.push(route.request().url()); return route.abort(); });
    const pictures = await routePictures(context);
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const panel = await context.newPage(), errors = [];
    panel.on("pageerror", (error) => errors.push(error.message));
    await panel.setViewportSize({ width: 360, height: 800 });
    const open = async () => {
      await panel.goto(new URL("app/panel.html", worker.url()).href);
      await panel.waitForSelector("#panelHeader[aria-busy=false]");
    };
    await open();
    const today = new Date(Date.now() - 60000).toISOString();
    const prices = { "Krenko, Mob Boss": 6, "Purphoros, God of the Forge": 24, [instead]: 2.4, "The One Ring": 60, "Damnation": 15, "Sol Ring": 1.5, "Arcane Signet": 0.6, "Mountain": 0.02, "Goblin Chieftain": 2, "Lightning Bolt": 1 };
    const products = Object.keys(prices).map((name, index) => ({ idProduct: index + 1, name, idExpansion: 10 + index, idMetacard: 501 + index }));
    const guide = compactPriceGuide({ savedAt: Date.now(), priceGuide: { createdAt: today, priceGuides: products.map((one) => ({ idProduct: one.idProduct, low: prices[one.name], trend: prices[one.name] })) }, productList: { createdAt: today, products } });
    await panel.evaluate((value) => chrome.storage.local.set({ kaikataPriceGuideV1: value }), guide); // moved to IndexedDB when the panel starts
    await open();
    await shots(panel, "decks-home");
    const view = panel.locator("#panelDecks"), button = (name) => view.getByRole("button", { name });
    await panel.getByRole("button", { name: /^My decks Paste a deck/ }).click();
    await view.getByLabel("Deck list").fill(LIST);
    await view.getByText("31 cards understood").waitFor();
    await view.getByText("1 card from the maybeboard").waitFor();
    await shots(panel, "decks-paste");
    await button("Show my deck").click();
    await view.getByRole("heading", { name: "Krenko, Mob Boss" }).waitFor();
    await view.getByText("€107.10").waitFor();
    await view.getByLabel("Card name for “Goblin Chieftan”").fill("Goblin Chieftain");
    await button("Fix").click();
    await view.getByText("€109.10").waitFor();
    // The camera at a recommended card asks for its picture and opens nothing else.
    const camera = button(`Show picture of ${instead}`);
    assert.deepEqual(pictures, [], "no picture is loaded ahead");
    await camera.click();
    await panel.locator(".pic").waitFor();
    assert.deepEqual(pictures, ["https://api.scryfall.com/cards/cardmarket/3?format=image&version=normal"]);
    assert.equal(await view.isVisible(), true, "the row did not open");
    await panel.keyboard.press("Escape");
    assert.equal(await checkCameras(panel, "#panelDecks"), 7, "the six cards shown and the cheaper one");
    await shots(panel, "decks-deck");
    await view.getByLabel("I own The One Ring").check();
    await view.getByText("€49.10").waitFor();
    // The card: the question on top, a cheaper card first, the next card in the footer, Back to the row.
    await button(/^Purphoros, God of the Forge/).click();
    const card = panel.locator("#panelGuide");
    await card.getByRole("heading", { name: "What do you want to do?" }).waitFor();
    assert.equal(await card.getByText("Is there a cheaper card like it?").count(), 0, "said once");
    await card.getByRole("radio", { name: new RegExp(`^Try ${instead} first`) }).check();
    await card.getByText("You spend €21.60 less for now.").waitFor();
    assert.equal(await card.getByRole("button", { name: `Show picture of ${instead}` }).count(), 1);
    await checkCameras(panel, "#panelGuide .d-options");
    await shots(panel, "decks-card");
    await card.getByRole("button", { name: "Next: Damnation" }).click();
    await card.getByRole("heading", { name: "Damnation" }).waitFor();
    // What is typed survives a redraw of the prices.
    await card.getByRole("button", { name: "Try another card you know" }).click();
    await card.getByLabel("Which card do you want to try?").pressSequentially("Lightning B");
    await panel.evaluate(() => chrome.storage.local.set({ kaikataWatchlistV1: { schemaVersion: 1, entries: [] } }));
    await panel.waitForTimeout(300);
    await card.getByLabel("Which card do you want to try?").pressSequentially("olt");
    assert.equal(await card.getByLabel("Which card do you want to try?").inputValue(), "Lightning Bolt");
    await card.getByRole("button", { name: "Use it" }).click();
    await card.getByRole("radio", { name: /^Try Lightning Bolt first/ }).waitFor();
    await card.getByRole("button", { name: "Back" }).click();
    assert.equal(await panel.evaluate(() => document.activeElement.dataset.key), "card-505", "the focus is on the row of that card");
    await view.getByText("€13.50").waitFor();
    // The shopping list as Cardmarket takes it. Chromium lets the test write the clipboard, not read it.
    await button(/^Shopping list for 6 cards/).click();
    await button("Copy 6 cards").click();
    await panel.getByText("Copied. Now paste it").waitFor();
    assert.equal(await view.getByLabel("Your shopping list").inputValue(), `1 ${instead}\n1 Lightning Bolt\n1 Krenko, Mob Boss\n1 Goblin Chieftain\n1 Sol Ring\n1 Arcane Signet`);
    assert.equal(await checkCameras(panel, "#panelDecks"), 2);
    await shots(panel, "decks-shopping");
    await button("I’ve bought them").click();
    await view.getByText("How did it play?").first().waitFor();
    assert.equal(await checkCameras(panel, "#panelDecks"), 4);
    await shots(panel, "decks-test");
    await open();
    await panel.getByRole("button", { name: /^My decks 1 deck/ }).click();
    await button(/^Krenko, Mob Boss Nothing left to buy, 2 to test/).click();
    await button(/^To test/).click();
    await button("Buy the original").first().click();
    await view.getByText("€24.00").first().waitFor();
    // Pasted again, the choice stays. The other views close this one.
    await button("Changed the deck? Paste it again").click();
    await view.getByLabel("Deck list").fill("1 Purphoros, God of the Forge\n1 Damnation");
    await button("Update the deck").click();
    await view.getByText("Testing Lightning Bolt").waitFor();
    await panel.locator("#panelGoHome").click();
    assert.equal(await view.isVisible(), false);
    await panel.getByRole("button", { name: /^My decks 1 deck with cards to buy/ }).waitFor();
    await panel.getByRole("button", { name: /^Price Guide/ }).click();
    assert.equal(await view.isVisible(), false);
    assert.deepEqual(errors, []);
    assert.deepEqual([...new Set(asked.map((url) => new URL(url).hostname))].filter((host) => !["api.scryfall.com", "raw.githubusercontent.com"].includes(host)), [], "only the known requests");
    assert.equal(failed, 0, "every screen is readable");
    console.log("✓ My decks: paste, fix, cameras, try first, own pick, shopping list, tests, restart");
  } finally { await context.close(); }
})().catch((error) => { console.error(error); process.exit(1); });
