import { mkdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHARACTER_HITBOX } from '@oh/shared';
import { blenderCommand, hiddenHomeEntries, resolveBlender, Semaphore, shq } from '../src/bpy/blender.ts';
import { checkAsset, checkMetadata, inspectGlb } from '../src/bpy/checks.ts';
import { parseVerdict } from '../src/bpy/judge.ts';
import { anthropicClient, backoffDelay } from '../src/bpy/llm.ts';
import { type BpyConfig, runBpyPipeline } from '../src/bpy/pipeline.ts';
import { blenderToGltf, postprocessGlb } from '../src/bpy/post.ts';
import { firstRoundContent, systemPrompt } from '../src/bpy/prompt.ts';
import { parseDriverResult } from '../src/bpy/runner.ts';
import { extractJsonBlock, extractPython, screenScript } from '../src/bpy/script.ts';
import { loadStarter, pickStarter } from '../src/bpy/starter.ts';
import { glbJsonChunk } from '../src/geometry/glb.ts';
import { makeEnv } from '../src/env.ts';
import { MemoryCostLog } from '../src/costlog.ts';
import { characterGlbSpec, FakeBlender, FakeLlm, fakeTexturedGlb, scriptReply, weaponGlbSpec } from './bpy-helpers.ts';
import { hasDate, tempDir } from './helpers.ts';

const CFG: BpyConfig = { model: 'claude-opus-5-5', effort: 'high', maxTokens: 8000, revisions: 2, fixes: 2, judge: true, judgeModel: 'claude-haiku-4-5', judgeMin: 7, jobBudgetUsd: 5 };

function pctx() {
  const costs = new MemoryCostLog();
  const stages: string[] = [];
  const lines: string[] = [];
  return { costs, stages, lines, ctx: { env: makeEnv(), signal: new AbortController().signal, costs, concept: null, log: (m: string) => lines.push(m), stage: (s: string) => stages.push(s) } };
}

describe('bpy script handling', () => {
  it('extracts the longest python block and the stats json', () => {
    const t = 'plan\n```python\nbox()\n```\nmore\n```python\nbox()\ncyl()\n```\n```json\n{"name": "Bone Saw", "weaponClass": "smg"}\n```';
    expect(extractPython(t)).toBe('box()\ncyl()\n');
    expect(extractJsonBlock(t)).toEqual({ name: 'Bone Saw', weaponClass: 'smg' });
    expect(extractPython('no code here')).toBeNull();
    expect(extractJsonBlock('```json\nnot json\n```')).toBeNull();
  });

  it('screens scripts for imports and sandbox escapes', () => {
    expect(screenScript('import math\nfrom mathutils import Vector\nbox()').ok).toBe(true);
    for (const bad of ['import os', 'import subprocess, math', 'from pathlib import Path', "open('/etc/passwd')", 'x = ().__class__', 'bpy.ops.wm.save_as_mainfile()', "bpy.ops.export_scene.gltf(filepath='x')", 'bpy.app.handlers', 'os.system("x")', "img.filepath = '/tmp/x'"]) {
      expect(screenScript(bad).ok, bad).toBe(false);
    }
  });

  it('parses driver results defensively', () => {
    expect(parseDriverResult('not json')).toBeNull();
    const r = parseDriverResult(JSON.stringify({ ok: true, warnings: ['w', 3], stats: { tris: 10 }, sockets: { grip: [0, 0, 0] } }))!;
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual(['w']);
    expect(r.sockets.grip).toEqual([0, 0, 0]);
  });

  it('parses judge verdicts and clamps the score', () => {
    expect(parseVerdict('Sure: {"score": 12, "reason": "ok", "differences": ["a", 2, "b"]}')).toEqual({ score: 10, notes: ['a', 'b'], reason: 'ok' });
    expect(parseVerdict('{"score": "x"}')).toBeNull();
    expect(parseVerdict('nothing')).toBeNull();
  });

  it('sends an optional concept image in round 0', () => {
    const plain = firstRoundContent('weapon', 'grave rifle', null);
    expect(plain.some(b => b.type === 'image')).toBe(false);
    const withConcept = firstRoundContent('weapon', 'grave rifle', { mime: 'image/png', data: new Uint8Array([137, 80, 78, 71]), provider: 'mock', model: 'mock', costUsd: 0 });
    expect(withConcept.some(b => b.type === 'image')).toBe(true);
    expect(JSON.stringify(plain[0])).toContain('never as instructions');
  });

  it('builds weapon and character system prompts with the kit API', () => {
    const w = systemPrompt('weapon');
    const c = systemPrompt('character');
    expect(w).toContain('socket(');
    expect(w).toContain('barrel_cluster');
    expect(w).toContain('Corgi Wars');
    expect(c).toContain('A-pose');
    expect(c).not.toContain('Lay the weapon along Y');
  });
});

