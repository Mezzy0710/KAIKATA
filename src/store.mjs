// One versioned state store over chrome.storage.local (backlog S1.3).
//
// Two kinds of keys live in extension storage:
//   * wire keys shared with content scripts and background.js: the incoming cart, wants-page
//     captures, the confirmed plan, the cart snapshot. Their names already carry a version
//     (`…V1`, `…V3`) and the content scripts read them directly, so they keep their names;
//     this store checks and repairs them once (migration 1) and stays the one place that
//     knows the list.
//   * panel state, which only the KAIKATA page uses: `kaikataPanelStateV1`, an envelope
//     { schemaVersion, savedAt, state }. An unknown (newer) schema is ignored, never guessed at.
//
// `kaikataStoreV1` records which store migration last ran, so each runs once.
// Plans saved by the GitHub Pages app live in that site's localStorage (another origin) and are
// not migrated: accepted loss, plans are short-lived.
//
// Pure: the storage object is passed in (chrome.storage.local or a fake in tests).
import {
  INCOMING_CART_KEY,
  CANDIDATES_KEY,
  CONFIRMED_PLAN_KEY,
  CHECK_PROGRESS_KEY,
  PLAN_TTL_MS,
  SUPPORTED_PLAN_SCHEMA_VERSIONS
} from "./host.mjs?v=20261230a1";
import { englishUrl } from "./page-type.mjs?v=20261230a1";

export const STORE_META_KEY = "kaikataStoreV1";
export const PANEL_STATE_KEY = "kaikataPanelStateV1";
export const CART_SNAPSHOT_KEY = "cartforgeCartSnapshotV1";
export const OVERLAY_FILTER_KEY = "cartforgeOverlayFilterV1";
export const THEME_KEY = "kaikataThemeV1";
export const STORE_VERSION = 1;
export const PANEL_STATE_VERSION = 1;

// Wire keys this store knows about (for documentation and for clearAll in tests).
export const WIRE_KEYS = [INCOMING_CART_KEY, CANDIDATES_KEY, CONFIRMED_PLAN_KEY, CHECK_PROGRESS_KEY, CART_SNAPSHOT_KEY, OVERLAY_FILTER_KEY];

// Which `state` fields survive a reload (docs/app-split-plan.md section 9). Everything else is
// recomputed (optimization result, shipping data, candidates impact, price references) or UI-only.
export const PANEL_STATE_FIELDS = [
  "cartText",
  "cartReadAt",
  "desiredQuantityByCard",
  "variantPreferences",
  "inputSource",
  "lastImportedFingerprint",
  "cardmarketCartUrl",
  "showManualFallback",
  "wasOptimized",
  // What an earlier plan put into the user's cart, and which offers the confirmed plan bought (plan-hold.mjs).
  "planHold",
  "planBase",
  // Step flow (src/panel-steps.mjs): which step was open and what the user moved past, for
  // which cart. Older saves without them restore to the derived step.
  "openStep",
  "listsAccepted",
  "syncSkipped",
  "syncDone",
  "walkDoneFor",
  "planDoneFor",
  "flowCartKey",
  // The wants list in use and its accepted rows: { listId, overrides, addMissing }, null without one.
  // addMissing: only after "Add them" (missing-cards.mjs), the rows left out before that press.
  "wantsApplied",
  // The user's own choices on the Plan screen (src/panel-plan-choices.mjs), null without any:
  // { parcels, swaps: [{ card, seller, article, parcels }], plan }.
  // openLines: the lines the user opened (panel-box.mjs). stillThere: copies the user looked up ("It is still there").
  "planChoices", "openLines", "stillThere"
];

// Panel-state migrations: PANEL_MIGRATIONS[n] upgrades schema n to n + 1. None yet; the table
// exists so the first schema change has a place to go and a test that pins the behavior.
const PANEL_MIGRATIONS = {};

