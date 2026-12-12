import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeEnv } from '../src/env.ts';
import { resolveBlender, sandboxMode } from '../src/bpy/blender.ts';
import { checkAsset, inspectGlb } from '../src/bpy/checks.ts';
import { postprocessGlb } from '../src/bpy/post.ts';
import { blenderRunner } from '../src/bpy/runner.ts';

const env = makeEnv({ BLENDER_BIN: process.env.BLENDER_BIN ?? '', FORGE_BPY_THREADS: '4' });
const blender = resolveBlender(env);
const TINY = readFileSync(join(import.meta.dirname, 'fixtures', 'bpy-tiny.py'), 'utf8');

describe.skipIf(!blender)('Blender integration (BLENDER_BIN)', () => {
  it('runs a tiny fixed script headless in the sandbox, bakes one atlas and exports a loadable GLB', async () => {
    const runner = blenderRunner(blender!.bin, env, sandboxMode(env));
    const signal = new AbortController().signal;
    const build = await runner.build(TINY, 'weapon', signal);
    expect(build.error).toBe('');
    expect(build.ok).toBe(true);
    expect(build.result!.sockets.muzzle).toEqual([0, 0.46, 0.05]);
    const post = await postprocessGlb(build.glb!, { kind: 'weapon', name: 'Tiny Test', weaponClass: 'pistol', sockets: build.result!.sockets });
    expect(post.attach.muzzle[2]).toBeLessThan(-0.4);
    const ins = await inspectGlb(post.glb);
    expect(ins.threeOk).toBe(true);
    expect(ins.materials).toBe(1);
    expect(ins.hasAtlas).toBe(true);
    const fatal = checkAsset(ins, 'weapon', post.attach).filter(i => i.fatal);
    expect(fatal).toEqual([]);
    const renders = await runner.render(build.glb!, ['34'], signal);
    expect(renders).toHaveLength(1);
    expect(renders[0]!.data[0]).toBe(0xff);
  }, 180_000);

  it('rejects sandbox escapes inside Blender and reports script errors', async () => {
    const runner = blenderRunner(blender!.bin, env, sandboxMode(env));
    const signal = new AbortController().signal;
    const bad = await runner.build('import os\nbox()\n', 'weapon', signal);
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/not available in the weapon sandbox/);
    const broken = await runner.build('box(size=(0.1, 0.4, 0.1))\nnot_a_kit_function()\n', 'weapon', signal);
    expect(broken.ok).toBe(false);
    expect(broken.error).toMatch(/NameError/);
  }, 120_000);
});
