import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { makeEnv, type ForgeEnv, type ForgeKeys } from '../src/env.ts';
import { MemoryCostLog } from '../src/costlog.ts';
import type { GeneratorContext } from '../src/types.ts';
import type { Piece } from '../src/geometry/mesh.ts';
import { box } from '../src/geometry/prims.ts';
import { compose } from '../src/geometry/math.ts';
import { transformGeom } from '../src/geometry/mesh.ts';

export function tempDir(prefix = 'forge-test-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function testEnv(vars: Record<string, string> = {}, keys: Partial<ForgeKeys> = {}): ForgeEnv {
  return makeEnv({ FORGE_MOCK: '1', FORGE_KIT_LIVE: '0', ...vars }, keys);
}

export function testCtx(env: ForgeEnv, extra: Partial<GeneratorContext> = {}): GeneratorContext & { costs: MemoryCostLog; lines: string[] } {
  const lines: string[] = [];
  return { mock: true, env, log: m => lines.push(m), signal: new AbortController().signal, concept: null, costs: new MemoryCostLog(), lines, ...extra } as GeneratorContext & { costs: MemoryCostLog; lines: string[] };
}

export function boxPiece(size: [number, number, number], center: [number, number, number]): Piece {
  return { mat: { role: 'primary', color: '#808080' }, geom: transformGeom(box(size[0], size[1], size[2]), compose(center, [0, 0, 0], [1, 1, 1])) };
}

export async function parseGlb(bytes: Uint8Array): Promise<{ tris: number; json: Record<string, unknown>; materials: number }> {
  const doc = await new NodeIO().readBinary(bytes);
  let tris = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      tris += (idx ? idx.getCount() : (prim.getAttribute('POSITION')?.getCount() ?? 0)) / 3;
    }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = view.getUint32(12, true);
  const json = JSON.parse(Buffer.from(bytes.subarray(20, 20 + len)).toString('utf8')) as Record<string, unknown>;
  return { tris, json, materials: doc.getRoot().listMaterials().length };
}

const YEAR = '(?:19|20)\\d{2}';
const MONTHS = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
export const DATE_RES = [
  new RegExp(`(?<![\\d.])${YEAR}[-/_.](?:0[1-9]|1[0-2])[-/_.](?:0[1-9]|[12]\\d|3[01])(?!\\d)`),
  new RegExp(`(?<![\\d.])${YEAR}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])(?!\\d)`),
  new RegExp(`(?<![\\d.])\\d{1,2}[-/.]\\d{1,2}[-/.]${YEAR}(?!\\d)`),
  new RegExp(`\\b(?:${MONTHS})\\.?\\s+(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?${YEAR}\\b`, 'i'),
];

export function hasDate(text: string): boolean {
  return DATE_RES.some(re => re.test(text));
}

export function blockNetwork(): () => void {
  const real = globalThis.fetch;
  const guarded = ((input: string | URL | Request, init?: RequestInit) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const host = new URL(href).hostname;
    if (host !== '127.0.0.1' && host !== 'localhost') return Promise.reject(new Error(`network access is blocked in tests (${host})`));
    return real(input, init);
  }) as typeof fetch;
  globalThis.fetch = guarded;
  return () => {
    globalThis.fetch = real;
  };
}

export function tempEnvDir(lines: Record<string, string>): string {
  const dir = tempDir('forge-env-');
  writeFileSync(join(dir, 'forge.env'), Object.entries(lines).map(([k, v]) => `${k}=${v}\n`).join(''));
  return dir;
}
