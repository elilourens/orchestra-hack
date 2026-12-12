# @oh/forge

The weapon forge. It turns a text prompt into a weapon GLB plus clamped `WeaponStats`, and serves both over HTTP to the game server and client.

## Run

```sh
node forge/src/main.ts
FORGE_MOCK=1 FORGE_KIT_LIVE=0 node forge/src/main.ts
pnpm --filter @oh/forge start
pnpm --filter @oh/forge typecheck
npx vitest run forge
```

Needs Node 22.12+ (plain type stripping, so no build step). On startup it logs one line listing the default and each generator's mode, for example `default=bpy, bpy=live, kit=live, img3d-fal=off, primitives=mock, concept=off`. Key values are never logged. SIGINT and SIGTERM shut it down cleanly.

## Keys

Keys come only from `${PW_ENV_DIR:-~/.config/prompt-wars}/forge.env` (`KEY=value` lines). They are never read from the process environment, and never logged or written anywhere.

| Key | Used by |
| --- | --- |
| `ANTHROPIC_API_KEY` | `bpy` script writing and judge, `kit` live assembly |
| `FAL_KEY` | `img3d-fal` live path (only when `FORGE_IMG3D=fal`) |
| `OPENAI_API_KEY` | concept images (without it the concept step is skipped) |

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `PW_ENV_DIR` | `~/.config/prompt-wars` | directory holding `forge.env` |
| `FORGE_HOST` / `FORGE_PORT` | `127.0.0.1` / `8787` | listen address |
| `FORGE_MOCK` | `0` | `1` = deterministic mock generators and mock concept image |
| `FORGE_GENERATOR` | `bpy` when Blender is found, else `kit` | default weapon generator when a request names none |
| `FORGE_CHARACTER_GENERATOR` | `bpy` when available, else `primitives` | default character generator |
| `FORGE_FALLBACK_CHAIN` | `bpy,kit,primitives` | tried in order after the requested generator; `primitives` is always last |
| `FORGE_KIT_LIVE` | `auto` | `auto`: kit is live whenever `ANTHROPIC_API_KEY` exists, even under `FORGE_MOCK=1`; `1`: same, explicitly; `0`: always the template mock |
| `FORGE_KIT_MODEL` | `claude-opus-5-5` | kit model |
| `FORGE_KIT_EFFORT` | `medium` | `low`, `medium`, `high`, `xhigh`, `max` |
| `FORGE_KIT_MAX_TOKENS` | `32000` | kit reply cap |
| `FORGE_TIMEOUT_MS` | `90000` | kit request timeout |
| `FORGE_ANTHROPIC_BASE_URL` | `https://api.anthropic.com` | Messages API base URL |
| `FORGE_KIT_MANIFEST` | `forge/kit/manifest.json` | kit part catalogue |
| `KIT_DIR` (or `FORGE_KIT_DIR`) | unset | folder of real part GLBs (manifest `file` paths); missing parts become bbox proxies |
| `BLENDER_BIN` (or `FORGE_BLENDER_BIN`) | unset | Blender 4.2 executable; enables `bpy` live and makes it the default |
| `FORGE_BPY` | `auto` | `off` disables `bpy` |
| `FORGE_BPY_MODEL` | `claude-opus-5-5` | script-writing model |
| `FORGE_BPY_EFFORT` / `FORGE_BPY_MAX_TOKENS` | `high` / `32000` | script call settings |
| `FORGE_BPY_ROUNDS` / `FORGE_BPY_FIXES` | `2` / `2` | revision rounds, traceback fixes per round |
| `FORGE_BPY_JUDGE` / `FORGE_BPY_JUDGE_MODEL` / `FORGE_BPY_JUDGE_MIN` | `1` / `claude-haiku-4-5` / `7` | cheap render judge and its revise threshold |
| `FORGE_BPY_JOB_BUDGET_USD` | `3` | per-job Anthropic budget; stops revisions |
| `FORGE_BPY_TIMEOUT_MS` | `300000` | Blender timeout per run |
| `FORGE_BPY_LLM_TIMEOUT_MS` / `FORGE_BPY_RETRIES` / `FORGE_BPY_BACKOFF_MS` / `FORGE_BPY_LLM_CONC` | `600000` / `4` / `4000` / `4` | streaming call timeout, retries with exponential backoff, concurrency cap |
| `FORGE_BPY_BLENDERS` / `FORGE_BPY_THREADS` | `2` / `4` | concurrent Blender runs, threads each |
| `FORGE_BPY_RENDER_SIZE` / `FORGE_BPY_RENDER_SAMPLES` | `384` / `24` | judge render settings |
| `FORGE_BPY_SANDBOX` / `FORGE_BPY_WORKDIR` / `FORGE_BPY_KEEP` | `auto` / `$TMPDIR/forge-bpy` / `0` | namespace sandbox, job dirs, keep job dirs |
| `FORGE_SPEND_CAP_USD` | unset | `bpy` refuses live jobs once the cost log reaches this |
| `FORGE_IMG3D` | `off` | `fal` turns on `img3d-fal`; any other value keeps it off |
| `FORGE_IMG3D_MODEL` | `rodin-fast` | falMesh aliases (`rodin-fast`, `hunyuan-pro`, `lowpoly`, `meshy`), legacy aliases (`trellis`, `trellis2`, `hunyuan`, `hunyuan-rapid`, `tripo`, `tripo-p1`) or a full fal endpoint id |
| `FORGE_IMG3D_TRIS` | `8000` | decimation target, clamped to 5000..10000 |
| `FORGE_IMG3D_TIMEOUT_MS` / `FORGE_IMG3D_POLL_MS` | `240000` / `2000` | fal queue timeout and poll interval |
| `FORGE_IMG3D_RETRIES` | `1` | resubmits on retryable fal errors (0..3) |
| `FORGE_FAL_QUEUE_URL` / `FORGE_FAL_REST_URL` | `https://queue.fal.run` / `https://rest.fal.ai` | fal queue and storage hosts |
| `FORGE_FAL_UPLOAD` | `1` | upload the concept to fal storage; `0` sends it inline as a data URI |
| `FORGE_CONCEPT_PROVIDER` | auto | `off`, `mock`, or unset (OpenAI when its key exists; mock under `FORGE_MOCK=1`) |
| `FORGE_CONCEPT_DEFAULT` | `1` | whether requests use a concept image by default |
| `FORGE_CONCEPT_MODEL` / `_MODE` / `_SIZE` / `_QUALITY` / `_FORMAT` | `gpt-image-2.6-flare` / `hero` / `1024x1024` / `low` / `jpeg` | OpenAI concept image settings |
| `FORGE_CONCEPT_TIMEOUT_MS` | `60000` | concept request timeout |
| `FORGE_CONCEPT_MOCK_SIZE` | `96` | edge length of the generated mock concept PNG |
| `FORGE_OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI base URL |
| `FORGE_CACHE_DIR` | `forge/.forge-cache` | prompt-hash cache and assets (gitignored) |
| `FORGE_COST_LOG` | `~/.local/state/corgi-forge/cost.jsonl` | JSONL cost log, outside the repo |
| `FORGE_RATE_LIMIT` / `FORGE_ASSET_RATE_LIMIT` | `60` / `1200` | requests per minute per IP for generate / assets |
| `FORGE_MAX_BODY` | `16384` | request body cap in bytes |

## HTTP API

All routes are under `/api/forge`. CORS is allowed for `http://localhost`, `127.0.0.1` and `[::1]` origins on any port.

