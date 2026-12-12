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

Needs Node 22.12+ (plain type stripping, so no build step). On startup it logs one line listing each generator's mode, for example `kit=live, bpy=off, img3d-fal=off, primitives=mock, concept=off`. Key values are never logged. SIGINT and SIGTERM shut it down cleanly.

## Keys

Keys come only from `${PW_ENV_DIR:-~/.config/prompt-wars}/forge.env` (`KEY=value` lines). They are never read from the process environment, and never logged or written anywhere.

| Key | Used by |
| --- | --- |
| `ANTHROPIC_API_KEY` | `kit` live assembly |
| `FAL_KEY` | `img3d-fal` live path (only when `FORGE_IMG3D=fal`) |
| `OPENAI_API_KEY` | concept images (without it the concept step is skipped) |

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `PW_ENV_DIR` | `~/.config/prompt-wars` | directory holding `forge.env` |
| `FORGE_HOST` / `FORGE_PORT` | `127.0.0.1` / `8787` | listen address |
| `FORGE_MOCK` | `0` | `1` = deterministic mock generators and mock concept image |
| `FORGE_GENERATOR` | `kit` | default generator when a request names none |
| `FORGE_FALLBACK_CHAIN` | `kit,primitives` | tried in order after the requested generator; `primitives` is always last |
| `FORGE_KIT_LIVE` | `auto` | `auto`: kit is live whenever `ANTHROPIC_API_KEY` exists, even under `FORGE_MOCK=1`; `1`: same, explicitly; `0`: always the template mock |
| `FORGE_KIT_MODEL` | `claude-opus-5-5` | kit model |
| `FORGE_KIT_EFFORT` | `medium` | `low`, `medium`, `high`, `xhigh`, `max` |
| `FORGE_KIT_MAX_TOKENS` | `32000` | kit reply cap |
| `FORGE_TIMEOUT_MS` | `90000` | kit request timeout |
| `FORGE_ANTHROPIC_BASE_URL` | `https://api.anthropic.com` | Messages API base URL |
| `FORGE_KIT_MANIFEST` | `forge/kit/manifest.json` | kit part catalogue |
| `KIT_DIR` (or `FORGE_KIT_DIR`) | unset | folder of real part GLBs (manifest `file` paths); missing parts become bbox proxies |
| `FORGE_BPY_CMD` | unset | enables the `bpy` slot (shell command) |
| `FORGE_BPY_TIMEOUT_MS` | `180000` | bpy command timeout |
| `FORGE_IMG3D` | `off` | `fal` turns on `img3d-fal`; any other value keeps it off |
| `FORGE_IMG3D_MODEL` | `trellis2` | alias (`trellis`, `trellis2`, `hunyuan`, `hunyuan-rapid`, `tripo`, `tripo-p1`) or a full fal endpoint id |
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
| `FORGE_COST_LOG` | `forge/.forge-logs/cost.jsonl` | JSONL cost log (gitignored) |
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
| `GET /api/forge/assets/<id>.json` | the clamped `WeaponStats` |

Errors return JSON `{ error }` with status 400 (validation), 404, 405, 413 (body too large), 415 (not JSON) or 429 (rate limit, with `retry-after`). Types live in `shared/src/protocol.ts`. Stats always go through `clampWeapon` from `shared/src/weapon.ts`. `GenerateResult.requestedGenerator` is what was asked for, `generator` is what actually ran, and `fallbackFrom` lists generators that were skipped or failed.

Weapon GLB frame: metres, origin at the grip, forward is -Z (muzzle at negative Z), up is +Y. Node extras hold `grip` and `muzzle`. `asset.generator` is `orchestra-hack forge`, with no dates or copyright fields.

## Generator interface

```ts
export interface WeaponGenerator {
  id: GeneratorId;
  concept: ConceptNeed;
  status(env: ForgeEnv, mock: boolean): GeneratorStatus;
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
}
```

| Generator | Live | Mock | Notes |
| --- | --- | --- | --- |
| `kit` (default) | Anthropic Messages API picks and places catalogue parts (concept image sent as an image block when a real one exists) | deterministic template assembly | proxy geometry from manifest bboxes unless `KIT_DIR` has real GLBs; the fit check snaps floating parts to their parent and checks buried parts, grip and muzzle placement, bounds and scale, and the 10k tri budget; a failed live call falls back to the template with `mode: 'mock'` and the reason logged |
| `bpy` | external command | none | off unless `FORGE_BPY_CMD` is set |
| `img3d-fal` | fal queue image-to-3D from a concept image, decimated to 5k..10k tris with flat colour-clustered materials | dense procedural mesh run through the same normalize and decimate path | off unless `FORGE_IMG3D=fal`; needs a concept image |
| `primitives` | none | procedural primitives from prompt keywords | always available; the final fallback |

## bpy slot protocol

`FORGE_BPY_CMD` runs through the shell. It receives one JSON object on stdin:

```json
{ "prompt": "frost wyvern crossbow", "triBudget": 10000 }
```

and must print (as its last JSON line on stdout) an object like:

```json
{ "glbPath": "/abs/path/weapon.glb", "stats": { "weaponClass": "rifle" }, "attach": { "grip": [0, 0, 0], "muzzle": [0, 0.05, -0.8] } }
```

`stats` is merged into the prompt-derived stats and clamped. `attach` is optional. The GLB should already use the weapon frame; it is decimated to `triBudget` if larger. A non-zero exit or a timeout counts as a failure, and the request falls back to the next generator.

## Mocked or off by default

- `FORGE_MOCK=1`: concept images are a generated PNG, `img3d-fal` uses a procedural mesh (when enabled), `kit` uses templates unless an Anthropic key exists and `FORGE_KIT_LIVE` is not `0`.
- `img3d-fal` is off unless `FORGE_IMG3D=fal`. Health then reports `off` with reason `set FORGE_IMG3D=fal to enable`.
- `bpy` is off unless `FORGE_BPY_CMD` is set.
- Without `OPENAI_API_KEY` the concept step is skipped; the live `img3d-fal` path then needs `FORGE_CONCEPT_PROVIDER=mock`.
- Tests never reach the network: keys come from temp `PW_ENV_DIR` folders or in-memory envs, fal and Anthropic run against fake transports, and `fetch` to non-local hosts is blocked.
