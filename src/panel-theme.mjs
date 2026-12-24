// Panel-only theme controller. Storage is owned by store.mjs and injected here.
export function resolveTheme({ stored, systemPrefersDark = false } = {}) {
  const mode = stored?.schemaVersion === 1 ? stored.mode : "system";
  return mode === "light" || mode === "dark" ? mode : systemPrefersDark ? "dark" : "light";
}

export async function initPanelTheme({ store, body = document.body, button, media = matchMedia('(prefers-color-scheme: dark)'), onError = () => {}, drawIcon = () => {} }) {
  let stored;
  try { stored = await store.loadTheme(); } catch { /* Follow system if storage is unavailable. */ }
  function paint() {
    const mode = resolveTheme({ stored, systemPrefersDark: media.matches });
    body.dataset.mode = mode;
    drawIcon(mode === 'dark' ? 'sun' : 'moon');
    button.setAttribute('aria-label', mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  }
  let saving = false;
  button.addEventListener('click', async () => {
    if (saving) return;
    const previous = stored;
    stored = { schemaVersion: 1, mode: body.dataset.mode === 'dark' ? 'light' : 'dark' };
    saving = true;
    paint();
    try { await store.saveTheme(stored.mode); }
    catch { stored = previous; paint(); onError('Theme could not be saved. Try again.'); }
    finally { saving = false; }
  });
  media.addEventListener('change', paint);
  paint();
}
