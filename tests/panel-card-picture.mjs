// Card pictures on hover: the address, where the picture goes, and when it opens and closes.
import assert from 'node:assert/strict';
import { fakeDocument } from './helpers/fake-dom.mjs';
import { CARD_PICTURES_KEY, cameraButton, createCardPictures, pictureAddress, placePicture } from '../src/panel-card-picture.mjs?v=20261225z2';

assert.equal(pictureAddress('12345'), 'https://api.scryfall.com/cards/cardmarket/12345?format=image&version=normal');
assert.equal(pictureAddress(77), 'https://api.scryfall.com/cards/cardmarket/77?format=image&version=normal');
for (const none of ['', null, undefined, 0, '12a', '../1', -4]) assert.equal(pictureAddress(none), '', `no address for ${none}`);

fakeDocument();
const cam = cameraButton({ productId: 12, name: 'Sol Ring', set: 'Commander', key: 'a' });
assert.equal(cam.tagName, 'BUTTON');
assert.equal(cam.attributes['aria-label'], 'Show picture of Sol Ring');
assert.deepEqual([cam.dataset.pic, cam.dataset.name, cam.dataset.set, cam.dataset.key], ['12', 'Sol Ring', 'Commander', 'pic-a']);
const none = cameraButton({ productId: '', name: 'Sol Ring' });
assert.equal(none.tagName, 'SPAN', 'without a product ID the column stays empty');
assert.equal(none.dataset.pic, undefined);

// Placement at 360 × 860: at least 220 px wide, never on the row, inside the panel, wherever the row is.
const panel = { left: 0, top: 0, right: 360, bottom: 860 };
for (const rowHeight of [28, 56, 90]) {
  for (let top = 0; top <= 860 - rowHeight; top += 7) {
    for (const x of [8, 320]) {
      const row = { left: 0, right: 360, top, bottom: top + rowHeight };
      const at = placePicture({ panel, row, anchor: { left: x, right: x + 28 } });
      const box = { left: at.left, top: at.top, right: at.left + at.width + 12, bottom: at.top + at.height + 30 };
      assert(at.width >= 220, `width ${at.width} at ${top}`);
      assert(box.left >= 0 && box.right <= 360 && box.top >= 0 && box.bottom <= 860, `inside at ${top}: ${JSON.stringify(box)}`);
      assert(box.bottom <= row.top || box.top >= row.bottom, `row covered at ${top}`);
      assert(Math.abs(at.height / at.width - 680 / 488) < 0.01, 'the whole card, undistorted');
    }
  }
}

// ── the controller ───────────────────────────────────────────────────────────────────────
function setup(stored) {
  const timers = [], listeners = {}, saved = [], made = [];
  const element = tag => {
    const node = { tagName: tag, children: [], attributes: {}, style: {}, listeners: {}, hidden: false, textContent: '', offsetHeight: 0,
      append(...nodes) { this.children.push(...nodes); for (const one of nodes) if (one) one.parent = this; },
      remove() { this.parent.children = this.parent.children.filter(one => one !== this); },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(type, fn) { this.listeners[type] = fn; } };
    made.push(node);
    return node;
  };
  const classes = new Set();
  const body = element('body');
  body.classList = { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) };
  const doc = { body, createElement: element, documentElement: { clientWidth: 360, clientHeight: 860 }, addEventListener: (type, fn) => { listeners[type] = fn; } };
  const storage = { get: async () => (stored ? { [CARD_PICTURES_KEY]: stored } : {}), set: async value => saved.push(value) };
  const timer = { set: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; }, clear: id => { if (timers[id - 1]) timers[id - 1].live = false; } };
  const run = () => { for (const one of timers.splice(0, timers.length)) if (one.live) one.fn(); };
  const pictures = createCardPictures({ doc, storage, timer });
  const button = (id, top = 100) => {
    const rect = { left: 8, right: 36, top, bottom: top + 28 };
    const node = { dataset: { pic: String(id), name: `Card ${id}`, set: 'Set' }, rect, isConnected: true, visible: true, attributes: {},
      setAttribute(name, value) { this.attributes[name] = value; },
      getBoundingClientRect() { return { ...this.rect }; }, closest(selector) { return selector === '[data-pic]' ? this : { getBoundingClientRect: () => ({ left: 0, right: 360, top: this.rect.top, bottom: this.rect.bottom }) }; },
      checkVisibility() { return this.visible; }, contains(other) { return other === this; }, matches: () => true };
    return node;
  };
  const elsewhere = { closest: () => null };
  const fire = (type, target, extra = {}) => { const event = { target, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...extra }; listeners[type](event); return event; };
  const open = () => body.children.filter(node => node.className === 'pic');
  const requests = () => made.filter(node => node.tagName === 'img' && node.src).length;
  return { pictures, timers, button, fire, run, open, requests, elsewhere, classes, saved };
}

