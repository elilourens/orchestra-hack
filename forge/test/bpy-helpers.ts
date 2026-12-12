import { Document, NodeIO } from '@gltf-transform/core';
import type { AssetKind } from '@oh/shared';
import { encodePng } from '../src/geometry/png.ts';
import type { RenderImage } from '../src/bpy/judge.ts';
import type { LlmClient, LlmReply, LlmRequest } from '../src/bpy/llm.ts';
import type { BlenderRunner, BuildOutcome } from '../src/bpy/runner.ts';

export interface FakeMeshOptions {
  min: [number, number, number];
  max: [number, number, number];
  segments?: number;
  materials?: number;
  texture?: boolean;
  generator?: string;
}

export async function fakeTexturedGlb(o: FakeMeshOptions): Promise<Uint8Array> {
  const doc = new Document();
  doc.getRoot().getAsset().generator = o.generator ?? 'Khronos glTF Blender I/O';
  const buf = doc.createBuffer();
  const seg = Math.max(1, o.segments ?? 1);
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const [x0, y0, z0] = o.min;
  const [x1, y1, z1] = o.max;
  for (let i = 0; i < seg; i++) {
    const za = z0 + ((z1 - z0) * i) / seg;
    const zb = z0 + ((z1 - z0) * (i + 1)) / seg;
    const base = pos.length / 3;
    const c = [
      [x0, y0, za],
      [x1, y0, za],
      [x1, y1, za],
      [x0, y1, za],
      [x0, y0, zb],
      [x1, y0, zb],
      [x1, y1, zb],
      [x0, y1, zb],
    ];
    for (const p of c) {
      pos.push(p[0]!, p[1]!, p[2]!);
      uv.push((p[0]! - x0) / (x1 - x0 || 1), (p[2]! - z0) / (z1 - z0 || 1));
    }
    const faces = [
      [0, 1, 2, 3],
      [4, 7, 6, 5],
      [0, 4, 5, 1],
      [1, 5, 6, 2],
      [2, 6, 7, 3],
      [3, 7, 4, 0],
    ];
    for (const f of faces) idx.push(base + f[0]!, base + f[1]!, base + f[2]!, base + f[0]!, base + f[2]!, base + f[3]!);
  }
  const mesh = doc.createMesh('m');
  const nMat = Math.max(1, o.materials ?? 1);
  const per = Math.ceil(idx.length / 3 / nMat) * 3;
  const posAcc = doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buf);
  const uvAcc = doc.createAccessor().setType('VEC2').setArray(new Float32Array(uv)).setBuffer(buf);
  const rgb = Uint8Array.from({ length: 4 * 4 * 3 }, (_, i) => (i * 37) % 256);
  const tex = o.texture === false ? null : doc.createTexture('t').setMimeType('image/png').setImage(encodePng(4, 4, rgb));
  for (let m = 0; m < nMat; m++) {
    const part = idx.slice(m * per, (m + 1) * per);
    if (!part.length) continue;
    const mat = doc.createMaterial(`mat${m}`);
    if (tex) mat.setBaseColorTexture(tex);
    const ia = doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(part)).setBuffer(buf);
    mesh.addPrimitive(doc.createPrimitive().setAttribute('POSITION', posAcc).setAttribute('TEXCOORD_0', uvAcc).setIndices(ia).setMaterial(mat));
  }
  const node = doc.createNode('weapon').setMesh(mesh);
  doc.createScene('s').addChild(node);
  return new Uint8Array(await new NodeIO().writeBinary(doc));
}

export function weaponGlbSpec(tris: number): FakeMeshOptions {
  return { min: [-0.03, -0.08, -0.5], max: [0.03, 0.06, 0.12], segments: Math.max(1, Math.round(tris / 12)) };
}

export function characterGlbSpec(tris: number): FakeMeshOptions {
  return { min: [-0.3, 0, -0.15], max: [0.3, 1.76, 0.15], segments: Math.max(1, Math.round(tris / 12)) };
}

export interface ScriptedReply {
  text: string;
  costUsd?: number;
  stopReason?: string;
  error?: Error;
}

export class FakeLlm implements LlmClient {
  readonly requests: LlmRequest[] = [];
  private readonly replies: ScriptedReply[];
  constructor(replies: ScriptedReply[]) {
    this.replies = [...replies];
  }
  async call(req: LlmRequest): Promise<LlmReply> {
    this.requests.push(JSON.parse(JSON.stringify(req)) as LlmRequest);
    const r = this.replies.shift() ?? { text: 'no more scripted replies' };
    if (r.error) throw r.error;
    return {
      text: r.text,
      content: [{ type: 'text', text: r.text, citations: null }] as unknown as LlmReply['content'],
      usage: { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: r.costUsd ?? 0.1,
      ms: 5,
      stopReason: r.stopReason ?? 'end_turn',
      model: req.model,
      attempts: 1,
    };
  }
}

export function scriptReply(code: string, meta: Record<string, unknown> = { name: 'Test Gun', weaponClass: 'rifle' }): string {
  return `Plan: build it.\n\n\`\`\`python\n${code}\n\`\`\`\n\n\`\`\`json\n${JSON.stringify(meta)}\n\`\`\``;
}

export type FakeBuild = Partial<BuildOutcome> & { glbSpec?: FakeMeshOptions; sockets?: Record<string, number[]> };

export class FakeBlender implements BlenderRunner {
  readonly scripts: string[] = [];
  renders = 0;
  private readonly builds: FakeBuild[];
  constructor(builds: FakeBuild[]) {
    this.builds = [...builds];
  }
  async build(code: string, _kind: AssetKind): Promise<BuildOutcome> {
    this.scripts.push(code);
    const b = this.builds.shift() ?? { ok: false, error: 'no more scripted builds' };
    if (b.ok === false) return { ok: false, error: b.error ?? 'failed', traceback: b.traceback ?? 'Traceback: boom', glb: null, result: null, ms: 1 };
    const glb = await fakeTexturedGlb(b.glbSpec ?? weaponGlbSpec(4000));
    return { ok: true, error: '', traceback: '', glb, result: { ok: true, warnings: [], stats: {}, sockets: b.sockets ?? { grip: [0, 0, 0], muzzle: [0, 0.5, 0] } }, ms: 1 };
  }
  async render(_glb: Uint8Array, views: readonly string[]): Promise<RenderImage[]> {
    this.renders++;
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    return views.map(view => ({ view, mime: 'image/jpeg', data: jpg }));
  }
}
