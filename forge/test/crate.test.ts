import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CrateDelivery, type CrateEvent, cratePayload, clampWeapon, isCratePrompt, verifyReceipt } from '@oh/shared';
import { loadForgeEnv } from '../src/env.ts';
import { MemoryCostLog } from '../src/costlog.ts';
import { validateCrateRequest } from '../src/crate.ts';
import { type ForgeServer, createForgeServer } from '../src/server.ts';
import { blockNetwork, tempDir, tempEnvDir } from './helpers.ts';

const KEY = ['crate', 'test', 'receipt', 'key'].join('-');
const OWNER = 'ab'.repeat(32);

let forge: ForgeServer;
let base = '';
let restore: () => void = () => undefined;

beforeAll(async () => {
  restore = blockNetwork();
  const env = loadForgeEnv({ PW_ENV_DIR: tempEnvDir({}), FORGE_MOCK: '1', FORGE_KIT_LIVE: '0', FORGE_RATE_LIMIT: '50', FORGE_RECEIPT_KEY: KEY });
  forge = createForgeServer({ env, cacheDir: tempDir(), costs: new MemoryCostLog(), log: () => undefined });
  const addr = await forge.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${addr.port}/api/forge`;
});

afterAll(async () => {
  await forge.close();
  restore();
});

async function crate(body: unknown): Promise<{ status: number; events: CrateEvent[] }> {
  const res = await fetch(`${base}/crate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const text = await res.text();
  const events = res.ok ? text.split('\n').filter(Boolean).map(l => JSON.parse(l) as CrateEvent) : [];
  return { status: res.status, events };
}

describe('crate request validation', () => {
  it('accepts a well-formed request and lowercases the owner', () => {
    expect(validateCrateRequest({ useId: '17', seed: 99, owner: OWNER.toUpperCase() })).toEqual({ useId: '17', seed: 99, owner: OWNER });
  });

  it('rejects malformed requests', () => {
    for (const bad of [null, [], {}, { useId: 17, seed: 1, owner: OWNER }, { useId: '1x', seed: 1, owner: OWNER }, { useId: '1', seed: -1, owner: OWNER }, { useId: '1', seed: 2 ** 32, owner: OWNER }, { useId: '1', seed: 1.5, owner: OWNER }, { useId: '1', seed: 1, owner: 'abc' }]) {
      expect(() => validateCrateRequest(bad)).toThrow();
    }
  });
});

describe('crate forge under FORGE_MOCK', () => {
  it('streams every stage and delivers a signed, clamped starter weapon for the server seed', async () => {
    const t0 = Date.now();
    const { status, events } = await crate({ useId: '41', seed: 123456, owner: OWNER });
    expect(status).toBe(200);
    const stages = events.filter(e => e.type === 'stage').map(e => (e.type === 'stage' ? e.stage : ''));
    expect(stages).toEqual(['opening', 'concept', 'queued', 'in_progress', 'download']);
    expect(Date.now() - t0).toBeGreaterThan(3000);
    const done = events.at(-1);
    expect(done?.type).toBe('done');
    const d = (done as { type: 'done'; result: CrateDelivery }).result;
    expect(d).toMatchObject({ useId: '41', seed: 123456, source: 'starter', costUsd: 0, conceptUrl: '' });
    expect(isCratePrompt(d.prompt)).toBe(true);
    expect(d.glbUrl).toMatch(/^\/api\/forge\/starter\/weapons\/[a-z0-9-]+\.glb$/);
    expect(clampWeapon(d.stats)).toEqual(d.stats);
    expect(JSON.parse(d.statsJson)).toEqual(d.stats);
    const fields = { kind: 'weapon' as const, owner: OWNER, glbUrl: d.glbUrl, generator: d.generator, payload: cratePayload(d.useId, d.seed, d.prompt, d.statsJson) };
    expect(verifyReceipt(KEY, d.receipt, fields, Date.now())).toBe('ok');
    expect(verifyReceipt(KEY, d.receipt, { ...fields, payload: cratePayload('42', d.seed, d.prompt, d.statsJson) }, Date.now())).toBe('bad_signature');
    expect(verifyReceipt(KEY, d.receipt, { ...fields, payload: d.statsJson }, Date.now())).toBe('bad_signature');
  }, 20_000);

  it('rejects bad bodies and reports pool status without spending', async () => {
    const res = await fetch(`${base}/crate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"useId":"x"}' });
    expect(res.status).toBe(400);
    const st = (await (await fetch(`${base}/crate/status`)).json()) as { pool: number; spentUsd: number; live: boolean };
    expect(st).toMatchObject({ pool: 0, spentUsd: 0, live: false });
    expect((await fetch(`${base}/crate/concept/..%2f..%2fpool.json`)).status).toBe(404);
  });
});
