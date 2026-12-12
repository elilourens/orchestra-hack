import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TRI_BUDGET_MAX, clampWeapon, weaponsEqual } from '@oh/shared';
import { kitGenerator } from '../src/kit/index.ts';
import { primitivesGenerator } from '../src/generators/primitives.ts';
import { img3dGenerator, mockRawMesh } from '../src/generators/img3d.ts';
import { generateConcept } from '../src/concept/index.ts';
import { kitUserContent } from '../src/kit/anthropic.ts';
import { buildCatalogue, loadManifest } from '../src/kit/manifest.ts';
import { normalizeGlb } from '../src/img3d/normalize.ts';
import { MemoryCostLog } from '../src/costlog.ts';
import { glbJsonChunk } from '../src/geometry/glb.ts';
import type { WeaponGenerator } from '../src/types.ts';
import { blockNetwork, hasDate, parseGlb, testCtx, testEnv } from './helpers.ts';

let restoreNetwork: () => void = () => undefined;
beforeAll(() => {
  restoreNetwork = blockNetwork();
});
afterAll(() => restoreNetwork());

const PROMPTS = ['frost wyvern crossbow', 'steampunk crocodile revolver', 'heavy futuristic plasma minigun', 'goblin rocket launcher', 'scrap sniper rifle', 'pirate blunderbuss', 'neon smg'];

async function check(gen: WeaponGenerator, prompt: string, withConcept = false, vars: Record<string, string> = {}) {
  const env = testEnv(vars);
  const ctx = testCtx(env);
  if (withConcept) ctx.concept = await generateConcept(prompt, { env, mock: true, signal: ctx.signal, costs: ctx.costs, log: ctx.log });
  const w = await gen.generate(prompt, ctx);
  const glb = await parseGlb(w.glb);
  expect(glb.tris).toBe(w.tris);
  expect(w.tris).toBeGreaterThan(50);
  expect(w.tris).toBeLessThanOrEqual(TRI_BUDGET_MAX);
  const json = glbJsonChunk(w.glb)!;
  expect(hasDate(json)).toBe(false);
  expect(json.toLowerCase()).not.toContain('copyright');
  expect((glb.json.asset as Record<string, unknown>).generator).toBe('orchestra-hack forge');
  const stats = clampWeapon(w.rawStats);
  expect(weaponsEqual(clampWeapon(stats), stats)).toBe(true);
  expect(w.attach.grip).toEqual([0, 0, 0]);
  expect(w.attach.muzzle[2]).toBeLessThan(-0.05);
  expect(w.mode).toBe('mock');
  return { w, stats, ctx };
}

