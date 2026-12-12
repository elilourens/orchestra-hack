import { afterEach, describe, expect, it } from 'vitest';
import { TRI_BUDGET_MAX, TRI_BUDGET_MIN } from '@oh/shared';
import { img3dGenerator, mockRawMesh } from '../src/generators/img3d.ts';
import { FalError, falImageTo3D, falUpload, resolveFalEndpoint } from '../src/img3d/fal.ts';
import { mockConceptPng } from '../src/concept/index.ts';
import { isGlb } from '../src/geometry/glb.ts';
import type { ConceptImage } from '../src/types.ts';
import { blockNetwork, parseGlb, testCtx, testEnv } from './helpers.ts';

const KEY = ['fal', 'fake', 'key', 'for', 'tests', 'only'].join('-');
const QUEUE = 'https://queue.fal.test';
const REST = 'https://rest.fal.test';

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
}

interface FakeOptions {
  initiateStatus?: number;
  finalStatus?: 'COMPLETED' | 'FAILED';
}

async function fakeFal(o: FakeOptions = {}): Promise<{ fetch: typeof fetch; calls: Call[] }> {
  const glb = await mockRawMesh('frost wyvern crossbow');
  const calls: Call[] = [];
  let polls = 0;
  const json = (v: unknown, status = 200): Response => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = init?.body === undefined || init.body === null ? null : typeof init.body === 'string' ? init.body : `<${Buffer.from(init.body as Uint8Array).length} bytes>`;
    calls.push({ method, url, headers, body });
    if (url === `${REST}/storage/upload/initiate?storage_type=fal-cdn-v3`) {
      if (o.initiateStatus && o.initiateStatus !== 200) return json({ detail: 'nope' }, o.initiateStatus);
      return json({ upload_url: 'https://upload.fal.test/put/abc', file_url: 'https://cdn.fal.test/files/concept.png' });
    }
    if (url === 'https://upload.fal.test/put/abc' && method === 'PUT') return new Response('', { status: 200 });
    if (url === `${QUEUE}/fal-ai/trellis` && method === 'POST') {
      return json({ request_id: 'req-1', status_url: `${QUEUE}/fal-ai/trellis/requests/req-1/status`, response_url: `${QUEUE}/fal-ai/trellis/requests/req-1`, cancel_url: `${QUEUE}/fal-ai/trellis/requests/req-1/cancel` });
    }
    if (url === `${QUEUE}/fal-ai/trellis/requests/req-1/status`) {
      polls++;
      return json({ status: polls < 2 ? 'IN_PROGRESS' : (o.finalStatus ?? 'COMPLETED') });
    }
    if (url === `${QUEUE}/fal-ai/trellis/requests/req-1`) return json({ model_mesh: { url: 'https://cdn.fal.test/files/out.glb' } });
    if (url === 'https://cdn.fal.test/files/out.glb') return new Response(Buffer.from(glb), { status: 200, headers: { 'content-type': 'model/gltf-binary' } });
    return json({ detail: `unexpected ${method} ${url}` }, 404);
  }) as typeof fetch;
  return { fetch: f, calls };
}

const image = { mime: 'image/png', data: mockConceptPng('frost wyvern crossbow', 64) };

function callOpts(f: typeof fetch, lines: string[]) {
  return { key: KEY, model: 'trellis', baseUrl: QUEUE, restUrl: REST, timeoutMs: 10000, pollMs: 1, retries: 0, signal: new AbortController().signal, log: (m: string) => lines.push(m), fetch: f };
}

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