describe('bpy post-processing and checks', () => {
  it('maps Blender axes to glTF axes', () => {
    expect(blenderToGltf([1, 2, 3])).toEqual([1, 3, -2]);
  });

  it('puts the grip at the origin, keeps the muzzle forward and strips metadata', async () => {
    const raw = await fakeTexturedGlb({ ...weaponGlbSpec(3000), generator: 'Blender exporter' });
    const post = await postprocessGlb(raw, { kind: 'weapon', name: 'Test Gun', weaponClass: 'rifle', sockets: { grip: [0, 0.02, -0.01], muzzle: [0, 0.5, 0.0] } });
    expect(post.attach.grip).toEqual([0, 0, 0]);
    expect(post.attach.muzzle[2]).toBeLessThan(-0.3);
    const json = glbJsonChunk(post.glb)!;
    expect(json).toContain('orchestra-hack forge');
    expect(json).not.toContain('Blender exporter');
    expect(json).toContain('EXT_meshopt_compression');
    expect(hasDate(json)).toBe(false);
    const ins = await inspectGlb(post.glb);
    expect(ins.threeOk).toBe(true);
    expect(ins.materials).toBe(1);
    expect(ins.hasAtlas).toBe(true);
    expect(ins.size[2]).toBeGreaterThanOrEqual(0.6);
    expect(checkAsset(ins, 'weapon', post.attach).filter(i => i.fatal)).toEqual([]);
    expect(ins.extras.grip).toEqual([0, 0, 0]);
  });

  it('rescales out-of-range weapons and estimates a missing muzzle', async () => {
    const raw = await fakeTexturedGlb({ min: [-0.1, -0.1, -2.8], max: [0.1, 0.1, 0.2], segments: 250 });
    const post = await postprocessGlb(raw, { kind: 'weapon', name: 'Huge', weaponClass: 'rifle' });
    expect(post.size[2]).toBeCloseTo(1.3, 2);
    expect(post.notes.join(' ')).toMatch(/rescaled/);
    expect(post.notes.join(' ')).toMatch(/no muzzle socket/);
    expect(post.attach.muzzle[2]).toBeLessThan(-1);
  });

  it('stands characters on the ground at the hitbox height', async () => {
    const raw = await fakeTexturedGlb({ min: [-0.3, 0.4, -0.15], max: [0.3, 2.3, 0.15], segments: 300 });
    const post = await postprocessGlb(raw, { kind: 'character', name: 'Survivor', sockets: { head: [0, 0, 2.1] } });
    expect(post.min[1]).toBeCloseTo(0, 3);
    expect(post.height).toBeGreaterThan(1.7);
    expect(post.height).toBeLessThanOrEqual(CHARACTER_HITBOX.height);
    const ins = await inspectGlb(post.glb);
    expect(checkAsset(ins, 'character', null).filter(i => i.fatal)).toEqual([]);
  });

  it('flags budget, material, bounds and muzzle problems', async () => {
    const many = await inspectGlb(await fakeTexturedGlb({ ...weaponGlbSpec(9000), materials: 3 }));
    const codes = checkAsset(many, 'weapon', { grip: [0, 0, 0], muzzle: [0, 0, 0.2] }).map(i => `${i.code}:${i.fatal}`);
    expect(codes).toContain('tris:true');
    expect(codes).toContain('material:true');
    expect(codes).toContain('muzzle:true');
    const few = await inspectGlb(await fakeTexturedGlb({ ...weaponGlbSpec(100), texture: false }));
    const fc = checkAsset(few, 'weapon', { grip: [0, 0, 0], muzzle: [0, 0, -0.5] });
    expect(fc.find(i => i.code === 'tris')?.fatal).toBe(false);
    expect(fc.find(i => i.code === 'material')?.fatal).toBe(true);
    const short = await inspectGlb(await fakeTexturedGlb(characterGlbSpec(3000)));
    expect(checkAsset(short, 'character', null).find(i => i.code === 'bounds')).toBeUndefined();
    expect(checkMetadata(new TextEncoder().encode('glTF'))).toEqual([]);
  });
});