describe('mock generation', () => {
  it.each(PROMPTS)('kit template builds a valid GLB for %s', async prompt => {
    const { w, stats } = await check(kitGenerator, prompt);
    expect(w.fit).not.toBeNull();
    expect(w.fit!.ok).toBe(true);
    expect(w.fit!.size[2]).toBeGreaterThanOrEqual(0.15);
    expect(w.fit!.size[2]).toBeLessThanOrEqual(1.6);
    expect(stats.name.length).toBeGreaterThan(0);
  });

  it('classifies prompts into classes', async () => {
    expect((await check(kitGenerator, 'steampunk crocodile revolver')).stats.weaponClass).toBe('pistol');
    expect((await check(kitGenerator, 'goblin rocket launcher')).stats.weaponClass).toBe('launcher');
    expect((await check(kitGenerator, 'scrap sniper rifle')).stats.weaponClass).toBe('sniper');
    expect((await check(primitivesGenerator, 'pirate blunderbuss')).stats.weaponClass).toBe('shotgun');
  });

  it('is deterministic', async () => {
    const a = await check(kitGenerator, 'frost wyvern crossbow');
    const b = await check(kitGenerator, 'frost wyvern crossbow');
    expect(Buffer.from(a.w.glb).equals(Buffer.from(b.w.glb))).toBe(true);
  });

  it.each(PROMPTS.slice(0, 3))('primitives builds a valid GLB for %s', async prompt => {
    const { w } = await check(primitivesGenerator, prompt);
    expect(w.fit!.ok).toBe(true);
  });

  it('img3d mock decimates a dense raw mesh into the 5k-10k budget', async () => {
    const raw = await parseGlb(await mockRawMesh('frost wyvern crossbow'));
    expect(raw.tris).toBeGreaterThan(TRI_BUDGET_MAX);
    const { w } = await check(img3dGenerator, 'frost wyvern crossbow', true, { FORGE_IMG3D: 'fal' });
    expect(w.tris).toBeGreaterThanOrEqual(5000);
    expect(w.conceptUsed).toBe(true);
    expect(w.fit!.ok).toBe(true);
  });

  it('img3d refuses to run without a concept image', async () => {
    await expect(img3dGenerator.generate('plasma rifle', testCtx(testEnv({ FORGE_IMG3D: 'fal' })))).rejects.toThrow(/concept/);
    await expect(img3dGenerator.generate('plasma rifle', testCtx(testEnv()))).rejects.toThrow(/FORGE_IMG3D=fal/);
  });

  it('normalizes a sideways raw mesh to -Z forward with the grip at the origin', async () => {
    const norm = await normalizeGlb(await mockRawMesh('long sniper rifle'), { weaponClass: 'sniper', targetTris: 8000 });
    let zmin = Infinity;
    let zmax = -Infinity;
    for (const p of norm.pieces) for (let i = 2; i < p.geom.pos.length; i += 3) {
      zmin = Math.min(zmin, p.geom.pos[i]!);
      zmax = Math.max(zmax, p.geom.pos[i]!);
    }
    expect(zmax - zmin).toBeCloseTo(1.2, 2);
    expect(zmin).toBeLessThan(0);
    expect(zmax).toBeGreaterThan(0);
    expect(norm.pose).toContain('forward');
  });
});

describe('concept image path', () => {
  it('feeds the mock concept image into the kit request', async () => {
    const env = testEnv();
    const costs = new MemoryCostLog();
    const concept = await generateConcept('frost wyvern crossbow', { env, mock: true, signal: new AbortController().signal, costs, log: () => undefined });
    expect(concept).not.toBeNull();
    expect(concept!.mime).toBe('image/png');
    expect(Buffer.from(concept!.data.subarray(1, 4)).toString('ascii')).toBe('PNG');
    const content = kitUserContent('frost wyvern crossbow', concept);
    const image = content.find(b => b.type === 'image');
    expect(image).toBeDefined();
    expect(content.some(b => b.type === 'text' && b.text.includes('REFERENCE IMAGE'))).toBe(true);
    const ctx = testCtx(env, { concept });
    const w = await kitGenerator.generate('frost wyvern crossbow', ctx);
    expect(w.conceptUsed).toBe(true);
    const plain = await kitGenerator.generate('frost wyvern crossbow', testCtx(env));
    expect(plain.conceptUsed).toBe(false);
    expect(costs.entries.some(e => e.generator === 'concept' && e.mode === 'mock')).toBe(true);
  });

  it('skips the concept when no provider is available', async () => {
    const env = testEnv({ FORGE_MOCK: '0' });
    const c = await generateConcept('x', { env, mock: false, signal: new AbortController().signal, costs: new MemoryCostLog(), log: () => undefined });
    expect(c).toBeNull();
  });
});

describe('kit catalogue', () => {
  it('lists every weapon part without dates', () => {
    const m = loadManifest();
    const cat = buildCatalogue(m);
    expect(m.parts.length).toBeGreaterThan(100);
    for (const p of m.parts) expect(cat).toContain(`${p.id} | `);
    expect(hasDate(cat)).toBe(false);
    expect(hasDate(JSON.stringify(m.packs))).toBe(false);
  });
});
