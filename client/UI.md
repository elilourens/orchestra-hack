# Corgi Wars UI

All UI code lives in `client/src/ui/`. It is plain TypeScript and CSS (no framework), built from native platform pieces: `<dialog>` with `showModal()` for modals and drawers, `popover` for toasts, and `inert` while a map loads.

## Entry points

| Page | Entry | What it runs |
| --- | --- | --- |
| `client/ui.html` | `src/ui/standalone.ts` | UI shell on the mock bridge and a simulated game. With `?bridge=stdb&host=ws://127.0.0.1:<port>&db=<name>` the bridge talks to a live SpacetimeDB. |
| `client/play.html` | `src/ui/integrated/entry.ts` | The real game (`Game`, `Net`) driven by the new UI through `IntegratedGame` and a `StdbBridge` that shares the game's connection. The game's own `Hud` is mounted into a hidden element. |
| `client/index.html` | `src/main.ts` | The integrator's game client with its own landing and HUD, unchanged. |

`standalone.ts` query parameters: `screen=<id>` opens a screen, `fail=1` fails the first connect, `forge=0` skips the forge service and uses the built-in mock forge, `forgeStep=<ms>` sets how long each mock forge stage takes (default 160), `autoplay=0` stops the simulated match from ticking, `bg=0` turns off the live map backdrop behind the menus, `load=<ms>` slows down map entry, `latency=<ms>` sets the mock bridge delay.

## Interfaces

Everything the UI needs goes through two typed interfaces, so gameplay and server changes touch one adapter instead of the screens.

- `UiBridge` (`bridge/types.ts`): connection state, name, players online, match list, room, inventory, loadout, forge (weapon and character), prompt cache, end-of-match result. Implementations:
  - `MockBridge` (`bridge/mock.ts`): in memory; forges through the forge service when `/api/forge/health` answers and falls back to a local mock otherwise.
  - `StdbBridge` (`bridge/stdb.ts`): live against the current server module for connection, name, online count, matches, join and leave, weapons, primary slot, keeping forged weapons and prompt cache lookups. Everything the server lacks is delegated to an internal `MockBridge`; `caps` says which parts are live.
- `GameHost` (`game/types.ts`): the game pushes `hud` (a `Signal<HudState>`), `scoreboard` and one-off `events` (`hit`, `damage`, `kill`, `death`, `respawn`, `matchEnd`, `wave`, `pointerLock`); the UI calls `start`, `stop`, `setPaused`, `respawn` and `applySettings`, and can listen to the game's effects through the optional `onVfx(type, cb)` (the HUD tints its hitmarker by the equipped weapon's element). Implementations: `MockGame` (`game/mockGame.ts`) and `IntegratedGame` (`integrated/gameHost.ts`), which polls the real `Game` and `Net` once per frame and only publishes a new HUD state when something changed.

`mountUi(host, { bridge, game })` in `app.ts` mounts everything and returns the `UiContext`. `window.__pw.ui` exposes `screen()`, `go(id)`, `openSettings()`, `ctx` and `hudPerf`; `window.__pw.mock` (standalone) and `window.__pw.integrated` (play.html) expose the bridge and game.

## Screens

Landing (a live three.js map backdrop from `three/menuScene.ts`, a giant title, one hero Play button, numbered act tiles for map, mode and menu, name, test range, settings, players online), Lobby (match list with filters, quick play, create match), Room (members, ready, start, leave), Forge (one screen for weapons and characters: a weapon or character toggle, one prompt and one Forge button, with ideas and the generator choice behind More options; staged progress from the real forge stream, concept, upload, queue, printing, download, optimise, done, with the concept sketch shown as soon as it is painted and a scan-line reveal when the model arrives; cancel; 3D preview with orbit and turntable; stats against class bounds or the fixed hitbox; Equip or Forge another, then a done card; prompt cache hits), Loadout (equipped slots, weapons and characters grid with search and filters, details drawer, equip), Settings dialog (controls, graphics presets, Reduce effects (also written to `corgiwars.vfx` and sent to the game with `setVfxOptions`), audio, rebindable keys, reduced motion; persisted in `localStorage` as `corgiwars.settings` and `corgiwars.keybinds`), in game: HUD (condensed figures for health, ammo and wave), scoreboard (hold the scoreboard key), pause (Esc; a hero Resume button with the Esc key, numbered tiles for Settings, Loadout, Scores and Leave, a note that the match keeps running, and the forge panel beside them; a forged weapon raises a HUD toast with Equip now), death screen, end-of-match screen, and the error screen plus the disconnect banner (both `role=alert` with Retry). Every interactive control has a `data-testid`.

## Design rules

Tokens are in `styles/tokens.css`: spacing on a 4 px grid (`--s1` 4, `--s2` 8, `--s3` 16, `--s4` 24, `--s5` 40), concentric radii (`--r-panel`, `--r-region`, `--r-control` derived from the outer radius minus border and padding, never below half), motion tokens (`--t1` 120 ms, `--t2` 180 ms, `--t3` 260 ms). Related controls share a tinted region (`region()` in `components/kit.ts`). Motion is off when `data-motion="reduce"` is set on the UI root (from the setting or the OS). The HUD batches all DOM writes into one animation frame and skips unchanged values; `pnpm e2e:ui` checks that a flush stays under 0.5 ms.

## Type and components

Body text uses Schibsted Grotesk (`--font-body`); titles, tiles and HUD figures use the condensed Big Shoulders Display (`--font-cond`, `--font-hud`), with tabular figures in the HUD. Keycaps stay in the body face so 1 and I read apart. Both fonts are self-hosted in `src/ui/fonts/` with their OFL licences.

`components/vault.ts` and `styles/vault.css` hold the components ported from Ash's Design Vault (credited in `CREDITS.md`): `ctaButton` (ledgerline arrow button, `size: 'hero'` for Play, Resume, Respawn and Play again), `actAction` and `actGroup` (dozen act tiles, numbered 01 to 06), `promptChips` (quanta chips, test ids `<testid>-1` onward), `kicker` (numbered eyebrow), `note` (act note), `faceCount` (soiree face stack) and `fitFigure` (shrinks a tile figure to fit). The tabs (`ui-tabs`, shiru underline) and the switch (`ui-switch`, plotline) live in `styles/components.css`; their spring timing is capped at 0.3 s.

## Tests

- `pnpm e2e:ui` starts the forge service in mock mode with no keys (it refuses to run if any generator reports live mode), Vite, and, when the `spacetime` CLI is installed, a local SpacetimeDB with the server module published. It then walks every screen, runs the overlap audit (`e2e-ui/audit.ts`, ported from the reference audit) at 375, 768, 1280 and 1920 px, and writes screenshots to `~/orchestra-hack-e2e/ui/` (`UI_SHOTS_DIR` overrides). Extra arguments go to Playwright, for example `pnpm e2e:ui -g forge`. `E2E_UI_LIVE=0` skips the live SpacetimeDB part.
- Unit tests for settings parsing, forge stats, forge job state, forge stage mapping, HUD helpers and row mapping are in `client/test/`.

`components/forge-progress.ts` exports `ForgeProgress` (segmented stage bar with a time-estimated fill) and `HoloFrame` (concept image and scan-line reveal); the forge screen and the pause-menu forge both use them.
