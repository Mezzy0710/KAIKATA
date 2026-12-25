// Shared by the two side-panel browser scripts (CI only): edits of the cart fixture, and the
// screenshot + layout check that runs on every screen at 360 and 420 px, light and dark.
const path = require('node:path');

// What a person would do to the cart on Cardmarket, applied to the fixture's HTML.
//   remove  article ids that leave the cart (an empty seller block goes with its last article)
//   amount  { articleId: copies }
//   add     [{ seller, from, id, name, price, amount }]: a copy of the row `from` in that seller's block
function editCart(page, html, { remove = [], amount = {}, add = [] }) {
  return page.evaluate(({ html, remove, amount, add }) => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const rowsOf = id => [...doc.querySelectorAll(`[data-article-id="${id}"]`)];
    const setAmount = (row, copies) => {
      const cell = row.querySelector('.amount');
      row.dataset.amount = cell.dataset.amount = String(copies);
      cell.firstChild.textContent = String(copies);
    };
    const money = value => `${Number(value).toFixed(2).replace('.', ',')} €`;
    for (const item of add) {
      const section = [...doc.querySelectorAll('section[id^="seller"]')].find(node => node.querySelector(`a[href*="/Users/${item.seller}"]`));
      const bodies = [...section.querySelectorAll('.article-table tbody')];
      rowsOf(item.from).forEach((source, index) => {
        const row = source.cloneNode(true), name = source.dataset.name, price = money(source.dataset.price);
        row.dataset.articleId = item.id; row.dataset.price = String(item.price); row.dataset.name = item.name || name;
        const walker = doc.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (item.name) node.data = node.data.replace(name, item.name);
          node.data = node.data.replace(price, money(item.price));
        }
        setAmount(row, item.amount || 1);
        (bodies[index] || bodies[0]).append(row);
      });
    }
    for (const id of remove) rowsOf(id).forEach(row => row.remove());
    for (const [id, copies] of Object.entries(amount)) rowsOf(id).forEach(row => setAmount(row, copies));
    for (const section of doc.querySelectorAll('section[id^="seller"]')) if (!section.querySelector('[data-article-id]')) section.remove();
    return `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
  }, { html, remove, amount, add });
}

// The summary of every seller as the plan counted it; more: seller name → euros of shipping on top.
function pricedCart(page, html, plan, more = {}) {
  const costs = plan.sellers.map(({ sellerIndex, sellerDisplayName: name, shippingAssumption, trusteeAssumption }) => ({
    name, shipping: shippingAssumption?.value + (more[name] || 0), fee: trusteeAssumption?.value || 0,
    value: plan.rows.filter(row => row.sellerIndex === sellerIndex).reduce((sum, row) => sum + (row.selectedQuantity || 0) * (row.currentUnitPrice ?? row.unitPrice), 0)
  }));
  return page.evaluate(({ html, costs }) => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    for (const section of doc.querySelectorAll('section[id^="seller"]')) {
      const cost = costs.find(({ name }) => section.querySelector(`a[href*="/Users/${name}"]`));
      if (!cost) continue;
      const write = (selector, amount) => section.querySelectorAll(selector).forEach(node => { node.textContent = `${amount.toFixed(2).replace('.', ',')} €`; });
      // A summary without a fee has no line for it: then it goes into the shipping, the sum is what counts.
      const fee = section.querySelector('.summary .service-cost') ? cost.fee : 0;
      write('.summary .item-value', cost.value); write('.summary .shipping-price', cost.shipping + cost.fee - fee);
      write('.summary .service-cost', fee); write('.summary span.strong.total', cost.value + cost.shipping + cost.fee);
    }
    return `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
  }, { html, costs });
}

// Exactly what a confirmed plan asks for on the cart page.
function plannedCuts(plan) {
  const rows = plan.rows.filter(row => row.decision !== 'add');
  return {
    remove: rows.filter(row => row.decision === 'rejected').map(row => row.articleId),
    amount: Object.fromEntries(rows.filter(row => row.decision === 'selected' && row.selectedQuantity < row.quantity).map(row => [row.articleId, row.selectedQuantity]))
  };
}

