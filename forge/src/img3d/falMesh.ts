import { createFalClient, type FalClient } from '@fal-ai/client';
import { Logger, NodeIO, type Document, type Mesh, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, flatten, join, prune, simplify, textureCompress, transformMesh, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

export type FalMeshKind = 'weapon' | 'character';
export type FalMeshEndpointKey = 'rodinFast' | 'hunyuanPro' | 'lowPoly' | 'meshyT25';

export interface FalMeshEndpoint {
  key: FalMeshEndpointKey;
  id: string;
  label: string;
  maxViews: number;
  price(views: number): number;
  input(imageUrls: string[], o: { seed: number; targetTris: number }): Record<string, unknown>;
  glbUrl(data: unknown): string | undefined;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const urlOf = (v: unknown): string | undefined => {
  const u = obj(v).url;
  return typeof u === 'string' ? u : undefined;
};

export const FAL_MESH_ENDPOINTS: Record<FalMeshEndpointKey, FalMeshEndpoint> = {
  rodinFast: {
    key: 'rodinFast',
    id: 'fal-ai/hyper3d/rodin/v2.5/fast',
    label: 'Hyper3D Rodin Gen-2.5 fast',
    maxViews: 5,
    price: () => 0.1,
    input: (urls, o) => ({
      image_urls: urls,
      tier: 'Gen-2.5-Low',
      quality_mesh_option: '8K Triangle',
      material: 'PBR',
      geometry_file_format: 'glb',
      seed: o.seed,
    }),
    glbUrl: (d) => urlOf(obj(d).model_mesh),
  },
  hunyuanPro: {
    key: 'hunyuanPro',
    id: 'fal-ai/hunyuan-3d/v3.1/pro/image-to-3d',
    label: 'Hunyuan3D 3.1 Pro',
    maxViews: 1,
    price: () => 0.5,
    input: (urls) => ({ input_image_url: urls[0], generate_type: 'Normal', enable_pbr: false }),
    glbUrl: (d) => urlOf(obj(d).model_glb) ?? urlOf(obj(obj(d).model_urls).glb),
  },
  lowPoly: {
    key: 'lowPoly',
    id: 'hyper3d/lowpoly/image-to-3d',
    label: 'Hyper3D Low Poly',
    maxViews: 5,
    price: () => 0.2,
    input: (urls, o) => ({
      image_urls: urls,
      face_count: Math.max(200, Math.min(10000, o.targetTris)),
      mesh_mode: 'Raw',
      material: 'PBR',
      resolution: 'Basic',
      texture_mode: 'medium',
      geometry_file_format: 'glb',
    }),
    glbUrl: (d) => urlOf(obj(d).model_mesh),
  },
  meshyT25: {
    key: 'meshyT25',
    id: 'meshy/t2.5/image-to-3d',
    label: 'Meshy T2.5 Smart Topology',
    maxViews: 1,
    price: () => 0.6,
    input: (urls, o) => ({
      image_url: urls[0],
      target_polycount: Math.max(100, Math.min(30000, o.targetTris)),
      should_texture: true,
      enable_pbr: false,
      enable_rigging: false,
      enable_animation: false,
    }),
    glbUrl: (d) => urlOf(obj(d).model_glb) ?? urlOf(obj(obj(d).model_urls).glb),
  },
};

export interface FalMeshPreset {
  primary: FalMeshEndpointKey;
  fallback: FalMeshEndpointKey;
  quality: FalMeshEndpointKey;
}

export const FAL_MESH_DEFAULTS: Record<FalMeshKind, FalMeshPreset> = {
  weapon: { primary: 'rodinFast', fallback: 'hunyuanPro', quality: 'rodinFast' },
  character: { primary: 'hunyuanPro', fallback: 'rodinFast', quality: 'hunyuanPro' },
};

export type FalMeshImage = string | Uint8Array | { data: Uint8Array; mime: string };

export interface FalMeshProgress {
  stage: 'upload' | 'queued' | 'in_progress' | 'completed' | 'download' | 'postprocess';
  requestId?: string;
  queuePosition?: number;
  log?: string;
}

export interface FalMeshRequest {
  image: FalMeshImage;
  extraViews?: FalMeshImage[];
  kind: FalMeshKind;
  melee?: boolean;
  endpoint?: FalMeshEndpointKey;
  preset?: 'primary' | 'fallback' | 'quality';
  seed?: number;
  targetTris?: number;
  textureSize?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (p: FalMeshProgress) => void;
  onSubmit?: (info: { endpointId: string; requestId: string; input: Record<string, unknown>; priceUsd: number }) => void;
  fetch?: typeof fetch;
  secret?: string;
  weaponLength?: number;
}

export interface FalMeshStats {
  tris: number;
  bytes: number;
  textures: { slot: string; width: number; height: number; mime: string }[];
  dims: [number, number, number];
  symmetryError: number;
}

export interface FalMeshResult {
  endpointId: string;
  endpointKey: FalMeshEndpointKey;
  requestId: string;
  input: Record<string, unknown>;
  costUsd: number;
  latencyMs: number;
  rawUrl: string;
  rawGlb: Uint8Array;
  rawTris: number;
  glb: Uint8Array;
  stats: FalMeshStats;
}

export type FalMeshErrorKind = 'config' | 'upload' | 'provider' | 'timeout' | 'aborted' | 'output' | 'postprocess';

export class FalMeshError extends Error {
  readonly kind: FalMeshErrorKind;
  readonly requestId: string | undefined;
  constructor(message: string, kind: FalMeshErrorKind, requestId?: string) {
    super(message);
    this.name = 'FalMeshError';
    this.kind = kind;
    this.requestId = requestId;
  }
}

export type FalMeshClient = Pick<FalClient, 'subscribe' | 'storage' | 'queue'>;

const clients = new Map<string, FalClient>();

export function falMeshClient(key: string | null | undefined): FalMeshClient {
  if (!key) throw new FalMeshError('FAL_KEY is not set', 'config');
  let c = clients.get(key);
  if (!c) {
    c = createFalClient({ credentials: key });
    clients.set(key, c);
  }
  return c;
}

let secret: string | null = null;

function scrub(s: string): string {
  return secret && secret.length >= 6 ? s.split(secret).join('***') : s;
}

function sniffMime(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return 'image/webp';
  return 'application/octet-stream';
}

async function toUrl(fal: FalMeshClient, img: FalMeshImage): Promise<string> {
  if (typeof img === 'string') return img;
  const data = img instanceof Uint8Array ? img : img.data;
  const mime = img instanceof Uint8Array ? sniffMime(img) : img.mime;
  try {
    return await fal.storage.upload(new Blob([new Uint8Array(data)], { type: mime }));
  } catch (e) {
    throw new FalMeshError(`fal storage upload failed: ${scrub(String((e as Error)?.message ?? e))}`, 'upload');
  }
}

export function falMeshPrice(key: FalMeshEndpointKey, views = 1): number {
  return FAL_MESH_ENDPOINTS[key].price(views);
}

export async function generateFalMesh(req: FalMeshRequest, fal: FalMeshClient): Promise<FalMeshResult> {
  if (req.secret) secret = req.secret;
  const ep = FAL_MESH_ENDPOINTS[req.endpoint ?? FAL_MESH_DEFAULTS[req.kind][req.preset ?? 'primary']];
  const targetTris = req.targetTris ?? 8000;
  const progress = req.onProgress ?? (() => {});
  const t0 = Date.now();
  progress({ stage: 'upload' });
  const images = [req.image, ...(req.extraViews ?? [])].slice(0, ep.maxViews);
  const urls: string[] = [];
  for (const im of images) urls.push(await toUrl(fal, im));
  const input = ep.input(urls, { seed: req.seed ?? 42, targetTris });
  const priceUsd = ep.price(urls.length);
  let requestId = '';
  let lastLog = 0;
  let data: unknown;
  try {
    const res = await fal.subscribe(ep.id, {
      input,
      logs: true,
      timeout: req.timeoutMs ?? 600_000,
      ...(req.signal ? { abortSignal: req.signal } : {}),
      onEnqueue: (id) => {
        requestId = id;
        req.onSubmit?.({ endpointId: ep.id, requestId: id, input, priceUsd });
        progress({ stage: 'queued', requestId: id });
      },
      onQueueUpdate: (s) => {
        if (s.status === 'IN_QUEUE') progress({ stage: 'queued', requestId, queuePosition: s.queue_position });
        if (s.status === 'IN_PROGRESS' || s.status === 'COMPLETED') {
          const logs = s.logs ?? [];
          for (const l of logs.slice(lastLog)) progress({ stage: s.status === 'COMPLETED' ? 'completed' : 'in_progress', requestId, log: l.message });
          lastLog = logs.length;
          if (!logs.length) progress({ stage: s.status === 'COMPLETED' ? 'completed' : 'in_progress', requestId });
        }
      },
    });
    data = res.data;
    requestId = res.requestId || requestId;
  } catch (e) {
    const msg = scrub(String((e as Error)?.message ?? e));
    if (req.signal?.aborted) {
      if (requestId) await fal.queue.cancel(ep.id, { requestId }).catch(() => {});
      throw new FalMeshError(`fal ${ep.id} aborted`, 'aborted', requestId);
    }
    throw new FalMeshError(`fal ${ep.id}: ${msg}`, /timed out/i.test(msg) ? 'timeout' : 'provider', requestId);
  }
  const rawUrl = ep.glbUrl(data);
  if (!rawUrl) throw new FalMeshError(`fal ${ep.id}: no GLB in the result (${Object.keys(obj(data)).join(', ')})`, 'output', requestId);
  progress({ stage: 'download', requestId });
  const r = await (req.fetch ?? fetch)(rawUrl, req.signal ? { signal: req.signal } : {});
  if (!r.ok) throw new FalMeshError(`fal ${ep.id}: download failed with HTTP ${r.status}`, 'output', requestId);
  const rawGlb = new Uint8Array(await r.arrayBuffer());
  if (String.fromCharCode(...rawGlb.subarray(0, 4)) !== 'glTF') throw new FalMeshError(`fal ${ep.id}: result is not a GLB`, 'output', requestId);
  const latencyMs = Date.now() - t0;
  progress({ stage: 'postprocess', requestId });
  let ready: { glb: Uint8Array; stats: FalMeshStats; rawTris: number };
  try {
    ready = await makeGameReady(rawGlb, { kind: req.kind, melee: req.melee === true, targetTris, textureSize: req.textureSize ?? 1024, ...(req.weaponLength ? { weaponLength: req.weaponLength } : {}) });
  } catch (e) {
    throw new FalMeshError(`post-processing failed: ${String((e as Error)?.message ?? e)}`, 'postprocess', requestId);
  }
  return {
    endpointId: ep.id,
    endpointKey: ep.key,
    requestId,
    input,
    costUsd: priceUsd,
    latencyMs,
    rawUrl,
    rawGlb,
    rawTris: ready.rawTris,
    glb: ready.glb,
    stats: ready.stats,
  };
}

export async function generateFalMeshWithFallback(req: FalMeshRequest, fal: FalMeshClient): Promise<FalMeshResult> {
  const d = FAL_MESH_DEFAULTS[req.kind];
  try {
    return await generateFalMesh({ ...req, endpoint: req.endpoint ?? d[req.preset ?? 'primary'] }, fal);
  } catch (e) {
    if (e instanceof FalMeshError && (e.kind === 'aborted' || e.kind === 'config')) throw e;
    return generateFalMesh({ ...req, endpoint: d.fallback }, fal);
  }
}

export interface GameReadyOptions {
  kind: FalMeshKind;
  melee?: boolean;
  targetTris?: number;
  maxTris?: number;
  textureSize?: number;
  keepPbrMaps?: boolean;
  weaponLength?: number;
  characterHeight?: number;
}

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const norm = (a: V3): V3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

function rng(seed: number) {
  let a = seed >>> 0;
  return () => ((a = (a + 0x6d2b79f5) >>> 0), ((Math.imul(a ^ (a >>> 15), 1 | a) ^ (a >>> 7)) >>> 0) / 4294967296);
}

function countTris(doc: Document): number {
  let n = 0;
  for (const m of doc.getRoot().listMeshes())
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices();
      const pos = p.getAttribute('POSITION');
      if (p.getMode() === 4) n += idx ? idx.getCount() / 3 : (pos?.getCount() ?? 0) / 3;
    }
  return Math.round(n);
}

function samplePoints(doc: Document, n: number): V3[] {
  const tris: [V3, V3, V3][] = [];
  const areas: number[] = [];
  for (const m of doc.getRoot().listMeshes())
    for (const p of m.listPrimitives()) {
      const pos = p.getAttribute('POSITION');
      if (!pos || p.getMode() !== 4) continue;
      const idx = p.getIndices();
      const count = idx ? idx.getCount() : pos.getCount();
      const v = (i: number): V3 => {
        const o = [0, 0, 0];
        pos.getElement(idx ? idx.getScalar(i) : i, o);
        return [o[0]!, -o[2]!, o[1]!];
      };
      for (let i = 0; i + 2 < count; i += 3) {
        const a = v(i), b = v(i + 1), c = v(i + 2);
        const ar = Math.hypot(...cross(sub(b, a), sub(c, a))) / 2;
        if (ar > 0) {
          tris.push([a, b, c]);
          areas.push(ar);
        }
      }
    }
  const cum: number[] = [];
  let acc = 0;
  for (const a of areas) cum.push((acc += a));
  const r = rng(1);
  const out: V3[] = [];
  for (let k = 0; k < n && tris.length; k++) {
    const t = r() * acc;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid]! < t) lo = mid + 1;
      else hi = mid;
    }
    const [a, b, c] = tris[lo]!;
    let u = r(), w = r();
    if (u + w > 1) {
      u = 1 - u;
      w = 1 - w;
    }
    out.push([a[0] + u * (b[0] - a[0]) + w * (c[0] - a[0]), a[1] + u * (b[1] - a[1]) + w * (c[1] - a[1]), a[2] + u * (b[2] - a[2]) + w * (c[2] - a[2])]);
  }
  return out;
}

