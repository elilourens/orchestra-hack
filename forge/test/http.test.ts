import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ForgeEvent, ForgeHealth, GenerateResult } from '@oh/shared';
import { loadForgeEnv } from '../src/env.ts';
import { MemoryCostLog } from '../src/costlog.ts';
import { type ForgeServer, RateLimiter, createForgeServer } from '../src/server.ts';
import { blockNetwork, parseGlb, tempDir, tempEnvDir } from './helpers.ts';

const FAKE_FAL = ['fal', 'test', 'key', 'not', 'real', 'value'].join('-');

let forge: ForgeServer;
let base = '';
let restore: () => void = () => undefined;
const lines: string[] = [];

beforeAll(async () => {
  restore = blockNetwork();
  const env = loadForgeEnv({ PW_ENV_DIR: tempEnvDir({ FAL_KEY: FAKE_FAL }), FORGE_MOCK: '1', FORGE_KIT_LIVE: '0', FORGE_RATE_LIMIT: '50' });
  forge = createForgeServer({ env, cacheDir: tempDir(), costs: new MemoryCostLog(), log: m => lines.push(m) });
  const addr = await forge.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${addr.port}/api/forge`;
});

afterAll(async () => {
  await forge.close();
  restore();
});

async function post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
}

describe('forge HTTP API', () => {
  it('reports health with generator modes and the img3d switch', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    const h = (await res.json()) as ForgeHealth;
    expect(h).toMatchObject({ ok: true, mock: true, defaultGenerator: 'kit' });
    const by = Object.fromEntries(h.generators.map(g => [g.id, g]));
    expect(by.kit).toMatchObject({ available: true, mode: 'mock' });
    expect(by.primitives).toMatchObject({ available: true });
    expect(by.bpy).toMatchObject({ available: true, mode: 'mock' });
    expect(by['img3d-fal']).toMatchObject({ available: false, mode: 'off', reason: 'set FORGE_IMG3D=fal to enable' });
    expect(JSON.stringify(h)).not.toContain(FAKE_FAL);
  });

  it('generates a weapon as JSON and serves its GLB and stats', async () => {
    const res = await post('/generate', { prompt: 'frost wyvern crossbow' });
    expect(res.status).toBe(200);
    const r = (await res.json()) as GenerateResult;
    expect(r).toMatchObject({ generator: 'kit', requestedGenerator: 'kit', fallbackFrom: [], mode: 'mock', cached: false });
    expect(r.fit?.ok).toBe(true);
    expect(r.tris).toBeLessThanOrEqual(10000);
    const glb = await fetch(`http://127.0.0.1:${new URL(base).port}${r.glbUrl}`);
    expect(glb.status).toBe(200);
    expect(glb.headers.get('content-type')).toBe('model/gltf-binary');
    const bytes = new Uint8Array(await glb.arrayBuffer());
    expect((await parseGlb(bytes)).tris).toBe(r.tris);
    const stats = await fetch(`http://127.0.0.1:${new URL(base).port}${r.statsUrl}`);
    expect(stats.status).toBe(200);
    expect(await stats.json()).toEqual(r.stats);
    const again = (await (await post('/generate', { prompt: 'Frost  Wyvern Crossbow' })).json()) as GenerateResult;
    expect(again.cached).toBe(true);
    expect(again.id).toBe(r.id);
  });

  it('streams NDJSON status events ending with the result', async () => {
    const res = await post('/generate?stream=1', { prompt: 'goblin rocket launcher', generator: 'primitives', noCache: true });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/x-ndjson');
    const events = (await res.text())
      .trim()
      .split('\n')
      .map(l => JSON.parse(l) as ForgeEvent);
    expect(events[0]).toEqual({ type: 'status', message: 'accepted', stage: 'accepted' });
    expect(events.filter(e => e.type === 'status').length).toBeGreaterThan(1);
    const done = events.at(-1)!;
    expect(done.type).toBe('done');
    if (done.type === 'done') {
      expect(done.result.generator).toBe('primitives');
      expect(done.result.stats.weaponClass).toBe('launcher');
    }
  });

  it('falls back to primitives when the requested generator is off', async () => {
    const r = (await (await post('/generate', { prompt: 'neon smg', generator: 'img3d-fal' })).json()) as GenerateResult;
    expect(r.requestedGenerator).toBe('img3d-fal');
    expect(r.fallbackFrom).toContain('img3d-fal');
    expect(r.generator).toBe('kit');
  });

  it('validates requests', async () => {
    expect((await post('/generate', { prompt: '' })).status).toBe(400);
    expect((await post('/generate', { prompt: 'x'.repeat(401) })).status).toBe(400);
    expect((await post('/generate', { prompt: 'ok', generator: 'nope' })).status).toBe(400);
    expect((await post('/generate', '{not json')).status).toBe(400);
    expect((await post('/generate', { prompt: 'ok' }, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await post('/generate', { prompt: 'y'.repeat(40000) })).status).toBe(413);
    expect((await fetch(`${base}/generate`)).status).toBe(405);
    expect((await fetch(`${base}/assets/${'0'.repeat(24)}.glb`)).status).toBe(404);
    expect((await fetch(`${base}/assets/..%2Fsecret.glb`)).status).toBe(404);
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });

  it('allows CORS only from localhost origins', async () => {
    const ok = await fetch(`${base}/health`, { headers: { origin: 'http://localhost:5173' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const bad = await fetch(`${base}/health`, { headers: { origin: 'https://evil.example' } });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    const pre = await fetch(`${base}/generate`, { method: 'OPTIONS', headers: { origin: 'http://127.0.0.1:5173' } });
    expect(pre.status).toBe(204);
  });

  it('never logs the key', () => {
    expect(lines.join('\n')).not.toContain(FAKE_FAL);
  });
});

describe('rate limiter', () => {
  it('limits per key inside the window', () => {
    const rl = new RateLimiter(2, 1000);
    expect(rl.take('a', 0).ok).toBe(true);
    expect(rl.take('a', 10).ok).toBe(true);
    expect(rl.take('a', 20)).toEqual({ ok: false, retryAfterS: 1 });
    expect(rl.take('b', 20).ok).toBe(true);
    expect(rl.take('a', 1001).ok).toBe(true);
  });
});
