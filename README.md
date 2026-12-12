# Corgi Wars

A horror browser FPS: PvP plus waves of zombies on the Night Shift horror Corgi Cafe (default map) and the glossy London Corgi Cafe. Three.js and three-mesh-bvh on the client, an authoritative SpacetimeDB 2.10.2 module on the server, and a Node forge service that turns prompts into weapons and characters that every connected player sees.

## Setup

Needs Node 22.12 or newer (tested on 22 and 24), pnpm 11, and the SpacetimeDB CLI 2.10.2 on `PATH` or at `~/.local/bin/spacetime`. Keys are optional and live outside the repo in `${PW_ENV_DIR:-~/.config/prompt-wars}/forge.env` (`ANTHROPIC_API_KEY`, `FAL_KEY`).

```bash
pnpm install
pnpm exec playwright install chromium
```

`pnpm setup` runs both.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Starts a local SpacetimeDB, publishes the module, configures a fresh forge receipt key, starts the forge and the Vite client. `--mock` runs the forge mocked, `--clear` wipes the local database (needed after schema changes), `--host 0.0.0.0` listens on all interfaces |
| `pnpm check` | Guard, map and starter sync, typecheck, lint and unit tests |
| `pnpm e2e` | Phase 1 smoke: two headless players in PvP on both maps, hits, kills, respawn, scoreboard, a forged weapon |
| `pnpm e2e:phase2` | Three players plus a late joiner in one mixed match on the horror map, then a two-player glossy map smoke (details below) |
| `pnpm e2e:range` | Builds the client, serves the forge starter library in mock mode and fires every starter weapon in the weapon test range, checking each floating damage number against the shared hit formula and the predicted expected damage; moving rail target, measured TTK, dummy zombie. Output in `E2E_OUT/range` |
| `pnpm e2e:ui` | Every UI screen at four widths with overlap audits, plus live checks through the real game |
| `pnpm balance:sim` | Simulates TTK for every preset, starter and forge library weapon plus 3000 randomized forged weapons with perfect, 60% and 35% accuracy at 5, 10, 25 and 50 m, prints a table, writes JSON to `E2E_OUT/balance` and fails on any weapon outside its archetype envelope (`--seed`, `--count`) |
| `pnpm guard` | Fails on code comments, dates, date-like file names and secrets in tracked files, GLB JSON, binaries and image metadata |
| `pnpm maps:import <dir> <id>` | Imports a published map folder into `maps/<id>/` (optimise, occluders, nav grid, zombie spawns, checks) |
| `pnpm maps:build [id...]` | Re-optimises map GLBs, regenerates occluders and nav grids |
| `pnpm maps:nav [id...]` | Rebuilds only the zombie nav grid (`maps/<id>/nav.json`) and fills missing zombie spawns |
| `pnpm bindings` | Regenerates the SpacetimeDB client bindings |

Every e2e runs the forge fully mocked (no paid calls) unless `E2E_LIVE_FORGE=1`. `E2E_GL=gpu` launches Chromium with hardware GL (ANGLE Metal on macOS) instead of SwiftShader; reported fps are labelled with the GL mode. Output goes to `E2E_OUT` (defaults under `~/orchestra-hack-e2e/`).

## Playing

`pnpm dev` prints the URL. `/` is the Corgi Wars UI: landing with map and mode pickers, lobby, loadout, weapon forge, character forge, settings and the weapon test range (also at `/range.html`). `/harness.html` is the bare test harness used by the e2e suites (`?map=`, `?mode=pvp|zombies|mixed`, `?name=`, `?spawn=`, `?quality=low`, `?e2e=1`).

Modes: `mixed` (default, PvP plus zombie waves), `pvp`, `zombies` (co-op waves, no friendly fire). Each map and mode pair is one match.

Controls (rebindable in settings): click to capture the mouse, WASD move, Shift sprint (drains stamina, regenerates after a short delay), Space jump, Ctrl or C crouch, LMB fire, R reload, 1 and 2 switch primary and secondary weapon, Tab scoreboard, Esc pause.

Score: 100 per PvP kill, 25 per zombie (plus 10 for a headshot kill), 50 per cleared wave.

## Layout

| Path | What it is |
| --- | --- |
| `shared/` | Constants, weapon schema, balance table and envelope clamp, hit math, map manifest, nav grid and A*, zombie wave rules, stamina, forge protocol and receipts, starter weapons |
| `server/` | SpacetimeDB module: matches per map and mode, players, poses with history, server-side hitscan and projectiles, zombies (scheduled tick, A* on the nav grid, steering, waves), movement checks, weapon and character registries |
| `forge/` | Forge service: `bpy`, `kit`, `img3d-fal` and `primitives` generators, starter library, cache, cost log, signed receipts. See `forge/README.md` |
| `client/` | Vite client: UI (`src/ui`, see `client/UI.md`), game, map loader, prediction, remote players with forged weapons and characters, instanced zombie horde, weapon range |
| `maps/<id>/` | `map.glb`, `map.json` (spawns, zombie spawns, lighting, occluders), `nav.json`, `CREDITS.md` |
| `scripts/` | dev, e2e suites, guard, map import/build/nav, sync, balance sim, bindings |