class Grid {
  private cells = new Map<string, V3[]>();
  private readonly h: number;
  constructor(pts: V3[], h: number) {
    this.h = h;
    for (const p of pts) {
      const k = this.key(p);
      const c = this.cells.get(k);
      if (c) c.push(p);
      else this.cells.set(k, [p]);
    }
  }
  private key(p: V3) {
    return `${Math.floor(p[0] / this.h)},${Math.floor(p[1] / this.h)},${Math.floor(p[2] / this.h)}`;
  }
  nearest(q: V3, cap: number): number {
    const cx = Math.floor(q[0] / this.h), cy = Math.floor(q[1] / this.h), cz = Math.floor(q[2] / this.h);
    let best = cap * cap;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const c = this.cells.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!c) continue;
          for (const p of c) {
            const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
            if (d < best) best = d;
          }
        }
    return Math.sqrt(best);
  }
}

function symmetryPlane(pts: V3[], cands: V3[]): { n: V3; err: number } {
  const c = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length, a[2] + p[2] / pts.length] as V3, [0, 0, 0] as V3);
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of pts)
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i]!, p[i]!);
      hi[i] = Math.max(hi[i]!, p[i]!);
    }
  const diag = Math.hypot(...sub(hi, lo));
  const cap = 0.2 * diag;
  const grid = new Grid(pts, diag / 25);
  const subset = pts.filter((_, i) => i % Math.max(1, Math.floor(pts.length / 1200)) === 0);
  const score = (n: V3) => {
    let s = 0;
    for (const p of subset) {
      const d = 2 * dot(sub(p, c), n);
      s += grid.nearest(sub(p, scale(n, d)), cap);
    }
    return s / subset.length;
  };
  let best: V3 = cands[0] ?? [1, 0, 0], bs = Infinity;
  for (const n of cands) {
    const s = score(n);
    if (s < bs) {
      bs = s;
      best = n;
    }
  }
  const r = rng(7);
  for (const step of [0.08, 0.03, 0.01])
    for (let k = 0; k < 40; k++) {
      const g = () => (r() + r() + r() - 1.5) * 2 * step;
      const n = norm([best[0] + g(), best[1] + g(), best[2] + g()]);
      const s = score(n);
      if (s < bs) {
      bs = s;
      best = n;
    }
    }
  return { n: best, err: bs / diag };
}

