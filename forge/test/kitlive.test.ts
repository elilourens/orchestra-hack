import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kitGenerator } from '../src/kit/index.ts';
import { extractAssembly } from '../src/kit/anthropic.ts';
import { parseGlb, testCtx, testEnv } from './helpers.ts';

const ASSEMBLY = {
  v: 1,
  kind: 'weapon',
  name: 'Brass Croc Revolver',
  stats: { weaponClass: 'pistol', fireMode: 'hitscan', auto: false, damage: 40 },
  colors: { primary: '#3f6b3a', brass: '#c9973a' },
  parts: [
    { id: 'body', part: 'q.body_pistol_1' },
    { id: 'barrel', part: 'q.barrel_pistol_1', parent: 'body', at: 'barrel' },
    { id: 'grip', part: 'p.revolver_grip', parent: 'body', at: 'grip' },
    { id: 'snout', part: 'p.croc_snout', parent: 'barrel', at: 'muzzle' },
    { id: 'gear', part: 'p.gear_small', parent: 'body', at: 'left', pos: [0, 0, 0.3] },
    { id: 'ghost', part: 'q.does_not_exist', parent: 'body' },
  ],
  extras: [{ id: 'eye', label: 'eye', parent: 'snout', at: 'top', shapes: [{ type: 'sphere', r: 0.01, material: { color: 'glow' } }] }],
};

let reply = '';
let status = 200;
const seen: { headers: Record<string, unknown>; body: Record<string, unknown> }[] = [];

function sse(text: string): string {
  const ev = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  return [
    ev('message_start', { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1200, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 9000 } } }),
    ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }),
    ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
    ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 800 } }),
    ev('message_stop', { type: 'message_stop' }),
  ].join('');
}

let server: Server;
let base = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      seen.push({ headers: req.headers, body: JSON.parse(body || '{}') as Record<string, unknown> });
      if (status !== 200) {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'bad' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(reply));
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>(r => server.close(() => r())));

const KEY = ['local', 'fake', 'anthropic', 'key', 'for', 'tests'].join('-');

describe('kit live path against a local fake Messages API', () => {
  it('extracts the assembly from prose-wrapped replies', () => {
    expect(extractAssembly(`Here you go:\n\`\`\`json\n${JSON.stringify(ASSEMBLY)}\n\`\`\``)).toMatchObject({ name: 'Brass Croc Revolver' });
    expect(() => extractAssembly('no json here')).toThrow();
  });

  it('assembles the reply, snaps floating parts and logs the cost', async () => {
    reply = JSON.stringify(ASSEMBLY);
    status = 200;
    const env = testEnv({ FORGE_KIT_LIVE: '1', FORGE_ANTHROPIC_BASE_URL: base }, { anthropic: KEY });
    const ctx = testCtx(env);
    const w = await kitGenerator.generate('steampunk crocodile revolver', ctx);
    expect(w.mode).toBe('live');
    expect(w.costUsd).toBeGreaterThan(0);
    expect(w.fit!.ok).toBe(true);
    expect(w.fit!.issues.some(i => i.code === 'orphan' || i.code === 'snapped' || i.code === 'floating')).toBe(true);
    expect((w.rawStats as { weaponClass: string }).weaponClass).toBe('pistol');
    expect((await parseGlb(w.glb)).tris).toBe(w.tris);
    const req = seen.at(-1)!;
    const auth = req.headers['x-api-key'] ?? String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    expect(auth).toBe(KEY);
    expect(req.body.model).toBe('claude-opus-5-5');
    expect(req.body.output_config).toEqual({ effort: 'medium' });
    expect(req.body.stream).toBe(true);
    const entry = ctx.costs.entries.find(e => e.generator === 'kit')!;
    expect(entry).toMatchObject({ mode: 'live', ok: true, tokensOut: 800 });
    expect(ctx.lines.join('\n')).not.toContain(KEY);
  });

  it('falls back to the template on a bad reply', async () => {
    reply = 'I cannot build that.';
    const env = testEnv({ FORGE_KIT_LIVE: '1', FORGE_ANTHROPIC_BASE_URL: base }, { anthropic: KEY });
    const ctx = testCtx(env);
    const w = await kitGenerator.generate('neon smg', ctx);
    expect(w.mode).toBe('mock');
    expect(ctx.lines.some(l => l.includes('live assembly failed'))).toBe(true);
    expect(ctx.costs.entries.some(e => e.mode === 'live' && !e.ok)).toBe(true);
  });

  it('falls back to the template on an HTTP error without leaking the key', async () => {
    status = 400;
    const env = testEnv({ FORGE_KIT_LIVE: '1', FORGE_ANTHROPIC_BASE_URL: base }, { anthropic: KEY });
    const ctx = testCtx(env);
    const w = await kitGenerator.generate('neon smg', ctx);
    status = 200;
    expect(w.mode).toBe('mock');
    expect(ctx.lines.join('\n')).not.toContain(KEY);
  });
});