{ // Passing over ten rows asks nothing; resting on one asks after 120 ms.
  const t = setup();
  await t.pictures.ready;
  for (let id = 1; id <= 10; id += 1) { const b = t.button(id); t.fire('pointerover', b); t.fire('pointerout', b, { relatedTarget: t.elsewhere }); }
  t.run();
  assert.equal(t.requests(), 0, 'no request while the pointer passes');
  const b = t.button(5);
  t.fire('pointerover', b);
  assert.equal(t.timers.at(-1).ms, 120);
  assert.equal(t.open().length, 0);
  t.run();
  assert.equal(t.open().length, 1);
  assert.equal(t.requests(), 1);
  const [box] = t.open(), [frame, caption] = box.children, [note, image] = frame.children;
  assert.equal(note.textContent, 'Loading picture');
  assert.equal(image.src, pictureAddress(5));
  assert.equal(image.referrerPolicy, 'no-referrer');
  assert.equal(image.alt, 'Card 5');
  assert.equal(caption.textContent, 'Set');
  assert.equal(b.attributes['aria-expanded'], 'true');
  image.listeners.load();
  assert.equal(image.hidden, false);
  image.listeners.error();
  assert.equal(note.textContent, 'No picture for this version');
  assert.equal(image.hidden, true);
  t.fire('pointerout', b, { relatedTarget: t.elsewhere });
  assert.equal(t.open().length, 0, 'closes when the pointer leaves');
}

{ // A click opens at once and keeps it open; a click elsewhere or on it again closes it.
  const t = setup();
  await t.pictures.ready;
  const b = t.button(1);
  assert.equal(t.fire('click', b).prevented, true, 'the row under the camera does not open');
  assert.equal(t.open().length, 1, 'at once');
  t.fire('pointerout', b, { relatedTarget: t.elsewhere });
  assert.equal(t.open().length, 1, 'stays');
  assert.equal(t.fire('click', t.elsewhere).prevented, false);
  assert.equal(t.open().length, 0);
  t.fire('click', b); t.fire('click', b);
  assert.equal(t.open().length, 0);
}

{ // Keyboard: focus opens it, Escape closes it and nothing else reacts, leaving the button closes it.
  const t = setup();
  await t.pictures.ready;
  const b = t.button(1);
  t.fire('focusin', b); t.run();
  assert.equal(t.open().length, 1);
  const escape = t.fire('keydown', b, { key: 'Escape' });
  assert.equal(t.open().length, 0);
  assert.equal(escape.prevented && escape.stopped, true);
  assert.equal(t.fire('keydown', b, { key: 'Escape' }).stopped, false, 'Escape works elsewhere when nothing is open');
  t.fire('focusin', b); t.run(); t.fire('focusout', b);
  assert.equal(t.open().length, 0);
  t.fire('focusin', { ...t.button(2), closest() { return this; }, matches: () => false }); t.run();
  assert.equal(t.open().length, 0, 'focus from a mouse press is not keyboard focus');
}

{ // Scrolling and a new screen close it. A redraw that replaces the row does too.
  const t = setup();
  await t.pictures.ready;
  const b = t.button(1);
  t.fire('click', b);
  t.fire('scroll', {});
  assert.equal(t.open().length, 1, 'a scroll that did not move the row');
  b.rect = { ...b.rect, top: 60, bottom: 88 };
  t.fire('scroll', {});
  assert.equal(t.open().length, 0);
  t.fire('click', b);
  b.visible = false;
  t.pictures.check();
  assert.equal(t.open().length, 0, 'hidden screen');
  b.visible = true;
  t.fire('click', b);
  b.isConnected = false;
  t.pictures.check();
  assert.equal(t.open().length, 0, 'redrawn');
  const next = t.button(1, 500);
  t.fire('click', next);
  next.rect = { ...next.rect, top: 300, bottom: 328 };
  t.pictures.check();
  assert.equal(t.open().length, 1, 'a row that moved keeps its picture');
  assert(parseFloat(t.open()[0].style.top) >= 328, 'and the picture moves with it');
}

{ // The switch: saved, on by default, and off means no picture and no request.
  const t = setup({ schemaVersion: 1, on: false });
  await t.pictures.ready;
  assert.equal(t.pictures.enabled, false);
  assert.equal(t.classes.has('pics-off'), true);
  const b = t.button(1);
  t.fire('pointerover', b); t.run(); t.fire('click', b); t.fire('focusin', b); t.run();
  assert.equal(t.requests(), 0);
  await t.pictures.setEnabled(true);
  assert.deepEqual(t.saved.at(-1), { [CARD_PICTURES_KEY]: { schemaVersion: 1, on: true } });
  assert.equal(t.classes.has('pics-off'), false);
  t.fire('click', b);
  assert.equal(t.open().length, 1);
  await t.pictures.setEnabled(false);
  assert.equal(t.open().length, 0);
  const fresh = setup();
  await fresh.pictures.ready;
  assert.equal(fresh.pictures.enabled, true);
}

{ // Nothing is asked before the saved switch is read.
  const t = setup({ schemaVersion: 1, on: false });
  t.fire('click', t.button(1));
  assert.equal(t.requests(), 0);
}

console.log('panel-card-picture: ok');