function hemisphere(count: number): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const phi = Math.acos(1 - 2 * t);
    const th = Math.PI * (1 + Math.sqrt(5)) * i;
    const v: V3 = [Math.cos(th) * Math.sin(phi), Math.sin(th) * Math.sin(phi), Math.cos(phi)];
    if (v[2] >= 0) out.push(v);
  }
  return out;
}

function principalAxis(pts: V3[], normal: V3): V3 {
  const c = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length, a[2] + p[2] / pts.length] as V3, [0, 0, 0] as V3);
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of pts) {
    let q = sub(p, c);
    q = sub(q, scale(normal, dot(q, normal)));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i * 3 + j]! += q[i]! * q[j]!;
  }
  let v: V3 = norm(cross(normal, Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  for (let it = 0; it < 100; it++) {
    const e = (i: number): number => m[i]!;
    const w: V3 = [e(0) * v[0] + e(1) * v[1] + e(2) * v[2], e(3) * v[0] + e(4) * v[1] + e(5) * v[2], e(6) * v[0] + e(7) * v[1] + e(8) * v[2]];
    v = norm(sub(w, scale(normal, dot(w, normal))));
  }
  return v;
}

function orientation(pts: V3[], kind: FalMeshKind, melee: boolean): { R: [V3, V3, V3]; err: number } {
  let X: V3, Y: V3, Z: V3;
  let err: number;
  if (kind === 'character') {
    Z = [0, 0, 1];
    const cands: V3[] = [];
    for (let i = 0; i < 180; i++) cands.push([Math.cos((i * Math.PI) / 180), Math.sin((i * Math.PI) / 180), 0]);
    const s = symmetryPlane(pts, cands);
    err = s.err;
    X = norm(sub(s.n, scale(Z, dot(s.n, Z))));
    Y = cross(Z, X);
    if (Y[1] > 0) Y = scale(Y, -1);
    X = cross(Y, Z);
  } else {
    const s = symmetryPlane(pts, hemisphere(1600));
    err = s.err;
    X = s.n;
    Y = principalAxis(pts, X);
    Z = cross(X, Y);
    if (Z[2] < 0) Z = scale(Z, -1);
    X = cross(Y, Z);
    const c = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length, a[2] + p[2] / pts.length] as V3, [0, 0, 0] as V3);
    const ys = pts.map((p) => dot(sub(p, c), Y));
    const zs = pts.map((p) => dot(sub(p, c), Z));
    const ymin = Math.min(...ys), ymax = Math.max(...ys);
    let flip: boolean;
    if (melee) {
      const mid = (ymin + ymax) / 2;
      flip = ys.filter((y) => y > mid).length < ys.filter((y) => y < mid).length;
    } else {
      const zmin = Math.min(...zs), zmax = Math.max(...zs);
      const low = ys.filter((_, i) => zs[i]! <= zmin + 0.2 * (zmax - zmin));
      const gy = low.reduce((a, b) => a + b, 0) / Math.max(1, low.length);
      flip = ymax - gy < gy - ymin;
    }
    if (flip) {
      Y = scale(Y, -1);
      X = scale(X, -1);
    }
  }
  return { R: [X, Y, Z], err };
}

