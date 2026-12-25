// What the side panel tells screen readers, and where the keyboard is after a redraw or a new screen.
// Two regions stay in the page for good: one that waits its turn and one for errors, which interrupts.
// A message that is put into the page together with its own role is often not read, and one that is only
// drawn again is read twice; that is why the views hand their words over here.

const WAIT_MS = 150, TYPING_MS = 700;
let regions = null;

export function initAnnouncer(doc = document, timer = { set: (run, ms) => setTimeout(run, ms), clear: id => clearTimeout(id) }) {
  const region = role => {
    const node = doc.createElement('div');
    node.className = 'sr-only';
    node.setAttribute('role', role);
    node.setAttribute('aria-atomic', 'true');
    doc.body.append(node);
    return { node, waiting: [], pending: null };
  };
  regions = { calm: region('status'), urgent: region('alert'), timer, typing: null };
}

// Says a text once. Several texts of one moment become one message, so none replaces the other; of the
// same topic only the last one counts.
export function announce(text, { urgent = false, topic = '' } = {}) {
  const words = String(text || '').trim();
  if (!regions || !words) return;
  const region = urgent ? regions.urgent : regions.calm;
  region.waiting = region.waiting.filter(one => one.words !== words && !(topic && one.topic === topic));
  region.waiting.push({ words, topic });
  // Emptied first: the same words a second time are a change again.
  region.node.textContent = '';
  regions.timer.clear(region.pending);
  region.pending = regions.timer.set(() => {
    region.node.textContent = region.waiting.map(({ words: one }) => (/[.!?…]$/.test(one) ? one : `${one}.`)).join(' ');
    region.waiting = [];
  }, WAIT_MS);
}

// For results that follow the typing: said once the user pauses.
export function announceTyped(text) {
  if (!regions) return;
  regions.timer.clear(regions.typing);
  regions.typing = regions.timer.set(() => announce(text), TYPING_MS);
}

export const isShown = node => Boolean(node) && node.isConnected !== false && node.checkVisibility?.() !== false;

// The one line that sums up a view, said when it changes while the view is on screen. No words: nothing yet.
const summed = new WeakMap();
export function announceSummary(root, words) {
  const before = summed.get(root);
  summed.set(root, words);
  if (words && words !== before && isShown(root)) announce(words, { topic: 'summary' });
}

// Words of a view that has just been drawn: data-say, and data-urgent for an error.
export const wordsIn = root => [...root.querySelectorAll('[data-say]')].map(node => ({ text: node.dataset.say, urgent: node.dataset.urgent === 'true' }));
export function announceNew(root, before) {
  if (!isShown(root)) return;
  for (const { text, urgent } of wordsIn(root)) if (!before.some(one => one.text === text)) announce(text, { urgent });
}

// ── focus ─────────────────────────────────────────────────────────────────────────────────
const nobody = () => !document.activeElement || document.activeElement === document.body;
export const focusLost = () => nobody() || !isShown(document.activeElement);
// The pressed control went away with its screen: the new one starts at its heading.
export function leaveHidden(root) {
  const active = document.activeElement;
  if (active && active !== root && root.contains(active) && isShown(root) && !isShown(active)) focusHeading();
}

// The controls of a view with a name that survives a redraw.
function controls(root) {
  const seen = new Map();
  return [...root.querySelectorAll('a,button,input,select,summary,[data-tip],[data-key]')].filter(node => node.tagName !== 'DETAILS').map(node => {
    const name = node.dataset.key ? `key ${node.dataset.key}` : node.tagName === 'SUMMARY' && node.parentElement?.dataset.key ? `fold ${node.parentElement.dataset.key}`
      : `${node.tagName} ${node.getAttribute('aria-label') || node.textContent}`;
    const times = (seen.get(name) || 0) + 1;
    seen.set(name, times);
    return { node, id: `${name} ${times}` };
  });
}

const waiting = new WeakMap(); // view → its control that had the focus and can't take it at the moment

// Call before a view is drawn again; the result puts the focus back afterwards. If the control is gone,
// the next one takes it, never a camera, which would open its picture. A button that is only disabled
// for a moment ("Loading…") gets it back with a later drawing, unless the user went elsewhere.
export function keepFocus(root) {
  const active = document.activeElement;
  let trail = null;
  if (active && root.contains(active)) {
    const all = controls(root), at = all.findIndex(one => one.node === active);
    if (at >= 0) trail = { own: all[at].id, others: [...all.slice(at + 1), ...all.slice(0, at).reverse()].filter(one => !one.node.dataset.pic).map(one => one.id) };
  } else if (nobody()) trail = waiting.get(root) || null;
  waiting.delete(root);
  return () => {
    if (!trail) return;
    const now = new Map(controls(root).map(one => [one.id, one.node])), own = now.get(trail.own);
    if (own?.disabled) { waiting.set(root, trail); return; }
    const target = own || trail.others.map(id => now.get(id)).find(node => node && !node.disabled && isShown(node));
    target?.focus({ preventScroll: true });
  };
}

// Disables a button that stays in the page. If it had the focus, it gets it back when it can be pressed again.
let paused = null;
export function setDisabled(node, disabled) {
  if (disabled && document.activeElement === node) paused = node;
  node.disabled = disabled;
  if (disabled || paused !== node) return;
  paused = null;
  if (nobody()) node.focus({ preventScroll: true });
}

// A new screen starts at its heading: screen readers read it, and Tab goes on from there.
export function focusHeading(node = [...document.querySelectorAll('[data-screen]')].find(isShown)) {
  if (!node) return;
  node.tabIndex = -1;
  node.focus({ preventScroll: true });
}