| Route | Result |
| --- | --- |
| `GET /api/forge/health` | `ForgeHealth`: `{ ok, mock, defaultGenerator, generators: GeneratorStatus[] }` |
| `POST /api/forge/generate` | body `GenerateRequest` `{ prompt (1..400 chars), generator?, concept?, noCache? }`, returns `GenerateResult` |
| `POST /api/forge/generate?stream=1` | NDJSON, one `ForgeEvent` per line: `status` events, then one `done` (with the result) or `error` |
| `GET /api/forge/assets/<id>.glb` | the weapon GLB |
| `GET /api/forge/assets/<id>.json` | the clamped `WeaponStats` (character assets: the character meta) |
| `POST /api/forge/character[?stream=1]` | body `CharacterRequest` `{ prompt, generator?, noCache? }`, returns `CharacterResult` (or `CharacterEvent` NDJSON) |
| `GET /api/forge/starter` | `StarterIndex` of the committed starter library |
| `GET /api/forge/starter/weapons/<slug>.glb`, `/starter/characters/<slug>.glb` | starter GLBs |

Errors return JSON `{ error }` with status 400 (validation), 404, 405, 413 (body too large), 415 (not JSON) or 429 (rate limit, with `retry-after`). Types live in `shared/src/protocol.ts`. Stats always go through `clampWeapon` from `shared/src/weapon.ts`. `GenerateResult.requestedGenerator` is what was asked for, `generator` is what actually ran, and `fallbackFrom` lists generators that were skipped or failed.

