# Corgi Arena (orchestra-hack)

A fast browser PvP FPS on two Corgi Cafe maps, rewritten from the Prompt Wars engine. Three.js and three-mesh-bvh on the client, an authoritative SpacetimeDB 2.10.2 module on the server, and a Node forge service that generates weapons from prompts through pluggable generators.

## Setup

Needs Node 22.12 or newer (tested on 22 and 24), pnpm 11, and the SpacetimeDB CLI 2.10.2 on `PATH` or at `~/.local/bin/spacetime`.

```bash
pnpm install
pnpm exec playwright install chromium
```

`pnpm setup` runs both.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Starts a local SpacetimeDB (port 3000 or a free one, data in `.cache/spacetime`), publishes the module, starts the forge and the Vite client. Ctrl+C stops all of it. `pnpm dev --mock` runs the forge in mock mode, `pnpm dev --clear` wipes the local database, `pnpm dev --host 0.0.0.0` listens on all interfaces |
| `pnpm check` | Guard, map sync, typecheck, lint and unit tests |
| `pnpm e2e` | Full end-to-end run with two headless Chromium players on both maps plus a forged weapon. Output goes to `E2E_OUT` (default `~/orchestra-hack-e2e`) |
| `pnpm e2e:range` | Builds the client, serves the forge starter library in mock mode and fires every starter weapon in the weapon test range, checking each floating damage number against the shared hit formula and the predicted expected damage. Screenshots and `e2e-range.json` go to `E2E_OUT/range` |
| `pnpm balance:sim` | Simulates TTK for every preset, starter and forge library weapon plus 3000 randomized forged weapons with perfect, 60% and 35% accuracy at 5, 10, 25 and 50 m, prints a table, writes JSON to `E2E_OUT/balance` and fails on any weapon outside its archetype envelope (`--seed`, `--count`) |
| `pnpm guard` | Fails on any code comment, date, date-like file name, or secret in tracked files, including the JSON chunk of every GLB |
| `pnpm maps:import <dir> <id>` | Imports a published map folder (one GLB plus CREDITS) into `maps/<id>/` |
| `pnpm maps:build [id...]` | Re-optimises map GLBs and regenerates occluders |
| `pnpm bindings` | Regenerates the SpacetimeDB client bindings into `client/src/bindings/` with comments stripped |

The game opens at the URL `pnpm dev` prints. Query parameters: `?map=<id>` joins a map directly, `?name=`, `?spawn=<index>`, `?quality=low` (no post effects), `?scale=0.5` (fixed render scale), `?stdb=ws://host:port&db=name`, `?e2e=1` (test hook).

Controls: click to lock the mouse, WASD, Shift sprint, C or Ctrl crouch, Space jump, LMB fire, R reload, Tab scoreboard, B back to the menu.

## Layout

| Path | What it is |
| --- | --- |
| `shared/` | Constants, weapon schema and `clampWeapon` balance, hit math (ray vs sphere, capsule and box, falloff, headshots, spread, pose rewind), map manifest schema and validator, forge protocol, starter weapons |
| `server/` | SpacetimeDB module: matches per map, players, poses with history for lag compensation, server-side hitscan and projectiles, LOS against map occluders, health, kills, respawn timers, weapon registry |
| `forge/` | Weapon forge service with the `kit`, `bpy`, `img3d-fal` and `primitives` generators, disk prompt cache and JSONL cost log. See `forge/README.md` |
| `client/` | Vite client: map loader, BVH capsule controller, prediction and reconciliation, remote interpolation, weapons, HUD, map picker, forge panel, test hook |
| `maps/<id>/` | Drop-in map folders: `map.glb`, `map.json`, `CREDITS.md`. `maps/index.json` sets the default map and order |
| `scripts/` | `dev.mjs`, `e2e.mjs`, `guard.mjs`, map import and build, map sync, bindings |

## Maps

`corgi-horror` is the default map, `corgi-cafe` the second. A map is a folder with one GLB and a manifest (`map.json`): spawns, collision rules, teleports, lighting and lightmap decoding, fog, post effects, bounds, kill-Z, server occluders and optional BlendKit dressing references. Swapping in an upgraded map is a file copy plus a manifest edit; `pnpm maps:import` does both from a published folder, keeps the manifest, regenerates occluders and re-checks spawns:

```bash
pnpm maps:import ~/inbox/maps/corgi-horror corgi-horror
pnpm maps:import ~/inbox/maps/corgi-fmv corgi-cafe
```

The server reads map data from a generated, gitignored `server/src/maps.gen.ts` that `pnpm dev`, `pnpm check` and `pnpm e2e` refresh from the manifests. GLBs are meshopt-compressed (decoded with `MeshoptDecoder` in the client). KTX2 is skipped because it needs the `toktx` tool.

## Networking

Movement is predicted on the client and validated on the server (speed, bounds, kill-Z, teleport volumes). A rejected move bumps a correction counter; the client snaps to the server pose and replays its unacknowledged inputs. Remote players render about 100 ms behind with interpolation. Shots send only origin, direction and view delay: the server recomputes hitscan against pose history rewound by up to 300 ms, checks line of sight against the map occluders, applies falloff and headshot damage with stats re-clamped from its own weapon table, and runs projectiles in a scheduled reducer. Generated weapon stats are always clamped server-side.

