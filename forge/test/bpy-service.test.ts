import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHARACTER_HITBOX, type CharacterEvent, type GeneratorId, type StarterIndex } from '@oh/shared';
import { ForgeService } from '../src/service.ts';
import { createForgeServer, type ForgeServer } from '../src/server.ts';
import { createBpyGenerator, spendCap } from '../src/generators/bpy.ts';
import { primitivesGenerator } from '../src/generators/primitives.ts';
import { kitGenerator } from '../src/kit/index.ts';
import { img3dGenerator } from '../src/generators/img3d.ts';
import { JsonlCostLog, MemoryCostLog, loggedSpend } from '../src/costlog.ts';
import { cacheKey } from '../src/cache.ts';
import { fallbackChain } from '../src/select.ts';
import type { WeaponGenerator } from '../src/types.ts';
import { FakeBlender, FakeLlm, scriptReply } from './bpy-helpers.ts';
import { parseGlb, tempDir, testEnv } from './helpers.ts';

const FAKE_KEY = ['fake', 'anthropic', 'key', 'for', 'tests'].join('-');

function fakeBpy(builds = 1, judgeScore = 8): WeaponGenerator {
  const llm = new FakeLlm(Array.from({ length: builds }, () => ({ text: scriptReply('box()', { name: 'Coffin Nail Rifle', weaponClass: 'sniper' }), costUsd: 0.2 })));
  const judge = new FakeLlm([{ text: `{"score": ${judgeScore}}`, costUsd: 0.01 }]);
  const blender = new FakeBlender(Array.from({ length: builds }, () => ({ ok: true })));
  return createBpyGenerator({ llm: () => llm, judge: () => judge, blender: () => blender });
}

function svc(generators: WeaponGenerator[], vars: Record<string, string> = {}, keys = {}): ForgeService {
  return new ForgeService({ env: testEnv(vars, keys), generators, cacheDir: tempDir(), costs: new MemoryCostLog() });
}