// Runs in the page: sideways scrolling, text under 12 px, contrast under 4.5:1, overlapping text,
// and words the panel no longer uses.
function auditPage() {
  const problems = [], canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  const rgba = color => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const over = (top, base) => top.slice(0, 3).map((value, index) => value * top[3] + base[index] * (1 - top[3]));
  const light = rgb => rgb.map(value => value / 255).map(value => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const behind = node => {
    const layers = [];
    for (let at = node; at; at = at.parentElement) { const color = rgba(getComputedStyle(at).backgroundColor); if (color[3] > 0) layers.push(color); if (color[3] === 1) break; }
    return layers.reverse().reduce((base, layer) => over(layer, base), [255, 255, 255]);
  };
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth) problems.push(`scrolls sideways: ${root.scrollWidth} > ${root.clientWidth}`);
  const texts = [], walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, parent = node.parentElement, text = node.data.trim();
    if (!text || !parent || parent.closest('script,style,option,svg,.sr-only,:disabled,[aria-disabled="true"],[aria-hidden="true"]') || !parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const boxes = [...range.getClientRects()].filter(box => box.width > 1 && box.height > 1);
    if (!boxes.length) continue;
    const style = getComputedStyle(parent), label = `"${text.slice(0, 40)}"`;
    if (parseFloat(style.fontSize) < 12) problems.push(`${label} is ${style.fontSize}`);
    const back = behind(parent), front = over(rgba(style.color), back), [high, low] = [light(front), light(back)].sort((a, b) => b - a), ratio = (high + 0.05) / (low + 0.05);
    if (ratio < 4.5) problems.push(`${label} has contrast ${ratio.toFixed(2)}`);
    let floating = false;
    for (let at = parent; at; at = at.parentElement) if (['fixed', 'sticky'].includes(getComputedStyle(at).position)) floating = true;
    // A name cut with "…" ends where its box ends.
    const edge = style.overflowX === 'hidden' ? parent.getBoundingClientRect().right : Infinity;
    if (!floating) texts.push({ parent, label, boxes: boxes.map(({ left, right, top, bottom }) => ({ left, right: Math.min(right, edge), top, bottom })) });
  }
  for (let one = 0; one < texts.length; one += 1) for (let two = one + 1; two < texts.length; two += 1) {
    if (texts[one].parent === texts[two].parent) continue;
    if (texts[one].boxes.some(a => texts[two].boxes.some(b => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 5))) problems.push(`${texts[one].label} overlaps ${texts[two].label}`);
  }
  const words = document.body.innerText.match(/Send plan again|EX\+|Open in a tab|Start new cart|STEP 3 —|of 6|Wants lists and Wizard review/);
  if (words) problems.push(`shows "${words[0]}"`);
  return [...new Set(problems)].slice(0, 12);
}

// The whole page in one picture: tall enough that the sticky buttons cover nothing.
async function shot(panel, options) {
  const { width } = panel.viewportSize();
  await panel.setViewportSize({ width, height: Math.max(900, await panel.evaluate(() => document.documentElement.scrollHeight) + 20) });
  await panel.screenshot(options);
}

// report(name, ok, detail). Screenshots go to E2E_SHOT; the check itself always runs.
function createShots(report) {
  return async function shots(panel, name) {
    const size = panel.viewportSize(), mode = await panel.evaluate(() => document.body.dataset.mode), problems = [];
    for (const width of [360, 420]) for (const theme of ['light', 'dark']) {
      await panel.setViewportSize({ width, height: 900 });
      await panel.evaluate(value => { document.body.dataset.mode = value; document.getAnimations().filter(one => Number.isFinite(one.effect?.getComputedTiming().endTime)).forEach(one => one.finish()); }, theme);
      await panel.waitForTimeout(250);
      problems.push(...(await panel.evaluate(auditPage)).map(text => `${width} ${theme}: ${text}`));
      if (process.env.E2E_SHOT) await shot(panel, { path: path.join(process.env.E2E_SHOT, `${name}-${width}-${theme}.png`), fullPage: true });
    }
    await panel.evaluate(value => { document.body.dataset.mode = value; }, mode);
    await panel.setViewportSize(size);
    report(`${name}: fits, readable and nothing overlaps at 360 and 420 px, light and dark`, !problems.length, problems.join(' | '));
  };
}

// Card pictures: Scryfall is answered here, so no run asks the real one. `requests` lists what was
// asked; an address with `missing` in it gets "not found".
async function routePictures(context, { missing = '' } = {}) {
  const requests = [];
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="488" height="680"><rect width="488" height="680" fill="#456"/></svg>';
  await context.route(/^https:\/\/api\.scryfall\.com\/cards\/cardmarket\//, route => {
    requests.push(route.request().url());
    return missing && route.request().url().includes(`/${missing}?`)
      ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: 'image/svg+xml', body: svg });
  });
  return requests;
}

