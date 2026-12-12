# Corgi Wars forge

The forge turns a text prompt into a game-ready weapon (GLB plus clamped stats) or a cosmetic player character. It runs as a small HTTP service (`pnpm --filter @oh/forge start`, default `http://127.0.0.1:8787`).

## Generators

| id | default | what it does |
| --- | --- | --- |
| `bpy` | yes, when `BLENDER_BIN` is set and executable | Claude writes a Blender (bpy) script against the kit in `forge/bpy/kit.py`; Blender runs it headless, bakes one atlas material and exports a GLB. Weapons and characters. |
| `kit` | fallback when Blender is missing | Claude assembles parts from the kit manifest (JSON), or a deterministic template without a key. Weapons only. |
| `img3d-fal` | off (`FORGE_IMG3D=fal` enables it) | concept image to fal image-to-3D (trellis2 default; trellis, hunyuan, tripo), decimated into the 5k-10k budget. Weapons only. |
| `primitives` | last resort | procedural boxes and cylinders from prompt keywords. Weapons and characters. Always available. |

The fallback chain is `requested -> bpy -> kit -> primitives` (`FORGE_FALLBACK_CHAIN`), skipping generators that are unavailable or cannot make the requested kind. `FORGE_GENERATOR` and `FORGE_CHARACTER_GENERATOR` force a default.

## Blender

Blender **4.2.23 LTS** (official Linux x64 tarball, headless, no GUI) is unpacked under `~/opt/blender-4.2.23-linux-x64/`. Point the forge at it with:

```
export BLENDER_BIN="$HOME/opt/blender-4.2.23-linux-x64/blender"
```

`FORGE_BLENDER_BIN` overrides `BLENDER_BIN`. Without either, `bpy` reports `off` and the forge defaults to `kit`.

## The bpy loop

1. Optional concept image (`FORGE_CONCEPT_PROVIDER`, mock in tests). Off when no image key is configured.
2. Round 0: `FORGE_BPY_MODEL` (default `claude-opus-5-5`, effort `FORGE_BPY_EFFORT=high`) writes a script plus a small stats JSON block. The system prompt carries the kit API from `forge/bpy/kit-api.txt`.
3. The script is screened (allowed imports only, no file, process, network or dunder access), written into a fresh temp directory and run by `forge/bpy/driver.py` in Blender with a timeout (`FORGE_BPY_TIMEOUT_MS`). The driver executes the script with guarded builtins, joins every mesh, decimates over budget, UV-unwraps, bakes colour, roughness/metal and emission into one atlas and exports a GLB. Blender tracebacks go back to the model for up to `FORGE_BPY_FIXES=2` fixes.
4. Post-processing (`src/bpy/post.ts`): grip at the origin, muzzle toward -Z, length clamped to the weapon class range, characters stood on the ground at the hitbox height; metadata stripped; meshopt compression.
5. Automatic checks (`src/bpy/checks.ts`): loads in three.js (`GLTFLoader` with the meshopt decoder), 2k-8k triangles (characters under 10k), exactly one material with a baked atlas, bounds, grip and muzzle sockets, at most 1.5 MB, no date-like metadata.
6. Renders from 4 angles (`forge/bpy/render.py`) and a cheap judge (`FORGE_BPY_JUDGE_MODEL`, default `claude-haiku-4-5`).
7. Up to `FORGE_BPY_ROUNDS=2` revision rounds when a check fails or the judge scores under `FORGE_BPY_JUDGE_MIN=7`. A per-job budget (`FORGE_BPY_JOB_BUDGET_USD=3`) stops revisions early.

LLM calls stream, retry with exponential backoff on 429/5xx/connection drops (`FORGE_BPY_RETRIES=4`, `FORGE_BPY_BACKOFF_MS`) and share a concurrency cap (`FORGE_BPY_LLM_CONC=4`). Blender runs share `FORGE_BPY_BLENDERS=2` slots.

Progress streams as NDJSON status events with a `stage` field (`accepted`, `cache`, `concept`, `script`, `blender`, `checks`, `render`, `judge`, `revise`, `optimize`, `fallback`, `done`).

### Sandbox

Blender runs with a scrubbed environment (no keys), `HOME` and `TMPDIR` set to the job directory, and, when user namespaces are available, under `unshare -rmn`: no network, and every home entry that Blender does not need (including `~/.config`) is hidden behind an empty tmpfs. `FORGE_BPY_SANDBOX=none` disables the namespace layer.

## Cache, costs, mock

- Results are cached by a hash of the normalised prompt, generator, mode, concept flag, kind and generator variant (model, rounds, judge) under `FORGE_CACHE_DIR`.
- Every paid call is appended to a JSONL cost log outside the repo (`FORGE_COST_LOG`, default `~/.local/state/corgi-forge/cost.jsonl`). `FORGE_SPEND_CAP_USD` makes `bpy` refuse new live jobs once the logged spend reaches the cap.
- `FORGE_MOCK=1` makes `bpy` return a starter-library GLB instantly (best keyword match), which is what tests and e2e use.

## HTTP API

- `GET /api/forge/health`: generator status, `defaultGenerator`, `defaultCharacterGenerator`.
- `POST /api/forge/generate[?stream=1]` with `{prompt, generator?, concept?, noCache?}`: a `GenerateResult`.
- `POST /api/forge/character[?stream=1]` with `{prompt, generator?, noCache?}`: a `CharacterResult` (cosmetic mesh, fixed `CHARACTER_HITBOX`, sockets `head` and `hand_r`).
- `GET /api/forge/assets/<id>.glb|json`: generated assets.
- `GET /api/forge/starter`: the starter library index; `GET /api/forge/starter/weapons/<slug>.glb`, `/api/forge/starter/characters/<slug>.glb`.

## Asset conventions

Weapons: metres, grip at the origin, muzzle toward -Z, +Y up; node extras `{grip, muzzle}`. Characters: feet on y = 0, facing -Z, about 1.77 m tall; node extras `{sockets, height}`. All forge GLBs may use `EXT_meshopt_compression` and `KHR_mesh_quantization`, so loaders need `GLTFLoader.setMeshoptDecoder(MeshoptDecoder)`.

## Starter library

`forge/starter/weapons/` and `forge/starter/characters/` hold `<slug>.glb` plus `<slug>.json` (prompt, stats, attach or sockets, credit). Credits and licences: `forge/starter/CREDITS.md`. `node forge/scripts/starter-import.ts --spec <file>` imports and optimises external GLBs; `node forge/scripts/starter-generate.ts --spec <file>` generates new ones with the live pipeline.
