# Corgi Wars UI

All UI code lives in `client/src/ui/`. It is plain TypeScript and CSS (no framework), built from native platform pieces: `<dialog>` with `showModal()` for modals and drawers, `popover` for toasts, and `inert` while a map loads.

## Entry points

| Page | Entry | What it runs |
| --- | --- | --- |
| `client/ui.html` | `src/ui/standalone.ts` | UI shell on the mock bridge and a simulated game. With `?bridge=stdb&host=ws://127.0.0.1:<port>&db=<name>` the bridge talks to a live SpacetimeDB. |
| `client/play.html` | `src/ui/integrated/entry.ts` | The real game (`Game`, `Net`) driven by the new UI through `IntegratedGame` and a `StdbBridge` that shares the game's connection. The game's own `Hud` is mounted into a hidden element. |
| `client/index.html` | `src/main.ts` | The integrator's game client with its own landing and HUD, unchanged. |

`standalone.ts` query parameters: `screen=<id>` opens a screen, `fail=1` fails the first connect, `forge=0` skips the forge service and uses the built-in mock forge, `autoplay=0` stops the simulated match from ticking, `load=<ms>` slows down map entry, `latency=<ms>` sets the mock bridge delay.

## Interfaces

Everything the UI needs goes through two typed interfaces, so gameplay and server changes touch one adapter instead of the screens.

- `UiBridge` (`bridge/types.ts`): connection state, name, players online, match list, room, inventory, loadout, forge (weapon and character), prompt cache, end-of-match result. Implementations:
  - `MockBridge` (`bridge/mock.ts`): in memory; forges through the forge service when `/api/forge/health` answers and falls back to a local mock otherwise.
  - `StdbBridge` (`bridge/stdb.ts`): live against the current server module for connection, name, online count, matches, join and leave, weapons, primary slot, keeping forged weapons and prompt cache lookups. Everything the server lacks is delegated to an internal `MockBridge`; `caps` says which parts are live.
- `GameHost` (`game/types.ts`): the game pushes `hud` (a `Signal<HudState>`), `scoreboard` and one-off `events` (`hit`, `damage`, `kill`, `death`, `respawn`, `matchEnd`, `wave`, `pointerLock`); the UI calls `start`, `stop`, `setPaused`, `respawn` and `applySettings`. Implementations: `MockGame` (`game/mockGame.ts`) and `IntegratedGame` (`integrated/gameHost.ts`), which polls the real `Game` and `Net` once per frame and only publishes a new HUD state when something changed.

`mountUi(host, { bridge, game })` in `app.ts` mounts everything and returns the `UiContext`. `window.__pw.ui` exposes `screen()`, `go(id)`, `openSettings()`, `ctx` and `hudPerf`; `window.__pw.mock` (standalone) and `window.__pw.integrated` (play.html) expose the bridge and game.

## Screens

Landing (map, mode, name, play, test range, settings, players online), Lobby (match list with filters, quick play, create match), Room (members, ready, start, leave), Weapon forge (prompt, suggestions, generator choice, streaming stages, cancel, 3D preview with orbit and turntable, stats against class bounds, keep, reprompt, discard, prompt cache hits), Character forge (prompt, preview with the fixed hitbox, keep, equip), Loadout (equipped slots, weapons and characters grid with search and filters, details drawer, equip), Settings dialog (controls, graphics presets, audio, rebindable keys, reduced motion; persisted in `localStorage` as `corgiwars.settings` and `corgiwars.keybinds`), in game: HUD, scoreboard (hold the scoreboard key), pause (Esc), death screen, end-of-match screen, and the error screen plus the disconnect banner (both `role=alert` with Retry). Every interactive control has a `data-testid`.

## Design rules

Tokens are in `styles/tokens.css`: spacing on a 4 px grid (`--s1` 4, `--s2` 8, `--s3` 16, `--s4` 24, `--s5` 40), concentric radii (`--r-panel`, `--r-region`, `--r-control` derived from the outer radius minus border and padding, never below half), motion tokens (`--t1` 120 ms, `--t2` 180 ms, `--t3` 260 ms). Related controls share a tinted region (`region()` in `components/kit.ts`). Motion is off when `data-motion="reduce"` is set on the UI root (from the setting or the OS). The HUD batches all DOM writes into one animation frame and skips unchanged values; `pnpm e2e:ui` checks that a flush stays under 0.5 ms.

## Tests

- `pnpm e2e:ui` starts the forge service in mock mode with no keys (it refuses to run if any generator reports live mode), Vite, and, when the `spacetime` CLI is installed, a local SpacetimeDB with the server module published. It then walks every screen, runs the overlap audit (`e2e-ui/audit.ts`, ported from the reference audit) at 375, 768, 1280 and 1920 px, and writes screenshots to `~/orchestra-hack-e2e/ui/` (`UI_SHOTS_DIR` overrides). Extra arguments go to Playwright, for example `pnpm e2e:ui -g forge`. `E2E_UI_LIVE=0` skips the live SpacetimeDB part.
- Unit tests for settings parsing, forge stats, HUD helpers and row mapping are in `client/test/`.
