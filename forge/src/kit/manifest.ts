import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { V3 } from '../geometry/math.ts';
import type { Role } from '../geometry/mesh.ts';

export interface KitSocket {
  name: string;
  pos: V3;
  normal: V3;
  slot?: boolean;
}

export interface KitMaterialSlot {
  slot: string;
  role: Role;
  color: string;
  tris: number;
  recolourable: boolean;
}

export interface KitPart {
  id: string;
  pack: string;
  slot: string;
  tags: string[];
  desc: string;
  file: string;
  bbox: { min: V3; max: V3 };
  size: V3;
  tris: number;
  materials: KitMaterialSlot[];
  sockets: KitSocket[];
}

export interface KitPack {
  name: string;
  author: string;
  url: string;
  licence: string;
}

export interface KitManifest {
  version: number;
  frame: string;
  packs: Record<string, KitPack>;
  parts: KitPart[];
}

export const FORGE_ROOT = resolve(import.meta.dirname, '..', '..');
export const DEFAULT_MANIFEST = join(FORGE_ROOT, 'kit', 'manifest.json');

let cached: { path: string; manifest: KitManifest; byId: Map<string, KitPart> } | null = null;

export function loadManifest(path = DEFAULT_MANIFEST): KitManifest {
  return loadKitIndex(path).manifest;
}

export function loadKitIndex(path = DEFAULT_MANIFEST): { manifest: KitManifest; byId: Map<string, KitPart> } {
  if (cached && cached.path === path) return cached;
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as KitManifest;
  cached = { path, manifest, byId: new Map(manifest.parts.map(p => [p.id, p])) };
  return cached;
}

const SECTIONS: { title: string; slots: string[] }[] = [
  { title: 'WEAPON BODIES / COMPLETE WEAPONS (root parts)', slots: ['body', 'complete'] },
  { title: 'BARRELS / MUZZLES', slots: ['barrel', 'muzzle', 'front'] },
  { title: 'GRIPS / STOCKS / MAGS / SIGHTS / ACCESSORIES', slots: ['grip', 'stock', 'mag', 'sight', 'accessory'] },
  { title: 'MELEE HEADS / HANDLES / SHIELDS', slots: ['head', 'handle', 'shield'] },
  { title: 'DECORATION (attach anywhere: grows along the socket normal)', slots: ['deco'] },
];

export function partRoles(p: KitPart): Role[] {
  return [...new Set(p.materials.map(m => m.role))].sort();
}

export function catalogueLine(p: KitPart): string {
  const size = p.size.map(v => Math.round(v * 100)).join('x');
  const slotSockets = p.sockets.filter(s => s.slot).map(s => s.name);
  const socks = slotSockets.length ? ` | sockets:${slotSockets.join(',')}` : '';
  return `${p.id} | ${p.slot} | ${size}cm | ${p.desc} | roles:${partRoles(p).join(',')} | ${p.tris} tris${socks}`;
}

export function buildCatalogue(m: KitManifest): string {
  const out: string[] = [];
  const used = new Set<string>();
  for (const s of SECTIONS) {
    const parts = m.parts.filter(p => s.slots.includes(p.slot));
    if (!parts.length) continue;
    out.push(`## ${s.title}`);
    for (const p of parts) {
      out.push(catalogueLine(p));
      used.add(p.id);
    }
  }
  const rest = m.parts.filter(p => !used.has(p.id));
  if (rest.length) {
    out.push('## OTHER');
    for (const p of rest) out.push(catalogueLine(p));
  }
  return out.join('\n');
}
