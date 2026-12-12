import { describe, expect, it } from 'vitest';
import { createImg3dGenerator, DEFAULT_IMG3D_MODEL, falMeshKey, img3dModelLabel } from '../src/generators/img3d.ts';
import { FAL_MESH_DEFAULTS, FAL_MESH_ENDPOINTS, type FalMeshClient, falMeshPrice, makeGameReady } from '../src/img3d/falMesh.ts';
import { mockConceptPng } from '../src/concept/index.ts';
import { checkAsset, inspectGlb } from '../src/bpy/checks.ts';
import { glbJsonChunk } from '../src/geometry/glb.ts';
import type { ConceptImage } from '../src/types.ts';
import { fakeTexturedGlb } from './bpy-helpers.ts';
import { hasDate, testCtx, testEnv } from './helpers.ts';

const KEY = ['fal', 'mesh', 'fake', 'key', 'for', 'tests'].join('-');
const RAW_URL = 'https://cdn.fal.test/raw.glb';

interface Seen {
  uploads: number;
  subscribed: { id: string; input: Record<string, unknown> }[];
  cancelled: string[];
}

function fakeClient(o: { fail?: string; data?: unknown } = {}): { client: FalMeshClient; seen: Seen } {
  const seen: Seen = { uploads: 0, subscribed: [], cancelled: [] };
  const client = {
    storage: {
      upload: async () => {
        seen.uploads++;
        return 'https://cdn.fal.test/concept.png';
      },
    },
    subscribe: async (id: string, opts: { input: Record<string, unknown>; onEnqueue?: (rid: string) => void }) => {
      seen.subscribed.push({ id, input: opts.input });
      opts.onEnqueue?.('req-123');
      if (o.fail) throw new Error(o.fail);
      return { data: o.data ?? { model_mesh: { url: RAW_URL } }, requestId: 'req-123' };
    },
    queue: {
      cancel: async (_id: string, r: { requestId: string }) => {
        seen.cancelled.push(r.requestId);
      },
    },
  } as unknown as FalMeshClient;
  return { client, seen };
}

async function rawWeapon(): Promise<Uint8Array> {
  return fakeTexturedGlb({ min: [-0.08, -0.25, -1.2], max: [0.08, 0.1, 0.4], segments: 900, generator: 'fal raw' });
}

function fakeFetch(bytes: Uint8Array): typeof fetch {
  return (async (url: string | URL | Request) => {
    const u = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    if (u !== RAW_URL) return new Response('nope', { status: 404 });
    return new Response(bytes, { status: 200 });
  }) as typeof fetch;
}

function concept(): ConceptImage {
  return { mime: 'image/png', data: mockConceptPng('frost wyvern crossbow', 96), provider: 'mock', model: 'mock', costUsd: 0 };
}

const LIVE = { FORGE_MOCK: '0', FORGE_IMG3D: 'fal', FORGE_CONCEPT_PROVIDER: 'mock' };

