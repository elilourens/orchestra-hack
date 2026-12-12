import { isGlb } from '../geometry/glb.ts';

export interface Img3dOptions {
  seed?: number;
  texture?: boolean;
  faceTarget?: number;
}

export interface FalEndpoint {
  id: string;
  label: string;
  priceNote: string;
  cost(o: Img3dOptions): number;
  input(image: string, o: Img3dOptions): Record<string, unknown>;
  glbUrl(data: unknown): string | undefined;
  textured(o: Img3dOptions): boolean;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const urlOf = (v: unknown): string | undefined => {
  const u = obj(v).url;
  return typeof u === 'string' ? u : undefined;
};
const withSeed = (body: Obj, key: string, o: Img3dOptions): Obj => {
  if (o.seed !== undefined) body[key] = o.seed;
  return body;
};
const tex = (o: Img3dOptions): boolean => o.texture !== false;

export const FAL_ENDPOINTS: Record<string, FalEndpoint> = {
  trellis: {
    id: 'fal-ai/trellis',
    label: 'TRELLIS',
    priceNote: '$0.02 per generation',
    cost: () => 0.02,
    input: (img, o) => withSeed({ image_url: img, texture_size: 512, mesh_simplify: 0.95 }, 'seed', o),
    glbUrl: d => urlOf(obj(d).model_mesh),
    textured: () => true,
  },
  trellis2: {
    id: 'fal-ai/trellis-2',
    label: 'TRELLIS.2',
    priceNote: '$0.25 (512p) / $0.30 (1024p) / $0.35 (1536p)',
    cost: () => 0.3,
    input: (img, o) =>
      withSeed(
        {
          image_url: img,
          resolution: 1024,
          decimation_target: Math.max(5000, Math.min(2_000_000, (o.faceTarget ?? 30_000) * 2)),
          texture_size: 1024,
          remesh: true,
        },
        'seed',
        o,
      ),
    glbUrl: d => urlOf(obj(d).model_glb),
    textured: () => true,
  },
  hunyuan: {
    id: 'fal-ai/hunyuan-3d/v3.1/pro/image-to-3d',
    label: 'Hunyuan3D 3.1 Pro',
    priceNote: '$0.375 (+$0.15 custom face count)',
    cost: o => 0.375 + (o.faceTarget ? 0.15 : 0),
    input: (img, o) => {
      const body: Obj = { input_image_url: img, generate_type: tex(o) ? 'Normal' : 'Geometry', enable_pbr: false };
      if (o.faceTarget) body.face_count = Math.max(40_000, Math.min(1_500_000, o.faceTarget));
      return body;
    },
    glbUrl: d => urlOf(obj(d).model_glb) ?? urlOf(obj(obj(d).model_urls).glb),
    textured: o => tex(o),
  },
  'hunyuan-rapid': {
    id: 'fal-ai/hunyuan-3d/v3.1/rapid/image-to-3d',
    label: 'Hunyuan3D 3.1 Rapid',
    priceNote: '$0.225',
    cost: () => 0.225,
    input: (img, o) => ({ input_image_url: img, enable_pbr: false, enable_geometry: !tex(o) }),
    glbUrl: d => urlOf(obj(d).model_glb) ?? urlOf(obj(obj(d).model_urls).glb),
    textured: o => tex(o),
  },
  tripo: {
    id: 'tripo3d/h3.1/image-to-3d',
    label: 'Tripo H3.1',
    priceNote: '$0.20 no texture / $0.30 standard texture',
    cost: o => (tex(o) ? 0.3 : 0.2),
    input: (img, o) => {
      const body: Obj = { image_url: img, texture: tex(o), pbr: false, texture_quality: 'standard', geometry_quality: 'standard', quad: false, auto_size: false, orientation: 'default' };
      if (o.faceTarget) body.face_limit = Math.max(1000, Math.min(2_000_000, o.faceTarget));
      return withSeed(body, 'model_seed', o);
    },
    glbUrl: d => urlOf(obj(d).model_mesh) ?? urlOf(obj(obj(d).model_urls).glb),
    textured: o => tex(o),
  },
  'tripo-p1': {
    id: 'tripo3d/p1/image-to-3d',
    label: 'Tripo P1 (low-poly)',
    priceNote: '$0.40 no texture / $0.50 textured',
    cost: o => (tex(o) ? 0.5 : 0.4),
    input: (img, o) => {
      const body: Obj = { image_url: img, texture: tex(o) };
      if (o.faceTarget) body.face_limit = Math.max(48, Math.min(20_000, o.faceTarget));
      return withSeed(body, 'model_seed', o);
    },
    glbUrl: d => urlOf(obj(d).model_mesh) ?? urlOf(obj(obj(d).model_urls).glb),
    textured: o => tex(o),
  },
};

export function findGlbUrl(v: unknown, depth = 0): string | undefined {
  if (depth > 5 || !v) return undefined;
  if (typeof v === 'string') return /^https:\/\/.+\.glb(\?.*)?$/i.test(v) ? v : undefined;
  if (Array.isArray(v)) {
    for (const x of v) {
      const f = findGlbUrl(x, depth + 1);
      if (f) return f;
    }
    return undefined;
  }
  if (typeof v === 'object') {
    for (const x of Object.values(v as Obj)) {
      const f = findGlbUrl(x, depth + 1);
      if (f) return f;
    }
  }
  return undefined;
}

export function resolveFalEndpoint(model: string | undefined): FalEndpoint {
  const key = (model ?? '').trim() || 'trellis2';
  const known = FAL_ENDPOINTS[key] ?? Object.values(FAL_ENDPOINTS).find(e => e.id === key);
  if (known) return known;
  if (/^[\w.-]+\/[\w./-]+$/.test(key)) {
    return { id: key, label: key, priceNote: 'unknown', cost: () => 0, input: (img, o) => withSeed({ image_url: img }, 'seed', o), glbUrl: d => findGlbUrl(d), textured: () => true };
  }
  throw new Error(`unknown fal image-to-3D model "${key}" (aliases: ${Object.keys(FAL_ENDPOINTS).join(', ')})`);
}

export class FalError extends Error {
  readonly retryable: boolean;
  readonly status: number;
  constructor(message: string, retryable = false, status = 0) {
    super(message);
    this.name = 'FalError';
    this.retryable = retryable;
    this.status = status;
  }
}

export interface FalCallOptions extends Img3dOptions {
  key: string;
  model: string;
  baseUrl: string;
  restUrl?: string;
  upload?: boolean;
  timeoutMs: number;
  pollMs: number;
  retries: number;
  signal: AbortSignal;
  log: (msg: string) => void;
  fetch?: typeof fetch;
}

export interface FalResult {
  glb: Uint8Array;
  model: string;
  ms: number;
  costUsd: number;
  textured: boolean;
  requestId: string;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(t);
      reject(new FalError('aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function scrub(msg: string, key: string): string {
  return (key.length >= 6 ? msg.split(key).join('***') : msg).replace(/(Key |Bearer )[A-Za-z0-9._:-]{12,}/g, '$1***');
}

function appId(endpoint: string): string {
  return endpoint.split('/').slice(0, 2).join('/');
}

export async function downloadGlb(url: string, f: typeof fetch, signal: AbortSignal, maxBytes = 200 * 1024 * 1024): Promise<Uint8Array> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new FalError('result url is not a valid URL');
  }
  if (u.protocol !== 'https:') throw new FalError(`refusing non-https result url (${u.protocol})`);
  const res = await f(u, { redirect: 'follow', signal });
  if (!res.ok) throw new FalError(`download failed: HTTP ${res.status}`, res.status >= 500, res.status);
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > maxBytes) throw new FalError(`result file too large (${len} bytes)`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new FalError(`result file too large (${buf.length} bytes)`);
  return buf;
}

export const DEFAULT_FAL_QUEUE_URL = 'https://queue.fal.run';
export const DEFAULT_FAL_REST_URL = 'https://rest.fal.ai';

function extensionOf(mime: string): string {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/webp') return 'webp';
  return 'png';
}

export interface FalUploadOptions {
  key: string;
  restUrl: string;
  signal: AbortSignal;
  fetch?: typeof fetch;
}

export async function falUpload(file: { mime: string; data: Uint8Array }, o: FalUploadOptions): Promise<string> {
  const f = o.fetch ?? fetch;
  const rest = o.restUrl.replace(/\/+$/, '');
  const res = await f(`${rest}/storage/upload/initiate?storage_type=fal-cdn-v3`, {
    method: 'POST',
    headers: { authorization: `Key ${o.key}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ content_type: file.mime, file_name: `concept.${extensionOf(file.mime)}` }),
    signal: o.signal,
  });
  const text = await res.text();
  if (!res.ok) throw new FalError(`fal storage initiate: HTTP ${res.status} ${text.slice(0, 160).replace(/\s+/g, ' ')}`, res.status === 429 || res.status >= 500, res.status);
  let body: Obj;
  try {
    body = obj(JSON.parse(text));
  } catch {
    throw new FalError('fal storage initiate: response is not JSON');
  }
  const uploadUrl = typeof body.upload_url === 'string' ? body.upload_url : '';
  const fileUrl = typeof body.file_url === 'string' ? body.file_url : '';
  if (!uploadUrl.startsWith('https://') || !fileUrl.startsWith('https://')) throw new FalError('fal storage initiate: no https upload_url / file_url in the response');
  const put = await f(uploadUrl, { method: 'PUT', headers: { 'content-type': file.mime }, body: Buffer.from(file.data), signal: o.signal });
  if (!put.ok) throw new FalError(`fal storage upload: HTTP ${put.status}`, put.status >= 500, put.status);
  await put.arrayBuffer().catch(() => undefined);
  return fileUrl;
}

export async function falImageTo3D(image: { mime: string; data: Uint8Array }, o: FalCallOptions): Promise<FalResult> {
  const f = o.fetch ?? fetch;
  const ep = resolveFalEndpoint(o.model);
  const base = o.baseUrl.replace(/\/+$/, '');
  const origin = new URL(base).origin;
  const headers = { authorization: `Key ${o.key}`, 'content-type': 'application/json', accept: 'application/json' };
  const t0 = Date.now();
  let imageUrl = `data:${image.mime};base64,${Buffer.from(image.data).toString('base64')}`;
  if (o.upload !== false) {
    try {
      imageUrl = await falUpload(image, { key: o.key, restUrl: o.restUrl ?? DEFAULT_FAL_REST_URL, signal: o.signal, fetch: f });
      o.log(`img3d: concept image uploaded to fal storage (${image.data.length} bytes)`);
    } catch (e) {
      if (o.signal.aborted) throw e;
      o.log(`img3d: fal storage upload failed (${scrub(String((e as Error)?.message ?? e), o.key)}); sending the image inline`);
    }
  }
  const input = ep.input(imageUrl, o);
  const sameOrigin = (u: unknown, fallback: string): string => (typeof u === 'string' && u.startsWith(`${origin}/`) ? u : fallback);
  const call = async (url: string, init: RequestInit): Promise<Obj> => {
    const res = await f(url, { ...init, headers, signal: o.signal });
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!res.ok) {
      const detail = json ? JSON.stringify(obj(json).detail ?? obj(json).error ?? json).slice(0, 200) : text.slice(0, 120);
      throw new FalError(`fal ${ep.id}: HTTP ${res.status} ${detail}`, res.status === 429 || res.status >= 500, res.status);
    }
    return obj(json);
  };
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= o.retries; attempt++) {
    try {
      const sub = await call(`${base}/${ep.id}`, { method: 'POST', body: JSON.stringify(input) });
      const requestId = typeof sub.request_id === 'string' ? sub.request_id : '';
      if (!requestId) throw new FalError(`fal ${ep.id}: no request_id in the submit response`);
      const fallbackBase = `${base}/${appId(ep.id)}/requests/${encodeURIComponent(requestId)}`;
      const statusUrl = sameOrigin(sub.status_url, `${fallbackBase}/status`);
      const responseUrl = sameOrigin(sub.response_url, fallbackBase);
      const cancelUrl = sameOrigin(sub.cancel_url, `${fallbackBase}/cancel`);
      o.log(`img3d: fal ${ep.id} request ${requestId}`);
      const deadline = Date.now() + o.timeoutMs;
      for (;;) {
        const st = await call(statusUrl, { method: 'GET' });
        const status = String(st.status ?? '');
        if (status === 'COMPLETED') break;
        if (status === 'FAILED' || status === 'ERROR') throw new FalError(`fal ${ep.id}: request failed`);
        if (Date.now() > deadline) {
          await f(cancelUrl, { method: 'PUT', headers, signal: AbortSignal.timeout(5000) }).catch(() => undefined);
          throw new FalError(`fal ${ep.id} timed out after ${Math.round(o.timeoutMs / 1000)} s`, true);
        }
        await sleep(o.pollMs, o.signal);
      }
      const data = await call(responseUrl, { method: 'GET' });
      const url = ep.glbUrl(data.response ?? data) ?? findGlbUrl(data);
      if (!url) throw new FalError(`fal ${ep.id}: no GLB in the result (${Object.keys(data).join(', ')})`);
      const glb = await downloadGlb(url, f, o.signal);
      if (!isGlb(glb)) throw new FalError(`fal ${ep.id}: the result file is not a GLB`);
      return { glb, model: ep.id, ms: Date.now() - t0, costUsd: ep.cost(o), textured: ep.textured(o), requestId };
    } catch (e) {
      lastErr = e;
      if (o.signal.aborted) break;
      const retryable = e instanceof FalError ? e.retryable : /ECONNRESET|ETIMEDOUT|fetch failed|socket hang up/.test(String((e as Error)?.message ?? e));
      o.log(`img3d: fal attempt ${attempt + 1} failed: ${scrub(String((e as Error)?.message ?? e), o.key)}${retryable ? ' (retrying)' : ''}`);
      if (!retryable || attempt >= o.retries) break;
      await sleep(Math.min(5000, o.pollMs * 2), o.signal).catch(() => undefined);
    }
  }
  throw new FalError(scrub(String((lastErr as Error)?.message ?? lastErr), o.key));
}