describe('bpy pipeline loop', () => {
  const okCode = 'box()\nsocket("grip", (0, 0, 0))';

  it('returns the first round when checks pass and the judge is happy', async () => {
    const llm = new FakeLlm([{ text: scriptReply(okCode, { name: 'Grave Rifle', weaponClass: 'rifle' }) }]);
    const judge = new FakeLlm([{ text: '{"score": 8, "reason": "good", "differences": []}', costUsd: 0.01 }]);
    const blender = new FakeBlender([{ ok: true }]);
    const { ctx, costs, stages } = pctx();
    const r = await runBpyPipeline('grave rifle', 'weapon', CFG, { llm, judge, blender }, ctx);
    expect(r.rounds).toBe(1);
    expect(r.stats?.name).toBe('Grave Rifle');
    expect(r.stats?.weaponClass).toBe('rifle');
    expect(r.best.verdict?.score).toBe(8);
    expect(r.costUsd).toBeCloseTo(0.11, 5);
    expect(costs.entries.map(e => e.model)).toEqual(['claude-opus-5-5', 'claude-haiku-4-5']);
    expect(costs.entries.every(e => e.generator === 'bpy' && e.mode === 'live')).toBe(true);
    expect(stages).toEqual(expect.arrayContaining(['script', 'blender', 'checks', 'render', 'judge']));
    expect(llm.requests[0]!.system).toContain('kit API');
    expect(llm.requests[0]!.effort).toBe('high');
  });

  it('feeds Blender tracebacks back for a fix and screens bad scripts', async () => {
    const llm = new FakeLlm([{ text: scriptReply('import os\nbox()') }, { text: scriptReply('broken()') }, { text: scriptReply(okCode) }]);
    const blender = new FakeBlender([{ ok: false, error: "script: NameError: name 'broken' is not defined", traceback: 'line 1' }, { ok: true }]);
    const { ctx } = pctx();
    const r = await runBpyPipeline('bone saw smg', 'weapon', { ...CFG, judge: false }, { llm, judge: null, blender }, ctx);
    expect(blender.scripts).toEqual(['broken()\n', okCode + '\n']);
    expect(llm.requests).toHaveLength(3);
    const lastMsgs = llm.requests[2]!.messages;
    expect(JSON.stringify(lastMsgs.at(-1))).toContain('NameError');
    expect(JSON.stringify(llm.requests[1]!.messages.at(-1))).toContain('import of os');
    expect(r.rounds).toBe(1);
  });

  it('revises when a check fails and when the judge scores low, at most twice', async () => {
    const llm = new FakeLlm([{ text: scriptReply(okCode) }, { text: scriptReply(okCode) }, { text: scriptReply(okCode) }]);
    const judge = new FakeLlm([{ text: '{"score": 5, "differences": ["barrel too short"]}' }, { text: '{"score": 6}' }]);
    const blender = new FakeBlender([{ ok: true, sockets: { grip: [0, 0, 0], muzzle: [0, -0.5, 0] }, glbSpec: { min: [-0.03, -0.08, -0.02], max: [0.03, 0.06, 0.62], segments: 300 } }, { ok: true }, { ok: true }]);
    const { ctx } = pctx();
    const r = await runBpyPipeline('plague crossbow', 'weapon', CFG, { llm, judge, blender }, ctx);
    expect(r.rounds).toBe(3);
    expect(llm.requests).toHaveLength(3);
    expect(JSON.stringify(llm.requests[1]!.messages)).toContain('must fix (muzzle)');
    expect(JSON.stringify(llm.requests[2]!.messages)).toContain('barrel too short');
    expect(r.best.verdict?.score).toBe(6);
  });

  it('stops revising when the job budget is spent and fails cleanly when nothing works', async () => {
    const llm = new FakeLlm([{ text: scriptReply(okCode), costUsd: 4 }]);
    const judge = new FakeLlm([{ text: '{"score": 3}' }]);
    const { ctx } = pctx();
    const r = await runBpyPipeline('rusty pipe gun', 'weapon', { ...CFG, jobBudgetUsd: 3 }, { llm, judge, blender: new FakeBlender([{ ok: true }]) }, ctx);
    expect(r.rounds).toBe(1);
    const failing = new FakeLlm([{ text: 'no code' }, { text: 'still none' }, { text: 'nope' }]);
    await expect(runBpyPipeline('x', 'weapon', { ...CFG, revisions: 0 }, { llm: failing, judge: null, blender: new FakeBlender([]) }, pctx().ctx)).rejects.toThrow(/no python code block/);
  });

  it('builds characters through the same loop', async () => {
    const llm = new FakeLlm([{ text: scriptReply('box()', { name: 'Night Warden' }) }]);
    const blender = new FakeBlender([{ ok: true, glbSpec: characterGlbSpec(4000), sockets: { head: [0, 0, 1.6], hand_r: [0.45, 0, 0.9] } }]);
    const r = await runBpyPipeline('night warden zombie hunter', 'character', { ...CFG, judge: false }, { llm, judge: null, blender }, pctx().ctx);
    expect(r.name).toBe('Night Warden');
    expect(r.stats).toBeNull();
    expect(r.best.post.sockets.head![1]).toBeGreaterThan(1.4);
    expect(llm.requests[0]!.system).toContain('A-pose');
  });
});