describe('falMesh integration (bake-off winner, mocked transport)', () => {
  it('defaults to Rodin Gen-2.5 fast for weapons and Hunyuan 3.1 Pro for characters', () => {
    expect(DEFAULT_IMG3D_MODEL).toBe('rodin-fast');
    expect(falMeshKey('rodin-fast')).toBe('rodinFast');
    expect(falMeshKey('fal-ai/hunyuan-3d/v3.1/pro/image-to-3d')).toBe('hunyuanPro');
    expect(falMeshKey('trellis')).toBeNull();
    expect(img3dModelLabel('rodin-fast')).toBe('fal-ai/hyper3d/rodin/v2.5/fast');
    expect(img3dModelLabel('trellis')).toBe('fal-ai/trellis');
    expect(FAL_MESH_DEFAULTS.weapon).toEqual({ primary: 'rodinFast', fallback: 'hunyuanPro', quality: 'rodinFast' });
    expect(FAL_MESH_DEFAULTS.character).toEqual({ primary: 'hunyuanPro', fallback: 'rodinFast', quality: 'hunyuanPro' });
    expect(createImg3dGenerator().kinds).toContain('character');
    expect(falMeshPrice('rodinFast')).toBe(0.1);
    expect(falMeshPrice('hunyuanPro')).toBe(0.5);
    const gen = createImg3dGenerator();
    expect(gen.status(testEnv(LIVE, { fal: KEY }), false)).toMatchObject({ available: true, mode: 'live' });
    expect(gen.status(testEnv(LIVE, { fal: KEY }), false).reason).toContain('rodin');
  });

  it('runs the live path through falMesh, orients, optimises and logs the cost', async () => {
    const { client, seen } = fakeClient();
    const gen = createImg3dGenerator({ falClient: k => (k === KEY ? client : (null as unknown as FalMeshClient)), fetch: fakeFetch(await rawWeapon()) });
    const ctx = { ...testCtx(testEnv(LIVE, { fal: KEY })), mock: false, concept: concept() };
    const w = await gen.generate('frost wyvern crossbow', ctx);
    expect(seen.uploads).toBe(1);
    expect(seen.subscribed[0]!.id).toBe(FAL_MESH_ENDPOINTS.rodinFast.id);
    expect(seen.subscribed[0]!.input).toMatchObject({ image_urls: ['https://cdn.fal.test/concept.png'], tier: 'Gen-2.5-Low', quality_mesh_option: '8K Triangle', material: 'PBR', geometry_file_format: 'glb' });
    expect(w.mode).toBe('live');
    expect(w.costUsd).toBe(0.1);
    expect(w.tris).toBeLessThanOrEqual(10000);
    expect(w.attach.grip).toEqual([0, 0, 0]);
    expect(w.attach.muzzle[2]).toBeLessThan(-0.1);
    const ins = await inspectGlb(w.glb);
    expect(ins.threeOk).toBe(true);
    expect(ins.materials).toBe(1);
    expect(checkAsset(ins, 'weapon', w.attach).filter(i => i.fatal)).toEqual([]);
    const json = glbJsonChunk(w.glb)!;
    expect(json).not.toContain('fal raw');
    expect(hasDate(json)).toBe(false);
    expect(ctx.costs.entries).toEqual([expect.objectContaining({ generator: 'img3d-fal', model: FAL_MESH_ENDPOINTS.rodinFast.id, mode: 'live', usd: 0.1, ok: true })]);
  }, 20000);

  it('honours FORGE_IMG3D_MODEL=hunyuan-pro and simplifies dense meshes into the budget', async () => {
    const { client, seen } = fakeClient({ data: { model_glb: { url: RAW_URL } } });
    const dense = await fakeTexturedGlb({ min: [-0.08, -0.25, -1.2], max: [0.08, 0.1, 0.4], segments: 1800 });
    const gen = createImg3dGenerator({ falClient: () => client, fetch: fakeFetch(dense) });
    const ctx = { ...testCtx(testEnv({ ...LIVE, FORGE_IMG3D_MODEL: 'hunyuan-pro' }, { fal: KEY })), mock: false, concept: concept() };
    const w = await gen.generate('goblin war hammer', ctx);
    expect(seen.subscribed[0]!.id).toBe(FAL_MESH_ENDPOINTS.hunyuanPro.id);
    expect(seen.subscribed[0]!.input).toMatchObject({ input_image_url: 'https://cdn.fal.test/concept.png', generate_type: 'Normal' });
    expect(w.tris).toBeLessThanOrEqual(10000);
    expect(w.costUsd).toBe(0.5);
  });

  it('scrubs the key from provider errors and records the failed call', async () => {
    const { client } = fakeClient({ fail: `upstream rejected key ${KEY}` });
    const gen = createImg3dGenerator({ falClient: () => client, fetch: fakeFetch(new Uint8Array()) });
    const ctx = { ...testCtx(testEnv(LIVE, { fal: KEY })), mock: false, concept: concept() };
    const err = await gen.generate('plasma rifle', ctx).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain(KEY);
    expect(ctx.costs.entries[0]).toMatchObject({ generator: 'img3d-fal', ok: false });
  });

  it('rejects results without a GLB', async () => {
    const { client } = fakeClient({ data: { something_else: true } });
    const gen = createImg3dGenerator({ falClient: () => client, fetch: fakeFetch(new Uint8Array()) });
    const ctx = { ...testCtx(testEnv(LIVE, { fal: KEY })), mock: false, concept: concept() };
    await expect(gen.generate('plasma rifle', ctx)).rejects.toThrow(/no GLB/);
  });

  it('makeGameReady stands characters 1.8 m tall on the ground', async () => {
    const raw = await fakeTexturedGlb({ min: [-0.4, 0.3, -0.2], max: [0.4, 2.5, 0.2], segments: 400 });
    const r = await makeGameReady(raw, { kind: 'character' });
    expect(r.stats.dims[2]).toBeCloseTo(1.8, 2);
    expect(r.stats.tris).toBeLessThanOrEqual(10000);
  });
});