Weapon GLB frame: metres, origin at the grip, forward is -Z (muzzle at negative Z), up is +Y. Node extras hold `grip` and `muzzle`. `asset.generator` is `orchestra-hack forge`, with no dates or copyright fields.

## Generator interface

```ts
export interface WeaponGenerator {
  id: GeneratorId;
  concept: ConceptNeed;
  kinds?: readonly AssetKind[];
  cacheVariant?(env: ForgeEnv, kind: AssetKind): string;
  status(env: ForgeEnv, mock: boolean, kind?: AssetKind): GeneratorStatus;
  generate(prompt: string, ctx: GeneratorContext): Promise<GeneratedWeapon>;
}

export type ConceptNeed = 'required' | 'optional' | 'none';

export interface GeneratorContext {
  mock: boolean;
  env: ForgeEnv;
  log: (msg: string) => void;
  signal: AbortSignal;
  concept: ConceptImage | null;
  costs: CostLog;
  kind?: AssetKind;
  stage?: (stage: ForgeStage, message: string, round?: number) => void;
}

export interface GeneratedWeapon {
  glb: Uint8Array;
  rawStats: unknown;
  tris: number;
  attach: WeaponAttach;
  fit: FitReport | null;
  mode: 'live' | 'mock';
  costUsd: number;
  conceptUsed: boolean;
  name?: string;
  height?: number;
  sockets?: Record<string, [number, number, number]>;
}
```

| Generator | Live | Mock | Notes |
| --- | --- | --- | --- |
| `kit` (default without Blender) | Anthropic Messages API picks and places catalogue parts (concept image sent as an image block when a real one exists) | deterministic template assembly | proxy geometry from manifest bboxes unless `KIT_DIR` has real GLBs; the fit check snaps floating parts to their parent and checks buried parts, grip and muzzle placement, bounds and scale, and the 10k tri budget; a failed live call falls back to the template with `mode: 'mock'` and the reason logged |
| `bpy` (default with Blender) | Claude writes a Blender script, Blender bakes and exports, checks, judge, revise (below) | a starter-library GLB picked by keyword | weapons and characters |
| `img3d-fal` | default model `rodin-fast` (fal Hyper3D Rodin Gen-2.5 fast, the fal3d bake-off winner) through `src/img3d/falMesh.ts`: upload, queue, download, `makeGameReady` (orient, scale, simplify to about 8k tris keeping the baked texture, 1024 px JPEG), then the forge frame, checks and meshopt. `hunyuan-pro`, `lowpoly`, `meshy` use the same module; the older aliases (`trellis`, `trellis2`, `hunyuan`, `tripo`, ...) use the queue client in `src/img3d/fal.ts` with colour-clustered materials | dense procedural mesh run through the normalize and decimate path | off unless `FORGE_IMG3D=fal`; needs a concept image; weapons only |
| `primitives` | none | procedural primitives from prompt keywords | always available; the final fallback |

## Mocked or off by default

- `FORGE_MOCK=1`: concept images are a generated PNG, `img3d-fal` uses a procedural mesh (when enabled), `kit` uses templates unless an Anthropic key exists and `FORGE_KIT_LIVE` is not `0`.
- `img3d-fal` is off unless `FORGE_IMG3D=fal`. Health then reports `off` with reason `set FORGE_IMG3D=fal to enable`.
- `bpy` is live only with `BLENDER_BIN` and `ANTHROPIC_API_KEY`; under `FORGE_MOCK=1` it serves starter-library GLBs.
- Without `OPENAI_API_KEY` the concept step is skipped; the live `img3d-fal` path then needs `FORGE_CONCEPT_PROVIDER=mock`.
- Tests never reach the network: keys come from temp `PW_ENV_DIR` folders or in-memory envs, fal and Anthropic run against fake transports, and `fetch` to non-local hosts is blocked.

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

## Asset conventions

Weapons: metres, grip at the origin, muzzle toward -Z, +Y up; node extras `{grip, muzzle}`. Characters: feet on y = 0, facing -Z, about 1.77 m tall; node extras `{sockets, height}`. All forge GLBs may use `EXT_meshopt_compression` and `KHR_mesh_quantization`, so loaders need `GLTFLoader.setMeshoptDecoder(MeshoptDecoder)`.

## Starter library

`forge/starter/weapons/` and `forge/starter/characters/` hold `<slug>.glb` plus `<slug>.json` (prompt, stats, attach or sockets, credit). Credits and licences: `forge/starter/CREDITS.md`. `node forge/scripts/starter-import.ts --spec <file>` imports and optimises external GLBs; `node forge/scripts/starter-generate.ts --spec <file>` generates new ones with the live pipeline.
