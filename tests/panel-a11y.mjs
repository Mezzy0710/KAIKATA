// Screen reader messages and keyboard focus of the side panel (panel-a11y.mjs, mountView, showToast).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeDocument } from './helpers/fake-dom.mjs';
import { announce, announceSummary, announceTyped, focusHeading, initAnnouncer, leaveHidden, setDisabled } from '../src/panel-a11y.mjs';
import { alertBox, button, disclosure, el, keyNumber, mountView, pageLink, showToast } from '../src/panel-view.mjs?v=20261230a1';

fakeDocument();
const body = document.body = document.createElement('body');
document.querySelector = selector => (selector === '#panelToast' ? body.all().find(node => node.id === 'panelToast') || null : body.querySelector(selector));
document.querySelectorAll = selector => body.querySelectorAll(selector);

// ── what is said ──────────────────────────────────────────────────────────────────────────
announce('before the panel starts'); // nothing to say it with, and no error
let timers = new Map(), next = 0;
initAnnouncer(document, { set: (run, ms) => { timers.set(++next, { run, ms }); return next; }, clear: id => timers.delete(id) });
const flush = () => { const due = [...timers.values()]; timers = new Map(); for (const { run } of due) run(); };
const [calm, urgent] = body.children;
assert.deepEqual([calm.attributes.role, urgent.attributes.role, calm.className], ['status', 'alert', 'sr-only']);

announce('Plan ready'); announce('Old plan cleared.'); announce('Plan ready');
assert.equal(calm.text, '', 'emptied first, so the same words again are a change');
flush();
assert.equal(calm.text, 'Old plan cleared. Plan ready.', 'one message, nothing lost and nothing twice');
announce('Plan ready'); assert.equal(calm.text, ''); flush();
assert.equal(calm.text, 'Plan ready.');
announce(''); announce(null); assert.equal(timers.size, 0);

announceTyped('9 cards'); announceTyped('2 cards'); assert.equal(timers.size, 1); flush(); flush();
assert.equal(calm.text, '2 cards.', 'only what is there once the user pauses');
announceTyped('2 cards'); announceTyped(''); flush(); assert.equal(timers.size, 0, 'an emptied search says nothing');

announce('Step 2', { topic: 'step' }); announce('Cleared'); announce('Step 1', { topic: 'step' }); flush();
assert.equal(calm.text, 'Cleared. Step 1.', 'of one topic only the last');
const sums = el('div'); body.append(sums);
for (const [words, said] of [['', false], ['Plan: €10.00', true], ['Plan: €10.00', false], ['Plan: €9.00', true]]) {
  announceSummary(sums, words); assert.equal(timers.size, said ? 1 : 0, words); flush();
}

// An alert is read when it is new, not when its screen is drawn again.
const view = el('div'); body.append(view);
const draw = model => mountView(view, model, ({ alerts, count = 0 }) => [...alerts.map(([tone, text]) => alertBox(tone, 'Careful.', text)), el('p', '', String(count))]);
draw({ alerts: [['warning', 'Old list'], ['danger', 'Not saved']] }); flush();
assert.deepEqual([calm.text, urgent.text], ['Careful. Old list.', 'Careful. Not saved.']);
assert.ok(view.all().every(node => !node.attributes.role), 'the boxes themselves are no live regions');
announce('x'); announce('y', { urgent: true }); flush();
draw({ alerts: [['warning', 'Old list'], ['danger', 'Not saved']], count: 1 }); assert.equal(timers.size, 0, 'drawn again');
view.checkVisibility = () => false;
draw({ alerts: [['danger', 'Behind another screen']] }); assert.equal(timers.size, 0, 'a hidden view says nothing');
delete view.checkVisibility;

// ── where the keyboard is ─────────────────────────────────────────────────────────────────
const list = el('div'); body.append(list);
const camera = key => { const node = button('cam', '', () => {}, `pic-${key}`); node.dataset.pic = '1'; return node; };
const rows = model => mountView(list, model, ({ names, busy = false }) => names.flatMap(name => [camera(name),
  disclosure(name, false, [name], [button('', 'Open', () => {})]), Object.assign(button('', 'Accept', () => {}, `accept-${name}`), { disabled: busy })]));
const at = () => document.activeElement?.dataset.key || document.activeElement?.parentElement?.dataset.key || document.activeElement?.text;
const byKey = key => list.all().find(node => node.dataset.key === key && node.tagName !== 'DETAILS');