## Zombies and movement

Each map carries a nav grid built offline from its collision mesh (0.5 m cells, multi-level, mutual edges only) and zombie spawn points in `map.json`. The server ticks zombies at 10 Hz: nearest-player targeting, A* with path smoothing, separation, melee with a cooldown, death and corpse cleanup. Waves scale count, health, speed and damage with the wave number and player count. Clients interpolate zombie snapshots and draw them as one instanced procedural horde.

Movement is predicted on the client and validated on the server: per-update speed and teleport checks, a wall sweep against the map occluders, a nav-floor flight limit, and a windowed speed check that tracks stamina (sprint) and crouch. Shots start at the server's eye position; hitscan rewinds players and zombies through their pose history.

## Forge and multiplayer sync

`bpy` is the default generator when Blender 4.2 is installed (`BLENDER_BIN`) and the `unshare` sandbox works: Claude writes a Blender script, Blender runs it headless with resource limits, and checks, renders and a judge drive revisions. It also makes characters. Without Blender, `kit` (Claude assembles CC0 kit parts) is the weapon default and `primitives` the fallback. `img3d-fal` (off unless `FORGE_IMG3D=fal`, needs `FAL_KEY`) uses fal Rodin Gen-2.5 fast for weapons and Hunyuan3D 3.1 Pro for characters, each with the other as fallback.

Forged assets are content-addressed (`/api/forge/assets/<id>.glb`). The forge signs each result with a per-run HMAC receipt bound to the player identity, asset, generator, stats and an expiry; the server verifies it before storing the weapon or character row. Every client renders other players' equipped weapons in hand and their worn characters, and late joiners load everything already forged. The starter set is the five Blender bake-off weapons plus the forge starter library (18 weapons, 5 characters), all seeded server-side with clamped stats.

What is mocked or off: `FORGE_MOCK=1` mocks every external call (starter GLBs for bpy and img3d, templates for kit when `FORGE_KIT_LIVE=0`); concept images need an OpenAI key (mock image otherwise); `img3d-fal` is off by default.

## Balance and weapon range

`shared/src/balance/` holds the stats table: nine archetypes (pistol, smg, rifle, heavy, shotgun, sniper, crossbow, launcher, energy) derived from the weapon class plus name keywords, each with reference stats, recoil and stance spread handling and a TTK envelope (perfect-aim body TTK against 100 HP at the reference range, ceilings at range, a DPS cap). Derived metrics (expected shot damage from the real spread and hit geometry, shots to kill, TTK at range against players and zombie waves, DPS) live next to it. `clampWeapon` fits every weapon into its envelope by trading damage against fire rate, so the server and the forge share one balance.

The weapon test range is `range.html`, also reached with `?range=1` on the game pages, `window.corgiRange.open()`, or the menu's Test range entry. It runs solo without a server: dummies at the 10, 25 and 50 m markers with head zones, moving rail targets, a dummy zombie with wave HP and speed, hit markers and damage numbers, a weapon rack with presets, starters, the forge library and locally kept forged weapons, and predicted against measured TTK and DPS. Keys: Q/E or 1-9 switch weapons, Z zombie wave, V zombie on or off, X reset targets, B back to the menu.

## Phase 2 end-to-end test

`pnpm e2e:phase2` builds and serves the client, publishes the module to a local SpacetimeDB, starts a mocked forge, then opens three browser contexts in one mixed match on the horror map and checks: every client sees the others move; sprint exceeds walk speed while stamina drains and then regenerates; jump rises; zombies spawn, render on every client and damage players (server rows and client HP); a zombie kill and a PvP kill register and show on every scoreboard; a weapon forged by player A renders in A's hand for B and C; tampered, missing and stolen receipts are rejected; a character forged by C renders for A and B; a late joiner sees all of it while its context records a 32 s webm; fps (avg and p5) per client stays above a floor; then a two-player smoke on the glossy map; no console errors anywhere. Screenshots, `phase2-video.webm`, `e2e.log` and `e2e.json` land in `~/orchestra-hack-e2e/phase2/`.

## Credits

See `CREDITS.md` (index) and the `CREDITS.md` in each map and asset folder: Poly Haven CC0 models, BlendKit CC0 and BlenderKit Royalty Free models, forge-generated weapons and characters.