// Every camera below `root` at 360 × 860: the picture is at least 220 px wide, inside the panel and
// not on its own row. Folds are opened for the measurement and closed again. Returns how many.
async function checkCameras(panel, root) {
  const size = panel.viewportSize();
  await panel.setViewportSize({ width: 360, height: 860 });
  const open = await panel.evaluate(selector => [...document.querySelectorAll(`${selector} details`)].map(node => {
    const was = node.open;
    if (!node.matches('.p-variants')) node.open = true;
    return was;
  }), root);
  const cameras = panel.locator(`${root} button.cam:visible`), count = await cameras.count();
  for (let index = 0; index < count; index += 1) {
    const camera = cameras.nth(index);
    await camera.evaluate((node, i) => node.scrollIntoView({ block: i % 2 ? 'center' : 'nearest' }), index);
    await camera.focus();
    await panel.keyboard.press('Enter');
    await panel.locator('.pic img:not([hidden])').waitFor();
    const found = await camera.evaluate(node => {
      const box = element => element.getBoundingClientRect().toJSON();
      return { row: box(node.closest('.o-row, .item, .pg-line, .pg-picker, summary')), pic: box(document.querySelector('.pic')), image: box(document.querySelector('.pic-frame')),
        width: document.documentElement.clientWidth, height: document.documentElement.clientHeight, name: node.getAttribute('aria-label') };
    });
    const { row, pic, image } = found, at = `${root} camera ${index}: ${JSON.stringify(found)}`;
    if (image.width < 220) throw new Error(`picture too small, ${at}`);
    if (pic.left < 0 || pic.top < 0 || pic.right > found.width || pic.bottom > found.height) throw new Error(`picture leaves the panel, ${at}`);
    if (pic.bottom > row.top && pic.top < row.bottom) throw new Error(`picture covers its row, ${at}`);
    if (!/^Show ./.test(found.name)) throw new Error(`button has no name, ${at}`);
    await panel.keyboard.press('Escape');
    if (await panel.locator('.pic').count()) throw new Error(`Escape leaves the picture open, ${at}`);
  }
  await panel.evaluate(({ selector, open }) => [...document.querySelectorAll(`${selector} details`)].forEach((node, index) => { node.open = open[index]; }), { selector: root, open });
  await panel.setViewportSize(size);
  return count;
}

<<<<<<< HEAD
// The cart page shows nothing of KAIKATA's without a plan, so its script is asked: ready once every open cart tab answers.
async function cartReady(worker, tries = 150) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const ready = await worker.evaluate(async () => {
      const tabs = await chrome.tabs.query({ url: "https://www.cardmarket.com/*/ShoppingCart" });
      const answers = await Promise.all(tabs.map((tab) => chrome.tabs.sendMessage(tab.id, { type: "KAIKATA_READ_CART" }).catch(() => null)));
      return answers.length > 0 && answers.every(Boolean);
    });
    if (ready) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The cart page's script did not answer.");
}

module.exports = { createShots, editCart, plannedCuts, routePictures, checkCameras, sidePanelOf, cartReady };
=======
module.exports = { createShots, editCart, pricedCart, plannedCuts, routePictures, checkCameras, sidePanelOf };;
>>>>>>> origin/claude/project-thread-54bb8s

// The real side panel is not a page to Playwright, so a button that opens it is checked over the
// DevTools protocol. Returns evaluate(expression), or null while no side panel is open.
async function sidePanelOf(context, page) {
  const cdp = await context.newCDPSession(page);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const open = await worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] })).length);
  if (!open) return null;
  const { targetInfos } = await cdp.send("Target.getTargets");
  const target = targetInfos.find(item => item.type === "page" && item.url.endsWith("/app/panel.html"));
  if (!target) return null;
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: false });
  const waiting = new Map();
  let lastId = 0;
  cdp.on("Target.receivedMessageFromTarget", event => {
    const message = JSON.parse(event.message);
    if (event.sessionId === sessionId) waiting.get(message.id)?.(message);
  });
  return async expression => {
    const id = ++lastId;
    const answer = new Promise(resolve => waiting.set(id, resolve));
    await cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }) });
    const { result, error } = await answer;
    if (error || result.exceptionDetails) throw new Error(error?.message || result.exceptionDetails.exception?.description);
    return result.result.value;
  };
}