// Store migrations: STORE_MIGRATIONS[n] runs when the stored store version is below n.
// Migration 1 adopts the pre-store keys: drop what no reader could use, fill in what older
// builds did not write. It never moves data between keys.
const STORE_MIGRATIONS = {
  1: async (storage, now) => {
    const report = { removed: [], repaired: [], kept: [] };
    const stored = await storage.get([INCOMING_CART_KEY, CANDIDATES_KEY, CONFIRMED_PLAN_KEY]);

    const incoming = stored[INCOMING_CART_KEY];
    if (incoming !== undefined) {
      if (incoming && typeof incoming === "object" && incoming.payload && typeof incoming.payload === "object") {
        report.kept.push(INCOMING_CART_KEY);
      } else {
        await storage.remove(INCOMING_CART_KEY);
        report.removed.push(INCOMING_CART_KEY);
      }
    }

    const candidates = stored[CANDIDATES_KEY];
    if (candidates !== undefined) {
      if (candidates && typeof candidates === "object" && !Array.isArray(candidates)) {
        report.kept.push(CANDIDATES_KEY);
      } else {
        await storage.remove(CANDIDATES_KEY);
        report.removed.push(CANDIDATES_KEY);
      }
    }

    const envelope = stored[CONFIRMED_PLAN_KEY];
    if (envelope !== undefined) {
      const plan = envelope?.plan;
      const usable = plan && typeof plan === "object" && SUPPORTED_PLAN_SCHEMA_VERSIONS.includes(plan.schemaVersion);
      if (!usable) {
        await storage.remove(CONFIRMED_PLAN_KEY);
        report.removed.push(CONFIRMED_PLAN_KEY);
      } else if (!envelope.storedAt || !envelope.expiresAt || Number.isNaN(Date.parse(envelope.expiresAt))) {
        // Older builds without a TTL: keep the plan for one TTL from now.
        const storedAt = new Date(now()).toISOString();
        await storage.set({
          [CONFIRMED_PLAN_KEY]: { ...envelope, storedAt, expiresAt: new Date(now() + PLAN_TTL_MS).toISOString() }
        });
        report.repaired.push(CONFIRMED_PLAN_KEY);
      } else {
        report.kept.push(CONFIRMED_PLAN_KEY);
      }
    }
    return report;
  }
};

export function createStore({ storage, now = () => Date.now() }) {
  // Runs missing migrations once; safe to call on every start.
  async function init() {
    const stored = await storage.get(STORE_META_KEY);
    const meta = stored?.[STORE_META_KEY];
    const from = Number.isInteger(meta?.version) ? meta.version : 0;
    if (from >= STORE_VERSION) return { migrated: false, version: from, reports: {} };
    const reports = {};
    for (let version = from + 1; version <= STORE_VERSION; version += 1) {
      reports[version] = await STORE_MIGRATIONS[version](storage, now);
    }
    await storage.set({
      [STORE_META_KEY]: { version: STORE_VERSION, migratedAt: new Date(now()).toISOString(), from, reports }
    });
    return { migrated: true, version: STORE_VERSION, reports };
  }

  async function loadPanelState() {
    const stored = await storage.get(PANEL_STATE_KEY);
    const envelope = stored?.[PANEL_STATE_KEY];
    if (!envelope || typeof envelope !== "object" || !Number.isInteger(envelope.schemaVersion)) return null;
    // A newer build wrote this: do not guess at its shape.
    if (envelope.schemaVersion > PANEL_STATE_VERSION) return null;
    let data = envelope.state;
    for (let version = envelope.schemaVersion; version < PANEL_STATE_VERSION; version += 1) {
      const migrate = PANEL_MIGRATIONS[version];
      if (!migrate) return null;
      data = migrate(data);
    }
    if (!data || typeof data !== "object") return null;
    const clean = {};
    for (const field of PANEL_STATE_FIELDS) {
      if (data[field] !== undefined) clean[field] = data[field];
    }
    // The cart text is the anchor: without it nothing can be restored.
    if (typeof clean.cartText !== "string" || !clean.cartText.trim()) return null;
    // A cart read from a page in another language may be wrong: it is read again. A confirmed plan stays.
    if (englishUrl(clean.cardmarketCartUrl)) return null;
    return { state: clean, savedAt: envelope.savedAt || "" };
  }

  async function savePanelState(snapshot) {
    const state = {};
    for (const field of PANEL_STATE_FIELDS) {
      if (snapshot?.[field] !== undefined) state[field] = snapshot[field];
    }
    await storage.set({
      [PANEL_STATE_KEY]: { schemaVersion: PANEL_STATE_VERSION, savedAt: new Date(now()).toISOString(), state }
    });
  }

  async function clearPanelState() {
    await storage.remove(PANEL_STATE_KEY);
  }

  async function loadTheme() {
    return (await storage.get(THEME_KEY))?.[THEME_KEY];
  }
  async function saveTheme(mode) {
    if (!["light", "dark", "system"].includes(mode)) throw new TypeError("Invalid theme mode");
    await storage.set({ [THEME_KEY]: { schemaVersion: 1, mode } });
  }
  return { init, loadPanelState, savePanelState, clearPanelState, loadTheme, saveTheme };
}

// Saves `delay` ms after the first change, with everything that came until then. Later changes do not start
// the wait again: while a calculation keeps redrawing the panel, a closed panel would lose what was done.
export function createSaver(save, delay, { set = setTimeout, clear = clearTimeout } = {}) {
  let timer = null;
  return {
    soon() { timer ??= set(() => { timer = null; save(); }, delay); },
    cancel() { if (timer !== null) clear(timer); timer = null; }
  };
}
