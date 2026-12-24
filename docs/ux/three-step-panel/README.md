# Building the three-step panel

`spec.md` says what to build, `prototypes/three-step-panel.html` shows it. Each prompt below is one Claude Code session and one pull request. After every one of them the extension works as a whole.

| Prompt | Result | Needs | Recommended model |
|---|---|---|---|
| `00-live-test.md` | We know whether Cardmarket accepts a scripted press | nothing | none, done by hand |
| `01-frame.md` | New look, three steps on top, old screens inside | website removal merged | Opus: saved plans must survive the new steps |
| `02-cart.md` | Cart screen | 01 | Sonnet: one clearly described screen |
| `03-plan.md` | Plan screen with the seller check | 02 | Opus: joins two steps and corrects two figures |
| `04-choices.md` | Price against shipments, Swap | 03 | Opus: works directly with the optimizer |
| `05-apply.md` | Apply screen, you still press Cardmarket's button | 03 | Opus: keeps cart and plan in step |
| `06-press.md` | KAIKATA presses the buttons | 05 and a good live test | Opus: changes the real cart |
| `07-finish.md` | Home, Watchlist, old code and texts removed | all others | Sonnet: cleanup by rules |

Rules for every prompt:
- Start from the latest `origin/main`, on the branch named in the prompt. Never push to main, merge or force-push. Open a draft pull request.
- Read `CLAUDE.md`, `spec.md` and the prototype first. Names and files in the prompts were checked against main `dc5084d`. If main has moved on, follow main and say so in the pull request.
- Panel only. No framework, no build step, no new permission. Modules under 800 lines, no import cycles, one `?v=` tag per module across `src/`, nothing new in `app.mjs`.
- Text from pages goes in through `textContent`. No request without the user's press.
- No real seller names or data anywhere; use the fixtures.
- Change an existing assertion only if the spec changes what it checks, and list each one in the pull request.
- Add new test files to `TEST_FILES` in `tests/run-all.sh`. Run `bash tests/run-all.sh` once at the end; while fixing, rerun only what failed.
- Attach screenshots at 360 and 420 px, light and dark, next to the same prototype screen.
- Update the status in `CLAUDE.md` in at most five lines and replace what is no longer true.
