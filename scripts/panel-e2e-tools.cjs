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

module.exports = { createShots, editCart, plannedCuts };