## Forge and weapons

`bpy` is the default generator when Blender 4.2 is installed (`BLENDER_BIN`): Claude (`claude-opus-5-5`) writes a Blender script against the forge kit, Blender runs it headless in a sandbox, bakes one atlas and exports a GLB, and automatic checks, renders and a cheap judge drive up to two revision rounds. It also makes cosmetic player characters (`POST /api/forge/character`). Without Blender, `kit` is the default: Claude assembles weapons from a CC0 part kit, then an automatic fit check verifies attachment, grip and muzzle placement, bounds, scale and triangle budget, and floating parts are snapped to their nearest parent. It runs live when `ANTHROPIC_API_KEY` is in `${PW_ENV_DIR:-~/.config/prompt-wars}/forge.env`, otherwise from templates. Kit part meshes come from `KIT_DIR` when set, otherwise proxy geometry is built from each part's manifest bounds. `primitives` is the always-available fallback.

Generator interface (`forge/src/types.ts`):

```ts
export interface WeaponGenerator {
  id: GeneratorId;
  concept: 'required' | 'optional' | 'none';
  kinds?: readonly ('weapon' | 'character')[];
  status(env: ForgeEnv, mock: boolean, kind?: 'weapon' | 'character'): GeneratorStatus;
  generate(prompt: string, ctx: GeneratorContext): Promise<GeneratedWeapon>;
}
```

A generator returns a GLB (origin at the grip, muzzle toward -Z, under 10k triangles, flat materials or one baked atlas, possibly meshopt-compressed), raw stats that the shared balance code clamps, attach points and an optional fit report.

What is mocked or off:

- `img3d-fal` is off unless `FORGE_IMG3D=fal`. Its default model is fal Hyper3D Rodin Gen-2.5 fast through the bake-off's `falMesh` module; it needs `FAL_KEY` in forge.env and a concept image; tests use a mock transport.
- Concept images need an OpenAI key in forge.env. Without one the concept step is skipped (mock image in mock mode).
- `bpy` is live with `BLENDER_BIN` and `ANTHROPIC_API_KEY`; under `FORGE_MOCK=1` it returns starter-library GLBs instantly. Details in `forge/README.md`.
- `FORGE_MOCK=1` mocks every external call (the kit generator still goes live when a key exists unless `FORGE_KIT_LIVE=0`).

Starter weapons: three presets plus the five Blender weapons (`client/public/weapons/`), seeded by the server with clamped stats. The forge also serves a larger starter library (18 weapons, 5 characters) at `GET /api/forge/starter`.

## Balance and weapon range

`shared/src/balance/` holds the stats table: nine archetypes (pistol, smg, rifle, heavy, shotgun, sniper, crossbow, launcher, energy) derived from the weapon class plus name keywords, each with reference stats, recoil and stance spread handling and a TTK envelope (perfect-aim body TTK against 100 HP at the reference range, ceilings at range, a DPS cap). Derived metrics (expected shot damage from the real spread and hit geometry, shots to kill, TTK at range against players and zombie waves, DPS) live next to it. `clampWeapon` fits every weapon into its envelope by trading damage against fire rate, so the server and the forge share one balance.

The weapon test range is `range.html`, also reached with `?range=1` on the game pages, `window.corgiRange.open()`, or the menu's Test range entry. It runs solo without a server: dummies at the 10, 25 and 50 m markers with head zones, moving rail targets, a dummy zombie with wave HP and speed, hit markers and damage numbers, a weapon rack with presets, starters, the forge library and locally kept forged weapons, and predicted against measured TTK and DPS. Keys: Q/E or 1-9 switch weapons, Z zombie wave, V zombie on or off, X reset targets, B back to the menu.

## End-to-end test

`pnpm e2e` starts a local SpacetimeDB on a free port, publishes the module, starts the forge in mock mode, builds and serves the production client, then drives two headless Chromium players through each map: join, move (checked on both clients and the server), shoot until a server-registered hit and kill, respawn, scoreboard on both clients. It then forges a weapon with the kit generator, equips it (GLB loaded, server-clamped stats applied) and checks the server registered its damage. It fails on any console error, records fps and frame times per map and player, and writes screenshots, `e2e.log` and `e2e.json` to `E2E_OUT`.

## What changed from Prompt Wars

Dropped: Closet and outfits, the TAURON arena map, melee, elements and damage over time, health packs, the video pipeline, deploy scripts and Maincloud publishing, telemetry and crash logs, touch and gamepad input, the profanity filter, load tests, procedural music, the Rapier physics dependency.

Rewritten: the shared balance (one `clampWeapon` with class bounds and a DPS budget), hit validation (server-side hitscan with rewind and occluder LOS instead of client-reported hits), the SpacetimeDB module (matches per map, projectiles, scheduled respawns), the client (manifest-driven map loader with baked lightmaps, BVH capsule collision ported from the corgi pages, fixed-step prediction with reconciliation), the forge (generator interface with kit as default, fit check and snap, disk cache, cost log) and the map pipeline (drop-in folders, import script, occluder generation).
