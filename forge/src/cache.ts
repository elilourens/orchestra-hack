import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type GenerateResult, type GeneratorId, normalizePrompt } from '@oh/shared';

export const CACHE_VERSION = 'forge-cache-v2';

export function cacheKey(prompt: string, generator: GeneratorId, mode: 'live' | 'mock', concept: boolean, variant = ''): string {
  const material = [CACHE_VERSION, normalizePrompt(prompt), generator, mode, concept ? 'concept' : 'plain', variant].join('\u0000');
  return createHash('sha256').update(material).digest('hex');
}

export function assetId(glb: Uint8Array, statsJson: string): string {
  return createHash('sha256').update(glb).update(statsJson).digest('hex').slice(0, 24);
}

export const ASSET_ID_RE = /^[a-f0-9]{24}$/;

function atomicWrite(file: string, data: Uint8Array | string): void {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

export class ForgeStore {
  readonly dir: string;
  readonly assetsDir: string;
  readonly indexDir: string;
  constructor(dir: string) {
    this.dir = dir;
    this.assetsDir = join(dir, 'assets');
    this.indexDir = join(dir, 'index');
    mkdirSync(this.assetsDir, { recursive: true });
    mkdirSync(this.indexDir, { recursive: true });
  }

  get<R extends { id: string } = GenerateResult>(key: string): R | null {
    const file = join(this.indexDir, `${key}.json`);
    if (!existsSync(file)) return null;
    try {
      const r = JSON.parse(readFileSync(file, 'utf8')) as R;
      if (!ASSET_ID_RE.test(r.id) || !existsSync(this.glbPath(r.id)) || !existsSync(this.statsPath(r.id))) return null;
      return r;
    } catch {
      return null;
    }
  }

  put(key: string, result: { id: string }): void {
    atomicWrite(join(this.indexDir, `${key}.json`), JSON.stringify(result));
  }

  writeAsset(id: string, glb: Uint8Array, statsJson: string): void {
    if (!existsSync(this.glbPath(id))) atomicWrite(this.glbPath(id), glb);
    if (!existsSync(this.statsPath(id))) atomicWrite(this.statsPath(id), statsJson);
  }

  glbPath(id: string): string {
    return join(this.assetsDir, `${id}.glb`);
  }

  statsPath(id: string): string {
    return join(this.assetsDir, `${id}.json`);
  }
}
