import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const dir = new URL('../extension/', import.meta.url);
const scripts = await Promise.all(['cartforge-language.js', 'cartforge-wants-parser.js', 'cartforge-wantslist-parser.js', 'cartforge-wizard-parser.js', 'page-capture-content.js'].map(name => readFile(new URL(name, dir), 'utf8')));
const wants = await readFile(new URL('fixtures/pages-2026-12/wants-list.html', import.meta.url), 'utf8');
const wizard = await readFile(new URL('fixtures/pages-2026-12/wizard-results.html', import.meta.url), 'utf8');
function page(html, path) {
  let listener;
  const context = { URL, location: { href: `https://www.cardmarket.com/en/Magic/${path}` },
    document: { documentElement: { outerHTML: html }, querySelector: () => html.includes('id="WantsListTable"') && html.includes('<tbody') ? {} : null },
    fetch() { assert.fail('Capture must never fetch'); },
    chrome: { runtime: { onMessage: { addListener(fn) { listener = fn; } } } } };
  for (const script of scripts) vm.runInNewContext(script, context);
  return (kind, type = 'KAIKATA_READ_PAGE') => { let response; listener({ type, kind }, {}, r => { response = JSON.parse(JSON.stringify(r)); }); return response; };
}
const list = page(wants, 'Wants/90000001')('wants-list');
assert.equal(list.ok, true);
assert.equal(list.capture.data.wants.length, 12);
assert.equal(list.capture.data.cardCount, 30);
assert.equal(list.capture.data.lists.length, 13);
assert.ok(Date.parse(list.capture.capturedAt));
const result = page(wizard, 'Wants/ShoppingWizard/Result')('wizard');
assert.equal(result.ok, true);
assert.equal(result.capture.data.summary.total, 336.28);
assert.equal(result.capture.data.sellers.length, 10);
assert.ok(result.capture.data.sellers.every(s => s.sellerName !== 'Buyer'));
assert.equal(page('<h1>Login</h1>', 'Wants/90000001')('wants-list').code, 'page-changed');
assert.equal(page('<h1>Challenge</h1>', 'Wants/ShoppingWizard')('wizard').ok, false);
assert.equal(page(wants, 'Wants')('wants-list').code, 'wrong-page');
assert.equal(page(wants, 'Wants/90000001')('wizard').code, 'wrong-page');
assert.equal(page(wants, 'Wants/90000001')('wants-list', 'unrelated'), undefined);
const malformed = page(wants.replace('data-amount="1"', 'data-amount="?"'), 'Wants/90000001')('wants-list');
assert.ok(malformed.capture.data.warnings.length || malformed.capture.data.wants.some(w => w.warnings.length));
const broken = page(wizard.replace(/detailed-result-card/g, 'changed-card'), 'Wants/ShoppingWizard')('wizard');
assert.equal(broken.ok, false);
assert.ok(broken.capture.data.warnings.length, 'failed parse keeps diagnostics for review');
const manifest = JSON.parse(await readFile(new URL('manifest.json', dir), 'utf8'));
const entry = manifest.content_scripts.find(e => e.js.includes('page-capture-content.js'));
assert.deepEqual(entry.js, ['cartforge-language.js', 'cartforge-wantslist-parser.js', 'cartforge-wizard-parser.js', 'page-capture-content.js']);
assert.equal(entry.run_at, 'document_idle');
console.log('✓ page-capture-content: real fixtures, malformed/missing anchors, wrong pages, diagnostics, no requests, manifest order');