function placement(pts: V3[], kind: FalMeshKind, melee: boolean, len: number, height: number): { s: number; off: V3; dims: V3 } {
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of pts)
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i]!, p[i]!);
      hi[i] = Math.max(hi[i]!, p[i]!);
    }
  const size = sub(hi, lo);
  if (kind === 'character') {
    const s = height / size[2];
    return { s, off: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]], dims: scale(size, s) };
  }
  const s = len / Math.max(...size);
  if (melee) return { s, off: [(lo[0] + hi[0]) / 2, lo[1] + 0.15 * size[1], (lo[2] + hi[2]) / 2], dims: scale(size, s) };
  const low = pts.filter((p) => p[2] <= lo[2] + 0.2 * size[2]);
  const gx = low.reduce((a, p) => a + p[0], 0) / low.length;
  const gy = low.reduce((a, p) => a + p[1], 0) / low.length;
  return { s, off: [gx, gy, (lo[2] + hi[2]) / 2], dims: scale(size, s) };
}

function bakeNodeTransforms(doc: Document): void {
  const seen = new Set<Mesh>();
  const jobs: [Mesh, ReturnType<Node['getWorldMatrix']>][] = [];
  for (const node of doc.getRoot().listNodes()) {
    let mesh = node.getMesh();
    if (!mesh) continue;
    if (seen.has(mesh)) {
      mesh = mesh.clone();
      node.setMesh(mesh);
    }
    seen.add(mesh);
    jobs.push([mesh, node.getWorldMatrix()]);
  }
  for (const [mesh, m] of jobs) transformMesh(mesh, m);
  for (const node of doc.getRoot().listNodes()) node.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
}

