import assert from 'node:assert/strict';
import { resolveTheme, initPanelTheme } from '../src/panel-theme.mjs?v=20261227c1';
import { createStore, THEME_KEY } from '../src/store.mjs?v=20261227c1';

for (const systemPrefersDark of [false, true]) {
  for (const mode of ['light', 'dark', 'system']) {
    assert.equal(resolveTheme({ stored: { schemaVersion: 1, mode }, systemPrefersDark }), mode === 'system' ? systemPrefersDark ? 'dark' : 'light' : mode);
  }
  for (const stored of [null, undefined, 'dark', {}, { mode: 'dark' }, { schemaVersion: 2, mode: 'dark' }, { schemaVersion: 1, mode: 'bad' }]) {
    assert.equal(resolveTheme({ stored, systemPrefersDark }), systemPrefersDark ? 'dark' : 'light');
  }
}
const values = {}, storage = { get: async key => ({ [key]: values[key] }), set: async next => Object.assign(values, next) };
const store = createStore({ storage });
for (const mode of ['light', 'dark', 'system']) {
  await store.saveTheme(mode);
  assert.deepEqual(values[THEME_KEY], { schemaVersion: 1, mode });
  assert.deepEqual(await store.loadTheme(), values[THEME_KEY]);
}
await assert.rejects(() => store.saveTheme('bad'), TypeError);
const handlers = {}, body = { dataset: {} }, attrs = {};
const button = { addEventListener: (type, fn) => { handlers[type] = fn; }, setAttribute: (key, value) => { attrs[key] = value; } };
const media = { matches: false, addEventListener: (_, fn) => { handlers.media = fn; } };
await initPanelTheme({ store, body, button, media });
assert.equal(body.dataset.mode, 'light');
media.matches = true; handlers.media(); assert.equal(body.dataset.mode, 'dark');
await handlers.click(); assert.equal(body.dataset.mode, 'light');
assert.equal(attrs['aria-label'], 'Switch to dark mode');
media.matches = false; handlers.media(); media.matches = true; handlers.media();
assert.equal(body.dataset.mode, 'light', 'explicit choice survives system changes');
await initPanelTheme({ store, body, button, media });
assert.equal(body.dataset.mode, 'light', 'choice survives controller reload');
let error;
await initPanelTheme({ store: { loadTheme: store.loadTheme, saveTheme: async () => { throw Error('quota'); } }, body, button, media, onError: message => { error = message; } });
await handlers.click(); assert.equal(body.dataset.mode, 'light'); assert.match(error, /could not be saved/);
console.log('panel-theme: resolution matrix, storage envelope, system changes, reload, failed save passed');