rows({ names: ['a', 'b', 'c'] });
byKey('accept-b').focus(); rows({ names: ['a', 'b', 'c'], count: 1 });
assert.equal(document.activeElement, byKey('accept-b'), 'the same button of the new drawing');
list.querySelectorAll('summary')[1].focus(); rows({ names: ['a', 'b', 'c'], count: 2 });
assert.equal(document.activeElement, list.querySelectorAll('summary')[1], 'a row that opens keeps it, too');
byKey('accept-b').focus(); rows({ names: ['a', 'c'] });
assert.deepEqual([document.activeElement.tagName, at()], ['SUMMARY', 'c'], 'gone: the next row, never its camera');
byKey('accept-c').focus(); rows({ names: ['a'] });
assert.equal(at(), 'accept-a', 'the last one gone: the one before');
rows({ names: ['a'], busy: true }); document.activeElement = body; // a browser takes it off a disabled button
rows({ names: ['a'], count: 3 });
assert.equal(document.activeElement, byKey('accept-a'), 'back once it can be pressed again');
rows({ names: ['a'], busy: true, count: 4 }); document.activeElement = body;
const elsewhere = button('', 'Elsewhere', () => {}); body.append(elsewhere); elsewhere.focus();
rows({ names: ['a'], count: 5 });
assert.equal(document.activeElement, elsewhere, 'never taken from where the user went');

const primary = button('', 'Read', () => {}); body.append(primary);
primary.focus(); setDisabled(primary, true); document.activeElement = body; setDisabled(primary, false);
assert.equal(document.activeElement, primary);
setDisabled(primary, true); elsewhere.focus(); setDisabled(primary, false);
assert.equal(document.activeElement, elsewhere);

const heading = el('h2', '', 'Watchlist'), hidden = el('h1', '', 'Home');
for (const node of [hidden, heading]) { node.dataset.screen = ''; body.append(node); }
hidden.checkVisibility = () => false;
focusHeading();
assert.deepEqual([document.activeElement, heading.tabIndex], [heading, -1], 'the heading of the screen that is up');

const screen = el('div'), skip = button('', 'Skip', () => {}); screen.append(skip); body.append(screen);
skip.focus(); leaveHidden(screen); assert.equal(document.activeElement, skip);
skip.checkVisibility = () => false; leaveHidden(screen);
assert.equal(document.activeElement, heading, 'a pressed button that is hidden now');

// ── the message with Undo ─────────────────────────────────────────────────────────────────
const real = [globalThis.setTimeout, globalThis.clearTimeout], pending = new Map();
let id = 0, undone = 0;
globalThis.setTimeout = (run, ms) => { pending.set(++id, { run, ms }); return id; };
globalThis.clearTimeout = which => pending.delete(which);
showToast('Swapped', () => { undone += 1; });
const toast = document.querySelector('#panelToast');
assert.deepEqual([[...pending.values()].map(one => one.ms), toast.hidden], [[6000], false]);
for (const [on, off] of [['focusin', 'focusout'], ['pointerenter', 'pointerleave']]) {
  await toast.fire(on); assert.equal(pending.size, 0, 'it waits while it is used');
  await toast.fire(off); assert.equal(pending.size, 1);
}
document.activeElement = null;
await toast.querySelectorAll('button')[0].fire('click');
assert.deepEqual([undone, toast.hidden, document.activeElement], [1, true, heading], 'the pressed button is gone; the screen takes over');
[globalThis.setTimeout, globalThis.clearTimeout] = real;
flush(); assert.match(calm.text, /Swapped/);

// ── names and reading order ───────────────────────────────────────────────────────────────
const link = pageLink('btn', 'Open ↗', 'https://www.cardmarket.com/', 'your wants list');
assert.equal(link.children.filter(part => part?.attributes?.['aria-hidden'] !== 'true').map(part => part.text ?? part).join(''), 'Open your wants list (new tab)');
assert.equal(keyNumber({ value: '€10.00', label: 'your cart now', side: 8, sideLabel: 'shipments' }).text, '€10.00your cart now8shipments');

// ── the page ──────────────────────────────────────────────────────────────────────────────
const file = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'), html = file('index.html'), css = file('styles.css');
for (const name of ['panelBar', 'watchlistView']) assert.doesNotMatch(html.match(new RegExp(`<[^>]*id="${name}"[^>]*>`))[0], /aria-live/, `${name}: a whole screen is no live region`);
assert.match(css, /surface-panel :is\(summary,[^)]*\):focus-visible\{outline-offset:-2px\}/, 'the ring of a row stays inside its box');
console.log('✓ panel-a11y: messages, focus after a redraw, the Undo message, names');
