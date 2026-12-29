// The public price files in the packaged extension: real IndexedDB, workers and alerts, invented files.
// node scripts/package-extension.mjs --no-zip && node scripts/price-history-e2e.cjs
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const ext = path.resolve(__dirname, "../dist/kaikata-extension");
(async () => {
  const { addDays, dayOf, publish, sha256 } = await import("../tests/helpers/price-files.mjs");
  const { compactPriceGuide } = await import("../src/price-guide-loader.mjs");
  const today = new Date().toISOString().slice(0, 10), before = (count) => addDays(today, -count);
  const lately = new Date(Date.now() - 60000).toISOString();
  const pricesOn = (day) => ({ 7: [day === today ? 150 : 200, 300, day === today ? 90 : 180, 0], 2400: [1000, 0, 900, 0] });
  const site = (last) => {
    const days = [];
    for (let day = before(100); day <= last; day = addDays(day, 1)) days.push(dayOf(day, pricesOn(day)));
    return publish(days, { createdAt: (day) => (day === today ? lately : `${day}T00:00:01+0000`) }).files;
  };
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true, deviceScaleFactor: 2,
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext, "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    context.setDefaultTimeout(8000);
    let files = site(before(1)), asked = [];
    await context.route(/^https?:/, (route) => {
      const file = route.request().url().split("https://raw.githubusercontent.com/Mezzy0710/kaikata-prices/main/")[1];
      if (file) asked.push(file);
      const body = files?.get(file);
      return body ? route.fulfill({ body, headers: { "access-control-allow-origin": "*" } }) : route.abort();
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const panel = await context.newPage(), errors = [];
    panel.on("pageerror", (error) => errors.push(error.message));
    await panel.setViewportSize({ width: 360, height: 900 });
    const open = async () => {
      await panel.goto(new URL("app/panel.html", worker.url()).href);
      await panel.waitForSelector("#panelHeader[aria-busy=false]");
    };
    const watchlist = () => panel.getByRole("button", { name: /^Watchlist/ }).click();
    const view = panel.locator("#panelWatchlist");
    const stored = (key) => panel.evaluate(async (name) => (await chrome.storage.local.get(name))[name], key);
    // Not waitForFunction with an async function: it takes the promise itself as "yes" and waits for nothing.
    const until = async (key, test) => {
      for (const end = Date.now() + 8000; Date.now() < end; await panel.waitForTimeout(25)) if (test(await stored(key))) return;
      assert.fail(`${key} was not stored as expected`);
    };
    const guide = () => panel.evaluate(async () => (await import("./src/guide-store.mjs")).createGuideStore({ storage: chrome.storage.local }).load());
    const months = () => panel.evaluate(async () => { const database = await (await import("./src/price-database.mjs")).openPriceDatabase(); return database.keys("m/"); });
    const history = () => panel.evaluate(async () => (await import("./src/price-history.mjs")).createPriceHistory({ storage: chrome.storage.local }).historyFor([7, 2400]));
    // The panel asks once an hour; the test does not wait for it.
    const anHourLater = () => panel.evaluate(async () => {
      const database = await (await import("./src/price-database.mjs")).openPriceDatabase(), [about] = await database.read(["about"]);
      await database.write([["about", { ...about, checkedAt: 0 }], ["m/2020-01/000000", new Uint8Array(1)]]); // and a month nobody can see any more
    });
    await open();
    // As an older KAIKATA left it: the guide in chrome.storage.local.
    const createdAt = `${before(3)}T02:42:01+0100`;
    await panel.evaluate((values) => chrome.storage.local.set(values), {
      kaikataPriceGuideV1: compactPriceGuide({
        savedAt: Date.now() - 3 * 86400000, priceGuide: { createdAt, priceGuides: [{ idProduct: 7, low: 5, trend: 6 }] },
        productList: { createdAt, products: [{ idProduct: 7, name: "Fixture Cavern", idExpansion: 10, idMetacard: 500 }] }
      }),
      kaikataWatchlistV1: { schemaVersion: 1, entries: [{ id: "demo", cardName: "Fixture Cavern", printing: { productId: "7" }, finish: "nonfoil", quantity: 1,
        targetCents: 100, targetBasis: "unit", filters: {}, createdAt: lately, updatedAt: lately, paused: false }] }
    });
    await open();
    await panel.waitForTimeout(300);
    assert.deepEqual(asked, [], "Home alone loads nothing the first time");

    await watchlist();
    await view.getByText(/^From \d/).waitFor({ state: "attached" });
    assert.equal(asked[0], "index.json");
    await view.getByText("€1.80").first().waitFor({ state: "attached" });
    let data = await history();
    assert.deepEqual([data.days.at(-1), data.cards[7].normal.trend.at(-1), data.cards[7].foil.trend.at(-1), data.cards[7].foil.low.at(-1), data.cards[2400].normal.low[5]], [before(1), 2, 3, null, 9]);
    assert.equal((await guide()).names[500], "Fixture Cavern");
    assert.equal(await stored("kaikataPriceGuideV1"), undefined, "moved to IndexedDB");
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    if (process.env.E2E_SHOT) await panel.screenshot({ path: path.join(process.env.E2E_SHOT, "price-history.png") });
    console.log("✓ First load: history in IndexedDB, newest day in the stored guide");

    files = null; asked = [];
    await anHourLater();
    await open();
    assert.doesNotMatch(await panel.locator("#panelHome").innerText(), /could not/);
    await watchlist();
    await view.getByText("Today’s prices could not be loaded").waitFor();
    assert.deepEqual(asked, ["index.json"]);
    assert.equal((await history()).days.at(-1), before(1));
    assert.ok((await months()).includes("m/2020-01/000000"), "nothing new: nothing deleted");
    console.log("✓ Offline: only the Watchlist says so, the saved history stays");

    files = site(today); asked = [];
    // Card 500 fell today; the file with the sudden moves says so.
    const jumps = Buffer.from(JSON.stringify({ version: 1, lastDay: today, since: before(60), rulesSince: before(30),
      jumps: [{ card: 500, day: today, from: before(4), up: false, moved: 3, versions: 4, reasons: [{ kind: "banned", format: "modern", day: before(2) }] }] }));
    files.set("jumps.json", jumps);
    files.set("index.json", Buffer.from(JSON.stringify({ ...JSON.parse(files.get("index.json")), jumps: { file: "jumps.json", bytes: jumps.length, sha256: sha256(jumps) } })));
    await view.locator(".x-need").getByRole("button", { name: "Try again" }).click();
    await view.getByText(/^From \d/).waitFor({ state: "attached" });
    assert.equal(asked[0], "index.json");
    assert.deepEqual(asked.filter((file) => file.startsWith("months/")).concat(asked.slice(-2)), [`days/${today}.bin.gz`, "jumps.json"], "one day later: only what is new");
    await until("kaikataWatchAlertsV1", (value) => value?.history.length === 1);
    assert.equal((await guide()).priceGuideCreatedAt, lately);
    assert.ok(!(await months()).includes("m/2020-01/000000"), "the old month went with the new day");
    asked = [];
    await open();
    await watchlist();
    await panel.waitForTimeout(300);
    assert.deepEqual(asked, [], "today's prices are there: no question");
    assert.equal((await stored("kaikataWatchAlertsV1")).history.length, 1);
    // The switch is in the Price Guide.
    await panel.locator("#panelGoHome").click();
    const tile = panel.getByRole("button", { name: /^Price Guide/ });
    await tile.getByText("1 card moved suddenly").waitFor();
    if (process.env.E2E_SHOT) await panel.screenshot({ path: path.join(process.env.E2E_SHOT, "price-jump-home.png") });
    await tile.click();
    const guideView = panel.locator("#panelGuide");
    await guideView.getByRole("button", { name: /Fixture Cavern Fell suddenly by €0[.]50/ }).press("Enter");
    await guideView.locator(".pg-jump").getByText(/^Fell suddenly by €0[.]50 around/).waitFor();
    await guideView.getByText("Scryfall did not answer (Failed to fetch).").waitFor();
    assert.equal(await guideView.locator(".chart .jp").count(), 1);
    await guideView.getByText(/^Likely reason: it was banned in Modern on .* no proof[.]$/).waitFor();
    await guideView.getByRole("button", { name: "What is known about this sudden move" }).press("Enter");
    await guideView.getByText(/^From €2[.]00 to €1[.]50/).waitFor();
    assert.equal(await panel.evaluate(() => document.activeElement.getAttribute("aria-expanded")), "true", "the focus stays on the button");
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    const link = await guideView.locator(".pg-jump").getByRole("link", { name: /^Search for a reason/ }).getAttribute("href");
    if (!link.startsWith("https://claude.ai/new?q=") || !decodeURIComponent(link).includes("fall suddenly")) throw new Error(`Search link: ${link}`);
    console.log(link);
    if (process.env.E2E_SHOT) await panel.screenshot({ path: path.join(process.env.E2E_SHOT, "price-jump.png") });
    await guideView.getByRole("button", { name: "Back" }).click();
    console.log("✓ Sudden move: Home, Price Guide and the price view with its likely reason");
    // My wants list: read from Cardmarket earlier, ranked by the change in 30 days. Sections stay closed after a restart.
    await guideView.getByText("Open one of your wants lists on Cardmarket").waitFor();
    await panel.evaluate((capturedAt) => {
      const want = (idProduct, cardName, row) => ({ row, idProduct, cardName, productPath: "any", foil: "no", warnings: [] });
      return chrome.storage.local.set({ kaikataPageCapturesV1: { schemaVersion: 1, selectedListId: "11", wizard: null, wizards: [], lists: {
        11: { id: "11", name: "Fixture deck", capture: { schemaVersion: 1, kind: "wants-list", capturedAt, sourceUrl: "https://www.cardmarket.com/en/Magic/Wants/11",
          data: { id: "11", name: "Fixture deck", wantCount: 2, lists: [], warnings: [], wants: [want(7, "Fixture Cavern", 1), want(99, "Unknown Fixture", 2)] } } },
        12: { id: "12", name: "Other deck", capture: null } } } });
    }, lately);
    await open();
    await tile.click();
    const mine = guideView.locator("[data-section=wants]");
    await mine.getByRole("button", { name: /Fixture Cavern .* down €0[.]50, 25%/ }).waitFor();
    await mine.getByRole("button", { name: "Show 1 card without a comparison" }).press("Enter");
    await mine.getByText("Not in the price guide").waitFor();
    if (process.env.E2E_SHOT) await panel.screenshot({ path: path.join(process.env.E2E_SHOT, "price-wants.png"), fullPage: true });
    await mine.getByLabel("Wants list").selectOption("12");
    await mine.getByText("KAIKATA has not read this list yet").waitFor();
    await mine.locator("summary").press("Enter");
    await mine.getByText("KAIKATA has not read this list yet").waitFor({ state: "hidden" });
    await until("kaikataGuideViewV1", (value) => value?.closed.includes("wants"));
    await open();
    await tile.click();
    assert.equal(await mine.evaluate((node) => node.open), false, "closed stays closed");
    await mine.locator("summary").click();
    await mine.getByText("KAIKATA has not read this list yet").waitFor();
    assert.equal(await mine.getByLabel("Wants list").inputValue(), "12", "the choice is kept");
    assert.equal((await stored("kaikataPageCapturesV1")).selectedListId, "11", "the plan's list is another choice");
    // At a card: closed on its head, opened again by its tile.
    await guideView.getByLabel("Search any card").fill("Fixture");
    await guideView.getByRole("button", { name: /^Fixture Cavern/ }).press("Enter");
    const why = guideView.locator("[data-section=why]");
    await why.locator("summary").click();
    assert.equal(await why.evaluate((node) => node.open), false);
    await guideView.locator("[data-key=tile-why]").click();
    assert.deepEqual(await why.evaluate((node) => [node.open, document.activeElement === node.querySelector("summary")]), [true, true]);
    await guideView.getByRole("button", { name: "Back" }).click();
    await guideView.getByLabel("Search any card").fill("");
    console.log("✓ My wants list ranked, sections closed and opened, both choices kept");
    await panel.locator("#panelGuide").getByText("Pictures and daily prices").click();
    await panel.locator("#panelGuide").getByLabel("Update prices once a day").uncheck();
    await until("kaikataPriceFilesV1", (value) => value?.daily === false);
    assert.deepEqual(errors, []);
    console.log("✓ Next day: one small file, one price alert, switch saved");
  } finally { await context.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
