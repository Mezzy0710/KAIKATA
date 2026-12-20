// Separate from cart/plan persistence: capture review must never alter a live seller walk.
export const CAPTURES_KEY = 'kaikataPageCapturesV1';
export const CAPTURE_TTL_MS = 24 * 60 * 60 * 1000;
export const emptyCaptures = () => ({ schemaVersion: 1, selectedListId: '', lists: {}, wizard: null });

export function validCapture(capture, kind = capture?.kind) {
  if (capture?.schemaVersion !== 1 || capture.kind !== kind || !Number.isFinite(Date.parse(capture.capturedAt))) return false;
  const data = capture.data;
  if (!data || !Array.isArray(data.warnings)) return false;
  return kind === 'wants-list'
    ? /^\d+$/.test(data.id) && Array.isArray(data.lists) && Array.isArray(data.wants) && data.wants.every(w => w && typeof w === 'object' && Array.isArray(w.warnings))
    : kind === 'wizard' && Array.isArray(data.sellers) && data.sellers.every(s => s && Array.isArray(s.articles) && Array.isArray(s.warnings) && s.articles.every(a => a && typeof a === 'object' && Array.isArray(a.warnings)));
}

export function restoreCaptures(value) {
  const state = emptyCaptures();
  if (value?.schemaVersion !== 1) return state;
  for (const [id, entry] of Object.entries(value.lists || {})) {
    if (!/^\d+$/.test(id) || !entry || typeof entry.name !== 'string') continue;
    state.lists[id] = { id, name: entry.name, capture: validCapture(entry.capture, 'wants-list') && entry.capture.data.id === id ? entry.capture : null };
  }
  if (state.lists[value.selectedListId]) state.selectedListId = value.selectedListId;
  if (validCapture(value.wizard, 'wizard')) state.wizard = value.wizard;
  return state;
}

export function mergeCapture(state, capture) {
  if (!validCapture(capture)) throw new Error('The page returned invalid capture data. Reload it and retry.');
  const next = { ...state, lists: { ...state.lists } };
  if (capture.kind === 'wizard') {
    if (!next.wizard || Date.parse(capture.capturedAt) >= Date.parse(next.wizard.capturedAt)) next.wizard = capture;
    return next;
  }
  for (const list of capture.data.lists) {
    if (!/^\d+$/.test(list?.id)) continue;
    next.lists[list.id] = { ...next.lists[list.id], id: list.id, name: list.name || next.lists[list.id]?.name || `List ${list.id}` };
  }
  const id = capture.data.id;
  const previous = next.lists[id];
  if (!previous?.capture || Date.parse(capture.capturedAt) >= Date.parse(previous.capture.capturedAt)) {
    next.lists[id] = { id, name: capture.data.name || previous?.name || `List ${id}`, capture };
  }
  if (!next.selectedListId) next.selectedListId = id;
  return next;
}

export function captureAge(capture, now = Date.now()) {
  if (!capture) return { text: 'Not read yet', stale: false };
  const age = Math.max(0, now - Date.parse(capture.capturedAt));
  return { text: age < 60000 ? 'Read just now' : age < 3600000 ? `Read ${Math.floor(age / 60000)} min ago` : `Read ${Math.floor(age / 3600000)} h ago`, stale: age >= CAPTURE_TTL_MS };
}

export function listLabel(entry) {
  const count = entry.capture?.data.cardCount;
  return `${entry.name} · ${Number.isInteger(count) ? `${count} cards` : 'count unknown'}${entry.capture ? '' : ' · not read yet'}`;
}

// Serialize writes so fast selection changes / simultaneous open tabs cannot overwrite one another.
export function createCaptureStore(storage) {
  let state = emptyCaptures();
  let writes = Promise.resolve();
  const save = (next) => {
    state = next;
    const snapshot = structuredClone(next);
    const write = writes.catch(() => {}).then(() => storage.set({ [CAPTURES_KEY]: snapshot }));
    writes = write;
    return write;
  };
  return {
    get state() { return state; },
    async load() { state = restoreCaptures((await storage.get(CAPTURES_KEY))?.[CAPTURES_KEY]); return state; },
    capture(value) { return save(mergeCapture(state, value)); },
    select(id) { if (!state.lists[id]) throw new Error('Unknown wants list.'); return save({ ...state, selectedListId: id }); },
    retry() { return save(state); }
  };
}
