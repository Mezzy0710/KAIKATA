import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const chromeCandidates = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium", "/usr/bin/google-chrome"].filter(Boolean);
const chrome = chromeCandidates.find(existsSync);
if (!chrome) throw new Error("Chromium is required for tests/watchlist-browser.mjs; set CHROME_BIN to a Chromium executable.");
const profile = await mkdtemp(path.join(os.tmpdir(), "kaikata-watch-browser-"));
const server = createServer(async (req, res) => {
  try {
    const requested = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "") || "index.html";
    const file = path.resolve(root, requested);
    if (!file.startsWith(`${root}${path.sep}`)) throw new Error("invalid path");
    const data = await readFile(file);
    const ext = path.extname(file);
    res.writeHead(200, { "content-type": ({ ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" })[ext] || "application/octet-stream" });
    res.end(data);
  } catch { res.writeHead(404); res.end("not found"); }
});
try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
} catch (error) {
  await rm(profile, { recursive: true, force: true });
  throw new Error(`Chromium browser test needs a local HTTP server; this environment rejected it (${error.code || error.message}).`);
}
const address = server.address();
const browser = spawn(chrome, [
  "--headless=new",
  "--disable-gpu",
  ...(process.platform === "linux" ? ["--no-sandbox"] : []),
  "--no-first-run",
  "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
  "--no-default-browser-check",
  "--remote-debugging-port=0",
  `--user-data-dir=${profile}`,
  "about:blank"
], { stdio: "ignore" });
let socket;
try {
  const activePortFile = path.join(profile, "DevToolsActivePort");
  let endpoint;
  for (let attempt = 0; attempt < 300; attempt += 1) {
    try { endpoint = (await readFile(activePortFile, "utf8")).trim().split("\n")[0]; break; } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  assert.ok(endpoint, "Chromium DevTools endpoint started");
  const targets = await (await fetch(`http://127.0.0.1:${endpoint}/json/list`)).json();
  const pageTarget = targets.find((target) => target.type === "page");
  assert.ok(pageTarget, "Chromium opened a page target");
  socket = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  let commandId = 0; const pending = new Map();
  socket.addEventListener("message", (event) => {
    const result = JSON.parse(event.data);
    const waiting = pending.get(result.id);
    if (waiting) { pending.delete(result.id); result.error ? waiting.reject(new Error(result.error.message)) : waiting.resolve(result.result); }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++commandId; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;
  await send("Page.enable"); await send("Runtime.enable");
  await send("Page.navigate", { url: `http://127.0.0.1:${address.port}/tests/fixtures/pages-2026-12/wants-list.html` });
  await new Promise((resolve) => setTimeout(resolve, 300));
  const wantsAction = await evaluate(`(async () => {
    history.replaceState(null, '', '/en/Magic/Wants/90000001');
    window.__watchStored = null;
    window.chrome = { storage: { local: { set: async (value) => { window.__watchStored = value; } } }, runtime: { sendMessage: async () => ({ ok: true }) } };
    for (const file of ['cartforge-language.js', 'cartforge-wants-parser.js', 'watchlist-content.js']) (0, eval)(await (await fetch('/extension/' + file)).text());
    const button = [...document.querySelectorAll('.kaikata-watch-button')].find(node => node.getAttribute('aria-label').includes('Hardened Scales'));
    if (!button) return 'button-missing';
    button.click(); await new Promise(r => setTimeout(r, 30));
    return window.__watchStored?.kaikataWatchIntentV1?.printing?.productId === '877388'
      && window.__watchStored?.kaikataWatchIntentV1?.source === 'wants' ? 'ok' : JSON.stringify(window.__watchStored);
  })()`);
  assert.equal(wantsAction, "ok", `Wants fixture action failed: ${wantsAction}`);
  console.log("✓ Chromium Wants fixture: printing-aware Watch with KAIKATA action stores the card for the side panel");
  const product = await evaluate(`(async () => {
    history.replaceState(null, '', '/en/Magic/Products/Singles/Test/Card');
    window.__watchStored = null;
    document.body.innerHTML = '<main><h1>Fixture Phoenix<span class="h4"> Invented Set - Singles</span></h1><form><input type="hidden" name="idProduct" value="445566"></form></main>';
    for (let i = 0; i < 50 && !document.querySelector('.kaikata-watch-button'); i++) await new Promise(r => setTimeout(r, 30));
    document.querySelector('.kaikata-watch-button')?.click();
    await new Promise(r => setTimeout(r, 30));
    return window.__watchStored?.kaikataWatchIntentV1;
  })()`);
  assert.equal(product?.source, "product");
  assert.equal(product.printing.productId, "445566");
  assert.equal(product.cardName, "Fixture Phoenix");
  console.log("✓ Synthetic product page forwards its exact printing");
} finally {
  socket?.close(); browser.kill("SIGTERM"); server.close(); await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