describe('bpy as the default generator', () => {
  const all = (): WeaponGenerator[] => [createBpyGenerator(), kitGenerator, img3dGenerator, primitivesGenerator];

  it('defaults to bpy only when BLENDER_BIN points at an executable', () => {
    expect(svc(all()).defaultGenerator()).toBe('kit');
    expect(svc(all(), { BLENDER_BIN: process.execPath }).defaultGenerator()).toBe('bpy');
    expect(svc(all(), { FORGE_MOCK: '0', BLENDER_BIN: process.execPath }, { anthropic: FAKE_KEY }).defaultGenerator()).toBe('bpy');
    expect(svc(all(), { FORGE_MOCK: '0', BLENDER_BIN: process.execPath }).defaultGenerator()).toBe('kit');
    expect(svc(all(), { BLENDER_BIN: process.execPath, FORGE_GENERATOR: 'primitives' }).defaultGenerator()).toBe('primitives');
    expect(svc([primitivesGenerator]).defaultGenerator()).toBe('primitives');
    expect(svc(all()).health().generators.map(g => g.id)).toEqual(['bpy', 'kit', 'img3d-fal', 'primitives']);
    expect(svc(all()).health().generators.find(g => g.id === 'img3d-fal')!.available).toBe(false);
  });

  it('runs the live bpy loop through the service, clamps stats and records costs', async () => {
    const costs = new MemoryCostLog();
    const s = new ForgeService({ env: testEnv({ FORGE_MOCK: '0', BLENDER_BIN: process.execPath }, { anthropic: FAKE_KEY }), generators: [fakeBpy(), kitGenerator, primitivesGenerator], cacheDir: tempDir(), costs });
    const events: string[] = [];
    const r = await s.generate({ prompt: 'coffin nail sniper rifle' }, (_m, ev) => events.push(ev.stage ?? ''));
    expect(r.generator).toBe('bpy');
    expect(r.mode).toBe('live');
    expect(r.stats.name).toBe('Coffin Nail Rifle');
    expect(r.stats.weaponClass).toBe('sniper');
    expect(r.costUsd).toBeCloseTo(0.21, 6);
    expect(r.attach.grip).toEqual([0, 0, 0]);
    expect(events).toEqual(expect.arrayContaining(['script', 'blender', 'checks', 'judge', 'optimize', 'done']));
    expect(costs.entries.filter(e => e.generator === 'bpy' && e.mode === 'live').length).toBe(2);
    const again = await s.generate({ prompt: 'Coffin  nail sniper RIFLE' });
    expect(again.cached).toBe(true);
    expect(again.id).toBe(r.id);
  });

  it('falls back from a failing bpy to kit, then primitives', async () => {
    const broken = createBpyGenerator({ llm: () => new FakeLlm([{ text: 'no code' }, { text: 'no code' }, { text: 'no code' }]), judge: () => null, blender: () => new FakeBlender([]) });
    const s = svc([broken, kitGenerator, primitivesGenerator], { FORGE_MOCK: '0', BLENDER_BIN: process.execPath, FORGE_BPY_ROUNDS: '0', FORGE_KIT_LIVE: '0' }, { anthropic: FAKE_KEY });
    const r = await s.generate({ prompt: 'rusty pipe shotgun' });
    expect(r.requestedGenerator).toBe('bpy');
    expect(['kit', 'primitives']).toContain(r.generator);
    expect(r.fallbackFrom[0]).toBe('bpy');
  });

  it('puts bpy into the fallback chain only when Blender is found', () => {
    expect(fallbackChain(testEnv())).toEqual(['kit', 'primitives']);
    expect(fallbackChain(testEnv({ BLENDER_BIN: process.execPath }))).toEqual(['bpy', 'kit', 'primitives']);
    expect(fallbackChain(testEnv({ FORGE_FALLBACK_CHAIN: 'bpy,primitives' }))).toEqual(['bpy', 'primitives']);
  });

  it('keys the cache by kind and generator variant', () => {
    const a = cacheKey('grave digger', 'bpy', 'live', false, 'weapon:claude-opus-5-5');
    expect(cacheKey('grave digger', 'bpy', 'live', false, 'character:claude-opus-5-5')).not.toBe(a);
    expect(cacheKey('grave digger', 'bpy', 'live', false, 'weapon:claude-sonnet-5-5')).not.toBe(a);
    expect(cacheKey('Grave  Digger', 'bpy', 'live', false, 'weapon:claude-opus-5-5')).toBe(a);
  });

  it('logs every paid call as JSONL outside the repo and enforces a spend cap', async () => {
    const path = join(tempDir(), 'cost.jsonl');
    const log = new JsonlCostLog(path);
    log.record({ generator: 'bpy', model: 'claude-opus-5-5', mode: 'live', usd: 0.4, ms: 1, tokensIn: 1, tokensOut: 1, cached: false, ok: true });
    log.record({ generator: 'bpy', model: 'mock-bpy', mode: 'mock', usd: 9, ms: 1, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
    log.record({ generator: 'bpy', model: 'claude-haiku-4-5', mode: 'live', usd: 0.2, ms: 1, tokensIn: 1, tokensOut: 1, cached: false, ok: true });
    const rows = readFileSync(path, 'utf8').trim().split('\n').map(l => JSON.parse(l) as Record<string, unknown>);
    expect(rows).toHaveLength(3);
    expect(Object.keys(rows[0]!)).toEqual(expect.arrayContaining(['generator', 'model', 'mode', 'usd', 'tokensIn', 'tokensOut', 'ok']));
    expect(loggedSpend(path)).toBeCloseTo(0.6, 6);
    expect(loggedSpend(path, r => r.model === 'claude-haiku-4-5')).toBeCloseTo(0.2, 6);
    expect(spendCap(testEnv({ FORGE_SPEND_CAP_USD: '0.5' }))).toBe(0.5);
    expect(spendCap(testEnv())).toBeNull();
    const s = new ForgeService({ env: testEnv({ FORGE_MOCK: '0', BLENDER_BIN: process.execPath, FORGE_SPEND_CAP_USD: '0.5' }, { anthropic: FAKE_KEY }), generators: [fakeBpy(), primitivesGenerator], cacheDir: tempDir(), costs: log });
    const r = await s.generate({ prompt: 'bone flute pistol' });
    expect(r.generator).toBe('primitives');
    expect(r.fallbackFrom).toContain('bpy');
  });
});

describe('characters', () => {
  it('builds a primitive character with the fixed hitbox under the tri budget', async () => {
    const s = svc([createBpyGenerator(), kitGenerator, primitivesGenerator]);
    const r = await s.generateCharacter({ prompt: 'zombie hunter in a rain coat', generator: 'primitives' });
    expect(r.kind).toBe('character');
    expect(r.generator).toBe('primitives');
    expect(r.hitbox).toEqual(CHARACTER_HITBOX);
    expect(r.height).toBeGreaterThan(1.7);
    expect(r.height).toBeLessThanOrEqual(CHARACTER_HITBOX.height);
    expect(r.tris).toBeLessThan(10000);
    expect(r.sockets.head).toBeDefined();
    const glb = await parseGlb(readFileSync(s.store.glbPath(r.id)));
    expect(glb.tris).toBe(r.tris);
    const again = await s.generateCharacter({ prompt: 'Zombie hunter in a rain coat', generator: 'primitives' });
    expect(again.cached).toBe(true);
  });

  it('defaults to bpy for characters (mock serves the starter library) and refuses weapon-only generators', async () => {
    const s = svc([createBpyGenerator(), kitGenerator, primitivesGenerator]);
    expect(s.defaultGenerator('character')).toBe('bpy');
    const r = await s.generateCharacter({ prompt: 'exorcist survivor' });
    expect(['bpy', 'primitives']).toContain(r.generator);
    expect(r.mode).toBe('mock');
    await expect(s.generateCharacter({ prompt: 'x', generator: 'kit' as GeneratorId })).rejects.toThrow(/cannot make characters/);
  });

  it('runs the live bpy character loop with fakes', async () => {
    const llm = new FakeLlm([{ text: scriptReply('box()', { name: 'Lantern Warden' }) }]);
    const blender = new FakeBlender([{ ok: true, glbSpec: { min: [-0.3, -0.15, 0], max: [0.3, 0.15, 1.8], segments: 400 }, sockets: { head: [0, 0, 1.6] } }]);
    const gen = createBpyGenerator({ llm: () => llm, judge: () => null, blender: () => blender });
    const s = svc([gen, primitivesGenerator], { FORGE_MOCK: '0', BLENDER_BIN: process.execPath, FORGE_BPY_JUDGE: '0' }, { anthropic: FAKE_KEY });
    const r = await s.generateCharacter({ prompt: 'lantern warden' });
    expect(r.generator).toBe('bpy');
    expect(r.mode).toBe('live');
    expect(r.name).toBe('Lantern Warden');
  });
});

describe('forge server bpy routes', () => {
  let forge: ForgeServer;
  let base = '';
  beforeAll(async () => {
    forge = createForgeServer({ env: testEnv(), cacheDir: tempDir(), costs: new MemoryCostLog() });
    const a = await forge.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${a.port}/api/forge`;
  });
  afterAll(() => forge.close());

  it('lists and serves the starter library', async () => {
    const idx = (await (await fetch(`${base}/starter`)).json()) as StarterIndex;
    expect(idx.weapons.length).toBeGreaterThanOrEqual(5);
    const w = idx.weapons[0]!;
    expect(w.glbUrl).toMatch(/^\/api\/forge\/starter\/weapons\/[a-z0-9-]+\.glb$/);
    const res = await fetch(`http://127.0.0.1:${new URL(base).port}${w.glbUrl}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('model/gltf-binary');
    expect((await res.arrayBuffer()).byteLength).toBe(w.bytes);
    expect((await fetch(`${base}/starter/weapons/..%2Fsecret.glb`)).status).toBe(404);
  });

  it('streams character generation with stage events', async () => {
    const res = await fetch(`${base}/character?stream=1`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'night nurse survivor', generator: 'primitives' }) });
    const events = (await res.text()).trim().split('\n').map(l => JSON.parse(l) as CharacterEvent);
    expect(events[0]).toMatchObject({ type: 'status', stage: 'accepted' });
    const done = events.at(-1)!;
    expect(done.type).toBe('done');
    if (done.type === 'done') {
      expect(done.result.kind).toBe('character');
      const glb = await fetch(`http://127.0.0.1:${new URL(base).port}${done.result.glbUrl}`);
      expect(glb.status).toBe(200);
    }
  });

  it('reports the defaults in health', async () => {
    const h = (await (await fetch(`${base}/health`)).json()) as { defaultGenerator: string; defaultCharacterGenerator: string };
    expect(h.defaultGenerator).toBe('kit');
    expect(h.defaultCharacterGenerator).toBe('bpy');
  });
});
