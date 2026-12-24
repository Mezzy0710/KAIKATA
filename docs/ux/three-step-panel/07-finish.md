# 07 Home, Watchlist and cleanup
Model: Sonnet, because this is cleanup by clear rules. Branch: `claude/three-step-finish`.

## Context
Read `README.md` in this folder, `spec.md` section 3 and the Home, Watchlist and New watch screens of the prototype. The three steps are built. The Watchlist is `src/panel-watchlist.mjs`, with the emails section in `src/panel-shock-emails.mjs`; Home is `src/panel-home.mjs`. Sections of the earlier screens are still in `index.html` as hidden targets for clicks.

## Task
1. Build Home, Watchlist and New watch as in the prototype. A row shows price against the user's own price as a bar. Edit, pause, delete, refresh prices and the emails section keep working.
2. Replace "Set no. N" by `editionName()` from `src/edition-names.mjs`.
3. For every hidden old section, find what still clicks it. Call the function directly instead, then remove the section and its styles. If something cannot be removed safely, leave it and name it in the pull request.
4. Remove unused functions, styles and exports of the six-step design. Mark `docs/ux/side-panel-design-spec.md` as replaced.
5. `CLAUDE.md` has more than 70 KB and is loaded into every session. Move history to `docs/history.md` without changing its meaning. Keep the current structure, rules, known limits and commands, in at most 25 KB.
6. Run the whole suite and build the extension.

## Constraints
- No change to calculations, storage keys, or behavior of the three steps.
- No line of `CLAUDE.md` is lost: it is either kept or in `docs/history.md`.
- All rules in `README.md`.

## Files
`src/panel-home.mjs`, `src/panel-watchlist.mjs`, `src/panel-shock-emails.mjs`, `src/panel-flow.mjs`, `src/panel-step-views.mjs`, `index.html`, `styles.css`, `CLAUDE.md`, new `docs/history.md`, `docs/ux/side-panel-design-spec.md`, `CHANGELOG.md`, tests.

## Acceptance Criteria
- Home, Watchlist and New watch match the prototype at 360 and 420 px, light and dark.
- No visible text of the six-step design remains.
- Cart → Plan → Apply still works in the browser test after the old sections are gone.

## Tests
- `tests/panel-home.mjs`, `tests/watchlist-ui.mjs`, `tests/shock-emails.mjs`.
- `scripts/watchlist-entry-e2e.cjs`, `scripts/panel-e2e.cjs`, `scripts/panel-captures-e2e.cjs`.
- `bash tests/run-all.sh` and `node scripts/package-extension.mjs`.
