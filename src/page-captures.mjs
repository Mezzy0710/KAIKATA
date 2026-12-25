import { englishUrl } from './page-type.mjs?v=20261225z2';

// Separate from cart/plan persistence: capture review must never alter a live seller walk.
export const CAPTURES_KEY = 'kaikataPageCapturesV1';
export const CAPTURE_TTL_MS = 24 * 60 * 60 * 1000;
export const emptyCaptures = () => ({ schemaVersion: 1, selectedListId: '', lists: {}, wizard: null, wizards: [] });

export function validCapture(capture, kind = capture?.kind) {
  if (capture?.schemaVersion !== 1 || capture.kind !== kind || !Number.isFinite(Date.parse(capture.capturedAt))) return false;
  if (englishUrl(capture.sourceUrl)) return false; // read before KAIKATA refused other languages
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
  // Saved before 2.9.0 kept several results: only the latest one.
  const wizards = Array.isArray(value.wizards) ? value.wizards.filter(capture => validCapture(capture, 'wizard')) : [];
  state.wizards = wizards.length || !state.wizard ? wizards : [state.wizard];
  return state;
}

export function mergeCapture(state, capture) {
  if (!validCapture(capture)) throw new Error('The page returned invalid capture data. Reload it and retry.');
  const next = { ...state, lists: { ...state.lists } };
  if (capture.kind === 'wizard') {
    // Every result of the last 24 hours (wizard-results.mjs); `wizard` stays the one read last.
    const read = firstReading(next.wizards || [], capture);
    if (!next.wizard || Date.parse(capture.capturedAt) >= Date.parse(next.wizard.capturedAt)) next.wizard = read;
    next.wizards = rememberResult(next.wizards || [], capture);
    return next;
  }
  for (const list of capture.data.lists) {
    if (!/^\d+$/.test(list?.id)) continue;
    next.lists[list.id] = { ...next.lists[list.id], id: list.id, name: list.name || next.lists[list.id]?.name || `List ${list.id}` };
  }
  const id = capture.data.id;
  const previous = next.lists[id];
  if (!previous?.capture || Date.parse(capture.capturedAt) >= Date.parse(previous.capture.capturedAt)) {
    next.lists[id] = { id, name: capture.data.name || previous?.name || `List ${id}`, capture: keepTopSellers(capture, previous?.capture) };
  }
  if (!next.selectedListId) next.selectedListId = id;
  return next;
}

// The page only shows its seller table after a click, so a reload loses it: the last one read stays
// for 24 hours, with the time it was read.
function keepTopSellers(capture, previous) {
  const { topSellers } = capture.data, known = previous?.data.topSellers;
  const kept = topSellers?.loaded ? { ...topSellers, readAt: capture.capturedAt }
    : known?.loaded && Date.parse(capture.capturedAt) - Date.parse(known.readAt) <= CAPTURE_TTL_MS ? known : topSellers;
  return kept ? { ...capture, data: { ...capture.data, topSellers: kept } } : capture;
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

const nameKey = name => String(name || '').trim().toLowerCase();
export const MAX_WIZARD_RESULTS = 10; // Cardmarket allows ten runs a day

// The same sellers with the same articles and copies. Takes a capture's sellers or a parsed cart's.
export function resultKey(sellers = []) {
  return sellers.flatMap(seller => (seller.articles || seller.items || [])
    .map(article => `${nameKey(seller.sellerName)}|${article.idArticle ?? article.articleId}|${article.quantity}`)).sort().join(';');
}

export const resultPage = capture => String(capture?.sourceUrl || '').match(/\/ShoppingWizard\/Results\/([^/?#]+)/i)?.[1] || '';

// The same results page with the same content was calculated once: it keeps the time of its first reading
// (for 24 hours), so opening it again does not bring back a card that was sold in between.
export function firstReading(results, capture) {
  const page = resultPage(capture), content = JSON.stringify(capture.data.sellers);
  const age = other => Date.parse(capture.capturedAt) - Date.parse(other.capturedAt);
  return (page && results.find(other => resultPage(other) === page && age(other) >= 0 && age(other) <= CAPTURE_TTL_MS && JSON.stringify(other.data.sellers) === content)) || capture;
}

// Adds a Wizard result to those already read; reading the same one again replaces it. Newest first.
export function rememberResult(results, read, now = Date.now()) {
  const capture = firstReading(results, read);
  const timeOf = other => Date.parse(other.capturedAt);
  const same = other => resultKey(other.data.sellers) === resultKey(capture.data.sellers)
    || (resultPage(capture) !== '' && resultPage(other) === resultPage(capture));
  const known = results.find(same);
  if (known && timeOf(known) > timeOf(capture)) return results;
  return [capture, ...results.filter(other => !same(other) && now - timeOf(other) <= CAPTURE_TTL_MS)]
    .sort((a, b) => timeOf(b) - timeOf(a)).slice(0, MAX_WIZARD_RESULTS);
}
