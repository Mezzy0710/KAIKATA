// What the Price Guide remembers: the sections the user closed and the wants list shown there. It has a key of its
// own, because the panel's saved state (store.mjs) is dropped without a cart and the Price Guide needs none.
export const GUIDE_VIEW_KEY = 'kaikataGuideViewV1'; // { schemaVersion: 1, closed: [section], listId }

const closed = new Set();
let listId = '', touched = false, save = async () => {};
export const isSectionOpen = key => !closed.has(key);
export const shownList = () => listId;

function keep() {
  touched = true;
  return save({ schemaVersion: 1, closed: [...closed], listId });
}
// Sections are open until the user closes one.
export function setSectionOpen(key, open) {
  if (isSectionOpen(key) === open) return;
  if (open) closed.delete(key); else closed.add(key);
  keep();
}
export function setShownList(id) {
  if (id === listId) return;
  listId = id;
  keep();
}

/** store: { get(key), set(key, value) }. onError(): something could not be saved. */
export async function restoreGuideView(store, onError = () => {}) {
  closed.clear(); listId = ''; touched = false;
  save = value => Promise.resolve().then(() => store.set(GUIDE_VIEW_KEY, value)).catch(onError);
  let saved = null;
  try { saved = await store.get(GUIDE_VIEW_KEY); } catch { /* starts with everything open */ }
  if (touched || saved?.schemaVersion !== 1) return; // what was pressed meanwhile counts
  for (const key of Array.isArray(saved.closed) ? saved.closed : []) if (typeof key === 'string') closed.add(key);
  if (typeof saved.listId === 'string') listId = saved.listId;
}