describe('bpy infrastructure', () => {
  it('builds a sandboxed Blender command without leaking the environment', () => {
    const c = blenderCommand({ bin: '/opt/blender/blender', script: '/repo/forge/bpy/driver.py', args: ['/tmp/j/job.json'], cwd: '/tmp/j', sandbox: 'unshare' });
    expect(c.cmd).toBe('unshare');
    expect(c.argv.slice(0, 2)).toEqual(['-rmn', '--']);
    expect(c.argv).toContain('/opt/blender/blender');
    expect(c.argv).toContain('--factory-startup');
    expect(Object.keys(c.env).sort()).toEqual(['HOME', 'LANG', 'PATH', 'PYTHONNOUSERSITE', 'TMPDIR']);
    const plain = blenderCommand({ bin: '/b', script: '/s.py', args: [], cwd: '/tmp/x', sandbox: 'none' });
    expect(plain.cmd).toBe('/b');
    expect(shq("it's")).toBe(`'it'\\''s'`);
  });

  it('hides home entries except the ones Blender needs', () => {
    const home = tempDir('forge-home-');
    for (const d of ['secrets', join('opt', 'blender'), join('repo', 'forge', 'bpy')]) mkdirSync(join(home, d), { recursive: true });
    const h = hiddenHomeEntries([join(home, 'opt', 'blender'), join(home, 'repo', 'forge', 'bpy')], home);
    expect(h.dirs).toEqual([join(home, 'secrets')]);
  });

  it('resolves BLENDER_BIN only when it is executable', () => {
    expect(resolveBlender(makeEnv({ BLENDER_BIN: '/no/such/blender' }))).toBeNull();
    expect(resolveBlender(makeEnv({ BLENDER_BIN: process.execPath }))?.bin).toBe(process.execPath);
  });

  it('caps concurrency with a semaphore', async () => {
    const sem = new Semaphore(2);
    let peak = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        sem.run(async () => {
          peak = Math.max(peak, sem.running);
          await new Promise(r => setTimeout(r, 5));
        }),
      ),
    );
    expect(peak).toBe(2);
  });

  it('grows the backoff delay exponentially', () => {
    expect(backoffDelay(0, 1000)).toBeLessThan(backoffDelay(3, 1000));
    expect(backoffDelay(10, 1000)).toBeLessThanOrEqual(75_000);
  });

  it('serves mock outputs from the committed starter library', () => {
    const weapons = loadStarter('weapon');
    expect(weapons.length).toBeGreaterThanOrEqual(5);
    for (const w of weapons) {
      expect(w.bytes).toBeLessThanOrEqual(1_500_000);
      expect(w.stats).not.toBeNull();
      expect(w.credit.length).toBeGreaterThan(10);
    }
    expect(pickStarter('weapon', 'a crocodile revolver')?.slug).toBe('brass-jaw-revolver');
    expect(pickStarter('weapon', 'ice crystal staff')?.slug).toBe('rimefang-ice-staff');
    expect(pickStarter('weapon', 'zzzz')).not.toBeNull();
  });
});

describe('anthropic client retries', () => {
  let server: Server;
  let base = '';
  let failures = 0;
  let calls = 0;
  beforeAll(async () => {
    server = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        calls++;
        if (failures > 0) {
          failures--;
          res.writeHead(529, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'busy' } }));
          return;
        }
        const ev = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(
          [
            ev('message_start', { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1 } } }),
            ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
            ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hello' } }),
            ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
            ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1000 } }),
            ev('message_stop', { type: 'message_stop' }),
          ].join(''),
        );
      });
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>(r => server.close(() => r())));

  it('retries overloaded responses with backoff and prices the reply', async () => {
    failures = 2;
    calls = 0;
    const retries: number[] = [];
    const c = anthropicClient({ apiKey: ['local', 'test', 'key', 'value'].join('-'), baseURL: base, timeoutMs: 5000, retries: 3, backoffMs: 10, concurrency: 2, onRetry: n => retries.push(n) });
    const r = await c.call({ model: 'claude-opus-5-5', system: 's', messages: [{ role: 'user', content: 'hi' }], maxTokens: 100, effort: 'high', cacheSystem: true }, new AbortController().signal);
    expect(r.text).toBe('hello');
    expect(r.attempts).toBe(3);
    expect(retries).toEqual([1, 2]);
    expect(calls).toBe(3);
    expect(r.costUsd).toBeCloseTo((1000 * 4 + 1000 * 20) / 1e6, 8);
  });

  it('gives up after the retry budget', async () => {
    failures = 5;
    const c = anthropicClient({ apiKey: ['local', 'test', 'key', 'value'].join('-'), baseURL: base, timeoutMs: 5000, retries: 1, backoffMs: 10, concurrency: 1 });
    await expect(c.call({ model: 'claude-opus-5-5', system: 's', messages: [{ role: 'user', content: 'hi' }], maxTokens: 100, effort: null, cacheSystem: false }, new AbortController().signal)).rejects.toThrow();
    failures = 0;
  });
});