export async function makeGameReady(glb: Uint8Array, o: GameReadyOptions): Promise<{ glb: Uint8Array; stats: FalMeshStats; rawTris: number }> {
  const targetTris = o.targetTris ?? 8000;
  const maxTris = o.maxTris ?? 10000;
  const texSize = o.textureSize ?? 1024;
  const melee = !!o.melee;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.readBinary(glb);
  doc.setLogger(new Logger(Logger.Verbosity.WARN));
  const rawTris = countTris(doc);
  await doc.transform(flatten());
  bakeNodeTransforms(doc);
  await doc.transform(dedup(), join(), weld());
  const tris = countTris(doc);
  if (tris > maxTris) {
    await MeshoptSimplifier.ready;
    let ratio = targetTris / tris;
    for (const error of [0.01, 0.05, 0.2]) {
      await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error }));
      if (countTris(doc) <= maxTris) break;
      ratio = targetTris / countTris(doc);
    }
  }
  for (const m of doc.getRoot().listMaterials()) {
    m.setAlphaMode('OPAQUE').setDoubleSided(false);
    if (!o.keepPbrMaps) {
      m.setNormalTexture(null).setOcclusionTexture(null).setMetallicRoughnessTexture(null).setMetallicFactor(0).setRoughnessFactor(0.85);
    }
  }
  await doc.transform(prune());
  await doc.transform(
    textureCompress({ encoder: sharp, resize: [texSize, texSize], targetFormat: 'jpeg', quality: 88, slots: /^(baseColorTexture|emissiveTexture)$/ }),
    textureCompress({ encoder: sharp, resize: [texSize, texSize] }),
  );
  const pts = samplePoints(doc, 6000);
  const { R, err } = orientation(pts, o.kind, melee);
  const rotated = pts.map((p) => [dot(R[0], p), dot(R[1], p), dot(R[2], p)] as V3);
  const { s, off, dims } = placement(rotated, o.kind, melee, o.weaponLength ?? 1, o.characterHeight ?? 1.8);
  const C: V3[] = [
    [1, 0, 0],
    [0, 0, -1],
    [0, 1, 0],
  ];
  const c = (a: number, b: number): number => C[a]![b]!;
  const r = (a: number, b: number): number => R[a]![b]!;
  const M3 = [0, 1, 2].map(i =>
    [0, 1, 2].map(j => {
      let v = 0;
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) v += c(a, i) * r(a, b) * c(b, j);
      return v * s;
    }),
  );
  const mm = (i: number, j: number): number => M3[i]![j]!;
  const t = [0, 1, 2].map(i => -s * (c(0, i) * off[0] + c(1, i) * off[1] + c(2, i) * off[2]));
  const mat = [mm(0, 0), mm(1, 0), mm(2, 0), 0, mm(0, 1), mm(1, 1), mm(2, 1), 0, mm(0, 2), mm(1, 2), mm(2, 2), 0, t[0]!, t[1]!, t[2]!, 1];
  for (const mesh of doc.getRoot().listMeshes()) transformMesh(mesh, mat as unknown as Parameters<typeof transformMesh>[1]);
  await doc.transform(prune());
  const out = await io.writeBinary(doc);
  const textures = [];
  for (const m of doc.getRoot().listMaterials()) {
    const slots: [string, ReturnType<typeof m.getBaseColorTexture>][] = [
      ['baseColor', m.getBaseColorTexture()],
      ['emissive', m.getEmissiveTexture()],
      ['normal', m.getNormalTexture()],
      ['metallicRoughness', m.getMetallicRoughnessTexture()],
      ['occlusion', m.getOcclusionTexture()],
    ];
    for (const [slot, tex] of slots) {
      const size = tex?.getSize();
      if (tex && size) textures.push({ slot, width: size[0], height: size[1], mime: tex.getMimeType() });
    }
  }
  return {
    glb: out,
    rawTris,
    stats: { tris: countTris(doc), bytes: out.byteLength, textures, dims: [dims[0], dims[1], dims[2]], symmetryError: err },
  };
}
