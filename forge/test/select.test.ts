import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GeneratorId } from '@oh/shared';
import { ForgeService } from '../src/service.ts';
import { primitivesGenerator } from '../src/generators/primitives.ts';
import { bpyGenerator } from '../src/generators/bpy.ts';
import { generatorOrder } from '../src/select.ts';
import { MemoryCostLog } from '../src/costlog.ts';
import type { WeaponGenerator } from '../src/types.ts';
import { blockNetwork, tempDir, testEnv } from './helpers.ts';

let restoreNetwork: () => void = () => undefined;
beforeAll(() => {
  restoreNetwork = blockNetwork();
});
afterAll(() => restoreNetwork());

function throwing(id: GeneratorId): WeaponGenerator {
  return {
    id,
    concept: 'none',
    status: () => ({ id, available: true, mode: 'mock', reason: 'test' }),
    generate: async () => {
      throw new Error(`${id} exploded`);
    },
  };
}

function unavailable(id: GeneratorId): WeaponGenerator {
  return { id, concept: 'none', status: () => ({ id, available: false, mode: 'off', reason: 'test' }), generate: async () => Promise.reject(new Error('never')) };
}

function service(generators: WeaponGenerator[], vars: Record<string, string> = {}): ForgeService {
  return new ForgeService({ env: testEnv(vars), generators, cacheDir: tempDir(), costs: new MemoryCostLog() });
}

describe('generator selection', () => {
  it('orders the requested generator first and always ends with primitives', () => {
    expect(generatorOrder('bpy', ['kit', 'primitives'])).toEqual(['bpy', 'kit', 'primitives']);
    expect(generatorOrder('kit', ['kit'])).toEqual(['kit', 'primitives']);
  });

  it('falls back from an unavailable generator through the chain to primitives', async () => {
    const svc = service([bpyGenerator, unavailable('kit'), primitivesGenerator]);
    const r = await svc.generate({ prompt: 'rusty scrap pistol', generator: 'bpy' });
    expect(r.requestedGenerator).toBe('bpy');
    expect(r.generator).toBe('primitives');
    expect(r.fallbackFrom).toEqual(['bpy', 'kit']);
    expect(r.glbUrl).toBe(`/api/forge/assets/${r.id}.glb`);
  });

  it('falls back when a generator throws', async () => {
    const svc = service([throwing('kit'), primitivesGenerator]);
    const r = await svc.generate({ prompt: 'neon smg' });
    expect(r.requestedGenerator).toBe('kit');
    expect(r.generator).toBe('primitives');
    expect(r.fallbackFrom).toEqual(['kit']);
    expect(r.stats.weaponClass).toBe('smg');
  });

  it('uses FORGE_GENERATOR as the default request', async () => {
    const svc = service([throwing('kit'), primitivesGenerator], { FORGE_GENERATOR: 'primitives' });
    const r = await svc.generate({ prompt: 'shotgun' });
    expect(r.requestedGenerator).toBe('primitives');
    expect(r.generator).toBe('primitives');
    expect(r.fallbackFrom).toEqual([]);
  });

  it('caches by prompt and bypasses the read with noCache', async () => {
    const svc = service([primitivesGenerator]);
    const a = await svc.generate({ prompt: 'Golden Revolver', generator: 'primitives' });
    const b = await svc.generate({ prompt: '  golden   revolver ', generator: 'primitives' });
    expect(a.cached).toBe(false);
    expect(b.cached).toBe(true);
    expect(b.id).toBe(a.id);
    const c = await svc.generate({ prompt: 'golden revolver', generator: 'primitives', noCache: true });
    expect(c.cached).toBe(false);
  });

  it('rejects invalid requests', async () => {
    const svc = service([primitivesGenerator]);
    await expect(svc.generate({ prompt: '' })).rejects.toThrow(/empty/);
    await expect(svc.generate({ prompt: 'x'.repeat(401) })).rejects.toThrow(/400/);
    await expect(svc.generate({ prompt: 'ok', generator: 'nope' as GeneratorId })).rejects.toThrow(/generator/);
  });
});
