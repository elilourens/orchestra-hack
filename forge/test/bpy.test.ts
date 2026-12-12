import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TRI_BUDGET_MAX } from '@oh/shared';
import { bpyGenerator, parseBpyOutput } from '../src/generators/bpy.ts';
import { mockRawMesh } from '../src/generators/img3d.ts';
import { parseGlb, tempDir, testCtx, testEnv } from './helpers.ts';

describe('bpy slot', () => {
  it('parses the last JSON line with a glbPath', () => {
    const out = parseBpyOutput('blender noise\n{"glbPath":"/tmp/a.glb","stats":{"damage":20},"attach":{"grip":[0,0,0],"muzzle":[0,0,-0.4]}}\n');
    expect(out).toEqual({ glbPath: '/tmp/a.glb', stats: { damage: 20 }, attach: { grip: [0, 0, 0], muzzle: [0, 0, -0.4] } });
    expect(parseBpyOutput('{"glbPath":"/x.glb"}').attach).toBeNull();
    expect(() => parseBpyOutput('nothing here')).toThrow(/glbPath/);
  });

  it('runs FORGE_BPY_CMD with stdin JSON and decimates its GLB', async () => {
    const dir = tempDir();
    const glbPath = join(dir, 'out.glb');
    writeFileSync(glbPath, await mockRawMesh('scrap sniper rifle'));
    const script = join(dir, 'fake-bpy.mjs');
    writeFileSync(
      script,
      [
        "import { writeFileSync } from 'node:fs';",
        'let input = "";',
        'process.stdin.on("data", d => (input += d));',
        'process.stdin.on("end", () => {',
        `  writeFileSync(${JSON.stringify(join(dir, 'input.json'))}, input);`,
        `  console.log("working");`,
        `  console.log(JSON.stringify({ glbPath: ${JSON.stringify(glbPath)}, stats: { weaponClass: "sniper" }, attach: { grip: [0, 0, 0], muzzle: [0, 0.02, -0.9] } }));`,
        '});',
      ].join('\n'),
    );
    const env = testEnv({ FORGE_BPY_CMD: `"${process.execPath}" "${script}"` });
    const w = await bpyGenerator.generate('scrap sniper rifle', testCtx(env));
    expect(JSON.parse(readFileSync(join(dir, 'input.json'), 'utf8'))).toEqual({ prompt: 'scrap sniper rifle', triBudget: TRI_BUDGET_MAX });
    expect(w.mode).toBe('live');
    expect(w.tris).toBeLessThanOrEqual(TRI_BUDGET_MAX);
    expect((await parseGlb(w.glb)).tris).toBe(w.tris);
    expect(w.attach).toEqual({ grip: [0, 0, 0], muzzle: [0, 0.02, -0.9] });
    expect((w.rawStats as { weaponClass: string }).weaponClass).toBe('sniper');
  });

  it('reports a failing command', async () => {
    const env = testEnv({ FORGE_BPY_CMD: `"${process.execPath}" -e "process.exit(3)"` });
    await expect(bpyGenerator.generate('pistol', testCtx(env))).rejects.toThrow(/exited with 3/);
  });
});