describe('fal queue client (fake transport)', () => {
  it('uploads the concept, submits, polls, fetches the result and downloads the GLB', async () => {
    const { fetch: f, calls } = await fakeFal();
    const lines: string[] = [];
    const r = await falImageTo3D(image, callOpts(f, lines));
    expect(isGlb(r.glb)).toBe(true);
    expect(r).toMatchObject({ model: 'fal-ai/trellis', costUsd: 0.02, requestId: 'req-1' });
    expect(calls.map(c => `${c.method} ${new URL(c.url).host}${new URL(c.url).pathname}`)).toEqual([
      'POST rest.fal.test/storage/upload/initiate',
      'PUT upload.fal.test/put/abc',
      'POST queue.fal.test/fal-ai/trellis',
      'GET queue.fal.test/fal-ai/trellis/requests/req-1/status',
      'GET queue.fal.test/fal-ai/trellis/requests/req-1/status',
      'GET queue.fal.test/fal-ai/trellis/requests/req-1',
      'GET cdn.fal.test/files/out.glb',
    ]);
    expect(calls[0]!.headers.authorization).toBe(`Key ${KEY}`);
    expect(JSON.parse(calls[0]!.body!)).toEqual({ content_type: 'image/png', file_name: 'concept.png' });
    expect(calls[1]!.headers.authorization).toBeUndefined();
    expect(calls[1]!.headers['content-type']).toBe('image/png');
    expect(JSON.parse(calls[2]!.body!)).toMatchObject({ image_url: 'https://cdn.fal.test/files/concept.png' });
    expect(calls[6]!.headers.authorization).toBeUndefined();
    expect(lines.join('\n')).not.toContain(KEY);
  });

  it('sends the image inline when the storage upload fails', async () => {
    const { fetch: f, calls } = await fakeFal({ initiateStatus: 500 });
    const lines: string[] = [];
    await falImageTo3D(image, callOpts(f, lines));
    const submit = calls.find(c => c.url === `${QUEUE}/fal-ai/trellis`)!;
    expect((JSON.parse(submit.body!) as { image_url: string }).image_url.startsWith('data:image/png;base64,')).toBe(true);
    expect(lines.some(l => l.includes('upload failed'))).toBe(true);
  });

  it('reports a failed request without leaking the key', async () => {
    const { fetch: f } = await fakeFal({ finalStatus: 'FAILED' });
    const err = await falImageTo3D(image, callOpts(f, [])).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FalError);
    expect(String((err as Error).message)).toMatch(/failed/);
    expect(String((err as Error).message)).not.toContain(KEY);
  });

  it('rejects storage responses without https urls', async () => {
    const f = (async () => new Response(JSON.stringify({ upload_url: 'http://x', file_url: 'http://y' }), { status: 200 })) as typeof fetch;
    await expect(falUpload(image, { key: KEY, restUrl: REST, signal: new AbortController().signal, fetch: f })).rejects.toThrow(/https/);
  });

  it('resolves model aliases', () => {
    expect(resolveFalEndpoint('trellis').id).toBe('fal-ai/trellis');
    expect(resolveFalEndpoint(undefined).id).toBe('fal-ai/trellis-2');
    expect(resolveFalEndpoint('someone/custom-model').id).toBe('someone/custom-model');
    expect(() => resolveFalEndpoint('not a model')).toThrow(/unknown/);
  });
});

describe('img3d-fal generator', () => {
  it('stays off unless FORGE_IMG3D=fal', async () => {
    restore = blockNetwork();
    const concept: ConceptImage = { ...image, provider: 'mock', model: 'mock-concept', costUsd: 0 };
    const env = testEnv({ FORGE_MOCK: '0' }, { fal: KEY });
    await expect(img3dGenerator.generate('plasma rifle', { ...testCtx(env), mock: false, concept })).rejects.toThrow(/FORGE_IMG3D=fal/);
  });

  it('mock mode never touches the network and lands in the tri budget', async () => {
    restore = blockNetwork();
    const concept: ConceptImage = { ...image, provider: 'mock', model: 'mock-concept', costUsd: 0 };
    const ctx = testCtx(testEnv({ FORGE_IMG3D: 'fal' }, { fal: KEY }), { concept });
    const w = await img3dGenerator.generate('frost wyvern crossbow', ctx);
    expect(w.mode).toBe('mock');
    expect(w.tris).toBeGreaterThanOrEqual(TRI_BUDGET_MIN);
    expect(w.tris).toBeLessThanOrEqual(TRI_BUDGET_MAX);
    expect(ctx.costs.entries.find(e => e.generator === 'img3d-fal')).toMatchObject({ mode: 'mock', usd: 0 });
  });

  it('live path decimates the downloaded mesh into the budget (fake transport)', async () => {
    const { fetch: f } = await fakeFal();
    const real = globalThis.fetch;
    globalThis.fetch = f;
    restore = () => {
      globalThis.fetch = real;
    };
    const concept: ConceptImage = { ...image, provider: 'mock', model: 'mock-concept', costUsd: 0 };
    const env = testEnv({ FORGE_MOCK: '0', FORGE_IMG3D: 'fal', FORGE_IMG3D_MODEL: 'trellis', FORGE_FAL_QUEUE_URL: QUEUE, FORGE_FAL_REST_URL: REST, FORGE_IMG3D_POLL_MS: '100' }, { fal: KEY });
    const ctx = { ...testCtx(env, { concept }), mock: false };
    const w = await img3dGenerator.generate('frost wyvern crossbow', ctx);
    expect(w.mode).toBe('live');
    expect(w.costUsd).toBe(0.02);
    expect(w.tris).toBeGreaterThanOrEqual(TRI_BUDGET_MIN);
    expect(w.tris).toBeLessThanOrEqual(TRI_BUDGET_MAX);
    expect((await parseGlb(w.glb)).tris).toBe(w.tris);
    expect(w.attach.grip).toEqual([0, 0, 0]);
    expect(w.attach.muzzle[2]).toBeLessThan(0);
    expect(ctx.costs.entries.find(e => e.generator === 'img3d-fal')).toMatchObject({ mode: 'live', ok: true, usd: 0.02, model: 'fal-ai/trellis' });
    expect(ctx.lines.some(l => l.includes('decimated'))).toBe(true);
    expect(ctx.lines.join('\n')).not.toContain(KEY);
  });
});
