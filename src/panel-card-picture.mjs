// The card picture behind a camera: one button per row and one controller for the whole panel.
// Pictures come from Scryfall as plain images, only for a camera the user rests on, clicks or
// reaches with the keyboard. Nothing is loaded ahead and nothing is stored.
import { el, icon } from './panel-view.mjs?v=20270101a1';

export const CARD_PICTURES_KEY = 'kaikataCardPicturesV1';
const WAIT_MS = 120;
// Scryfall's "normal" image is 488 × 680. The whole card is always shown.
const RATIO = 680 / 488, MAX_HEIGHT = 340;
// Around the picture: 6 px of frame and a 24 px caption; 4 px to the row and to the panel's edge.
const FRAME = 6, CAPTION = 24, GAP = 4, EDGE = 4;

export function pictureAddress(productId) {
  const id = String(productId ?? '');
  return /^[1-9]\d*$/.test(id) ? `https://api.scryfall.com/cards/cardmarket/${id}?format=image&version=normal` : '';
}

// Above or below the row, where there is more room. All rectangles are in viewport pixels.
export function placePicture({ panel, row, anchor }) {
  const above = row.top - panel.top > panel.bottom - row.bottom;
  const room = above ? row.top - panel.top : panel.bottom - row.bottom;
  const widest = panel.right - panel.left - 2 * (EDGE + FRAME);
  const height = Math.max(0, Math.floor(Math.min(MAX_HEIGHT, room - GAP - EDGE - FRAME - CAPTION, widest * RATIO)));
  const width = Math.round(height / RATIO), box = width + 2 * FRAME;
  const left = Math.max(panel.left + EDGE, Math.min(anchor.left - FRAME, panel.right - EDGE - box));
  const top = above ? row.top - GAP - (FRAME + height + CAPTION) : row.bottom + GAP;
  return { left, top, width, height, above };
}

// name: the card. set: what the caption says instead of the name. key: unique on its screen, so
// keyboard focus survives a redraw. Without a product ID the column stays empty.
export function cameraButton({ productId, name, set = '', key = '' }) {
  if (!pictureAddress(productId)) return el('span', 'cam');
  const node = el('button', 'cam', icon('camera'));
  node.type = 'button';
  Object.assign(node.dataset, { pic: String(productId), name, set: set || '' });
  if (key) node.dataset.key = `pic-${key}`;
  node.setAttribute('aria-label', `Show picture of ${name}`);
  return node;
}

export function createCardPictures({ doc, storage, timer }) {
  let enabled = true, loaded = false, current = null, box = null, pending = 0, pinned = false, place = '';

  const cameraOf = event => event.target?.closest?.('[data-pic]') || null;
  const rowOf = node => node.closest('.o-row, .c-row, .item, .x-card, .d-row, .d-option, .d-side, .d-with, .pg-swaps, summary') || node;
  const rects = node => ({ row: rowOf(node).getBoundingClientRect(), anchor: node.getBoundingClientRect() });
  const where = ({ row, anchor }) => [row.top, row.bottom, anchor.left, anchor.top].map(Math.round).join();

  function close() {
    timer.clear(pending);
    box?.remove();
    current?.setAttribute('aria-expanded', 'false');
    current = box = null; pinned = false; place = '';
  }

  function position() {
    const measured = rects(current), view = doc.documentElement;
    const at = placePicture({ panel: { left: 0, top: 0, right: view.clientWidth, bottom: view.clientHeight }, ...measured });
    box.style.left = `${at.left}px`;
    box.style.top = `${at.top}px`;
    box.style.width = `${at.width + 2 * FRAME}px`;
    box.children[0].style.height = `${at.height}px`;
    place = where(measured);
  }

  function show() {
    if (!current) return;
    const { pic, name, set } = current.dataset;
    const note = doc.createElement('span'), image = doc.createElement('img'), frame = doc.createElement('div'), caption = doc.createElement('p');
    note.textContent = 'Loading picture';
    image.alt = name;
    image.referrerPolicy = 'no-referrer';
    image.hidden = true;
    image.addEventListener('load', () => { image.hidden = false; note.hidden = true; });
    image.addEventListener('error', () => { image.hidden = true; note.hidden = false; note.textContent = 'No picture for this version'; });
    image.src = pictureAddress(pic);
    frame.className = 'pic-frame';
    frame.append(note, image);
    caption.textContent = set || name;
    box = doc.createElement('div');
    box.className = 'pic';
    box.setAttribute('role', 'tooltip');
    box.append(frame, caption);
    doc.body.append(box);
    current.setAttribute('aria-expanded', 'true');
    position();
  }

  // wait: milliseconds before the request; null shows at once.
  function open(node, wait) {
    if (!enabled || !loaded) return;
    if (node !== current) { close(); current = node; }
    else if (box || (pending && wait !== null)) return;
    timer.clear(pending);
    pending = 0;
    if (wait === null) show();
    else pending = timer.set(() => { pending = 0; show(); }, wait);
  }

  const on = (type, handle) => doc.addEventListener(type, handle, true);
  on('pointerover', event => { const node = cameraOf(event); if (node) open(node, WAIT_MS); });
  on('pointerout', event => {
    const node = cameraOf(event);
    if (node && node === current && !pinned && !node.contains(event.relatedTarget)) close();
  });
  on('click', event => {
    const node = cameraOf(event);
    if (!node) { close(); return; }
    // The camera sits in rows that open on a press; it must not open them.
    event.preventDefault();
    if (node === current && pinned) { close(); return; }
    open(node, null);
    pinned = current === node;
  });
  // A wait of 0 lets the browser scroll the focused button into view before it is measured.
  on('focusin', event => { const node = cameraOf(event); if (node?.matches(':focus-visible')) open(node, 0); });
  on('focusout', event => { if (current && cameraOf(event) === current) close(); });
  on('keydown', event => {
    if (event.key !== 'Escape' || !current) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  on('scroll', () => { if (box && where(rects(current)) !== place) close(); });

  const apply = () => doc.body.classList.toggle('pics-off', !enabled);
  const ready = (async () => {
    try { enabled = (await storage.get(CARD_PICTURES_KEY))?.[CARD_PICTURES_KEY]?.on !== false; }
    catch { /* the saved switch cannot be read: the default stays */ }
    loaded = true;
    apply();
  })();

  return {
    ready,
    get enabled() { return enabled; },
    async setEnabled(value) {
      enabled = Boolean(value);
      if (!enabled) close();
      apply();
      await storage.set({ [CARD_PICTURES_KEY]: { schemaVersion: 1, on: enabled } });
    },
    // After the page changed: a row that is gone or hidden closes its picture, a moved one takes it along.
    check() {
      if (!current) return;
      if (!current.isConnected || current.checkVisibility?.() === false) close();
      else if (box && where(rects(current)) !== place) position();
    }
  };
}

export function initCardPictures({ storage }) {
  const pictures = createCardPictures({
    doc: document, storage,
    timer: { set: (run, ms) => window.setTimeout(run, ms), clear: id => window.clearTimeout(id) }
  });
  new MutationObserver(() => pictures.check()).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'open'] });
  return pictures;
}
