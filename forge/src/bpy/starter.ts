import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type AssetKind, type GeneratorId, type StarterAsset, type StarterIndex, type WeaponAttach, type WeaponStats, clampWeapon, isGeneratorId, normalizePrompt } from '@oh/shared';
import { hashSeed } from '../classify.ts';
import { FORGE_ROOT } from '../kit/manifest.ts';

export const STARTER_DIR = join(FORGE_ROOT, 'starter');
export const STARTER_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface StarterEntry extends StarterAsset {
  file: string;
  keywords: string[];
  height: number | null;
  sockets: Record<string, [number, number, number]>;
}

function dirFor(kind: AssetKind): string {
  return kind === 'character' ? 'characters' : 'weapons';
}

function vec3(v: unknown): [number, number, number] | null {
  return Array.isArray(v) && v.length === 3 && v.every(x => typeof x === 'number' && Number.isFinite(x)) ? [v[0], v[1], v[2]] : null;
}

export function parseStarterMeta(raw: unknown, kind: AssetKind, file: string, bytes: number): StarterEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const slug = typeof o.slug === 'string' && STARTER_SLUG_RE.test(o.slug) ? o.slug : null;
  if (!slug) return null;
  const a = o.attach && typeof o.attach === 'object' ? (o.attach as Record<string, unknown>) : null;
  const grip = a ? vec3(a.grip) : null;
  const muzzle = a ? vec3(a.muzzle) : null;
  const attach: WeaponAttach | null = grip && muzzle ? { grip, muzzle } : null;
  const sockets: Record<string, [number, number, number]> = {};
  if (o.sockets && typeof o.sockets === 'object') {
    for (const [k, v] of Object.entries(o.sockets as Record<string, unknown>)) {
      const p = vec3(v);
      if (p) sockets[k] = p;
    }
  }
  const generator: GeneratorId = isGeneratorId(o.generator) ? o.generator : 'bpy';
  return {
    slug,
    kind,
    name: typeof o.name === 'string' ? o.name.slice(0, 40) : slug,
    prompt: typeof o.prompt === 'string' ? o.prompt.slice(0, 400) : '',
    generator,
    glbUrl: `/api/forge/starter/${dirFor(kind)}/${slug}.glb`,
    tris: typeof o.tris === 'number' ? o.tris : 0,
    bytes,
    stats: kind === 'weapon' ? clampWeapon(o.stats ?? {}) : null,
    attach,
    credit: typeof o.credit === 'string' ? o.credit.slice(0, 300) : '',
    file,
    keywords: Array.isArray(o.keywords) ? o.keywords.filter((k): k is string => typeof k === 'string').map(k => k.toLowerCase()) : [],
    height: typeof o.height === 'number' ? o.height : null,
    sockets,
  };
}

const cache = new Map<string, StarterEntry[]>();

export function loadStarter(kind: AssetKind, root = STARTER_DIR): StarterEntry[] {
  const key = `${root}\u0000${kind}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const dir = join(root, dirFor(kind));
  const out: StarterEntry[] = [];
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).sort()) {
      if (!f.endsWith('.json')) continue;
      const glb = join(dir, f.replace(/\.json$/, '.glb'));
      if (!existsSync(glb)) continue;
      try {
        const e = parseStarterMeta(JSON.parse(readFileSync(join(dir, f), 'utf8')), kind, glb, statSync(glb).size);
        if (e) out.push(e);
      } catch {
        continue;
      }
    }
  }
  cache.set(key, out);
  return out;
}

export function clearStarterCache(): void {
  cache.clear();
}

export function starterIndex(root = STARTER_DIR): StarterIndex {
  const strip = (e: StarterEntry): StarterAsset => ({ slug: e.slug, kind: e.kind, name: e.name, prompt: e.prompt, generator: e.generator, glbUrl: e.glbUrl, tris: e.tris, bytes: e.bytes, stats: e.stats, attach: e.attach, credit: e.credit });
  return { weapons: loadStarter('weapon', root).map(strip), characters: loadStarter('character', root).map(strip) };
}

export function findStarter(kind: AssetKind, slug: string, root = STARTER_DIR): StarterEntry | null {
  return loadStarter(kind, root).find(e => e.slug === slug) ?? null;
}

export function pickStarter(kind: AssetKind, prompt: string, root = STARTER_DIR): StarterEntry | null {
  const list = loadStarter(kind, root);
  if (!list.length) return null;
  const words = new Set(normalizePrompt(prompt).split(/[^a-z0-9]+/).filter(w => w.length > 2));
  let best: StarterEntry | null = null;
  let bestScore = 0;
  for (const e of list) {
    const kw = new Set([...e.keywords, ...normalizePrompt(e.prompt).split(/[^a-z0-9]+/).filter(w => w.length > 3)]);
    let s = 0;
    for (const w of words) if (kw.has(w)) s += e.keywords.includes(w) ? 2 : 1;
    if (s > bestScore) {
      best = e;
      bestScore = s;
    }
  }
  return best ?? list[hashSeed(normalizePrompt(prompt)) % list.length]!;
}

export function starterStats(e: StarterEntry): WeaponStats | null {
  return e.stats;
}
