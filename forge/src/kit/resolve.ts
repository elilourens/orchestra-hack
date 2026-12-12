import type { V3 } from '../geometry/math.ts';
import { ROLES, type Role, isRole } from '../geometry/mesh.ts';
import { sanitizeHex } from '../geometry/color.ts';
import type { KitManifest, KitPart, KitSocket } from './manifest.ts';

export const KIT_LIMITS = {
  maxParts: 40,
  maxExtras: 8,
  maxShapesPerExtra: 16,
  maxOffset: 1.5,
  minScale: 0.15,
  maxScale: 4,
  maxTris: 20000,
} as const;

export const DEFAULT_ROLE_COLORS: Record<Role, string> = {
  primary: '#8a8f99',
  secondary: '#2b2b30',
  accent: '#d07a2a',
  metal: '#9a9ca3',
  brass: '#c9973a',
  wood: '#6b4325',
  leather: '#5a3a22',
  bone: '#e6dcc0',
  fabric: '#5c5e66',
  glass: '#8fd4ff',
  emissive: '#5ff0ff',
  skin: '#c69c7a',
};

export const SHAPE_TYPES = ['box', 'cylinder', 'cone', 'sphere', 'torus', 'capsule', 'extrude', 'tube', 'wedge'] as const;
export type ShapeType = (typeof SHAPE_TYPES)[number];

export interface ExtraShape {
  type: ShapeType;
  size: V3;
  rTop: number;
  rBottom: number;
  r: number;
  h: number;
  tube: number;
  seg: number;
  depth: number;
  outline: [number, number][];
  path: [number, number, number][];
  pos: V3;
  rot: V3;
  scale: V3;
  role: Role;
  color: string | null;
}

export interface ResolvedPlacement {
  id: string;
  part: KitPart;
  parent: string | undefined;
  socketPos: V3;
  socketRot: V3;
  pos: V3;
  rot: V3;
  scale: V3;
  mirror: boolean;
  colors: Partial<Record<Role, string>>;
}

export interface ResolvedExtra {
  id: string;
  label: string;
  parent: string | undefined;
  socketPos: V3;
  socketRot: V3;
  pos: V3;
  rot: V3;
  scale: V3;
  shapes: ExtraShape[];
}

export interface ResolvedKit {
  name: string;
  colors: Record<Role, string>;
  placements: ResolvedPlacement[];
  extras: ResolvedExtra[];
  warnings: string[];
  orphans: string[];
  tris: number;
  stats: unknown;
}

const ID_RE = /^[a-z0-9_-]{1,24}$/;
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

function v3(v: unknown, d: V3, lim = Infinity): V3 {
  if (!Array.isArray(v) || v.length !== 3) return [d[0], d[1], d[2]];
  return [clamp(num(v[0], d[0]), -lim, lim), clamp(num(v[1], d[1]), -lim, lim), clamp(num(v[2], d[2]), -lim, lim)];
}

function scale3(v: unknown): V3 {
  if (typeof v === 'number' && Number.isFinite(v)) {
    const s = clamp(v, KIT_LIMITS.minScale, KIT_LIMITS.maxScale);
    return [s, s, s];
  }
  const s = v3(v, [1, 1, 1]);
  return [0, 1, 2].map(i => clamp(Math.abs(s[i]!) || 1, KIT_LIMITS.minScale, KIT_LIMITS.maxScale)) as V3;
}

const r1 = (v: V3): V3 => [Math.round(v[0] * 10) / 10, Math.round(v[1] * 10) / 10, Math.round(v[2] * 10) / 10];

export function rotForNormal(n: readonly number[]): V3 {
  const x = n[0] ?? 0;
  const y = n[1] ?? 0;
  const z = n[2] ?? 0;
  const ax = Math.abs(x) >= Math.abs(y) && Math.abs(x) >= Math.abs(z) ? 0 : Math.abs(y) >= Math.abs(z) ? 1 : 2;
  if (ax === 1) return y >= 0 ? [0, 0, 0] : [180, 0, 0];
  if (ax === 0) return x >= 0 ? [0, 0, -90] : [0, 0, 90];
  return z >= 0 ? [90, 0, 0] : [-90, 0, 0];
}

const FRAME_KEEPING_SLOTS = new Set(['body', 'complete', 'barrel', 'muzzle', 'front', 'grip', 'stock', 'mag', 'sight', 'accessory', 'head', 'handle', 'shield']);

const SOCKET_ALIAS: Record<string, string> = {
  muzzle: 'front',
  under: 'bottom',
  underbarrel: 'bottom',
  side: 'right',
  left_side: 'left',
  right_side: 'right',
  magazine: 'mag',
  scope: 'sight',
};

function findSocket(part: KitPart, name: string | undefined, warnings: string[], who: string): KitSocket {
  const byName = (n: string): KitSocket | undefined => part.sockets.find(s => s.name === n);
  if (name) {
    const s = byName(name) ?? byName(name.toLowerCase());
    if (s) return s;
    const alias = SOCKET_ALIAS[name.toLowerCase()];
    const a = alias ? byName(alias) : undefined;
    if (a) return a;
    warnings.push(`${who}: socket "${name}" not on ${part.id}; used "top"`);
  }
  return byName('top') ?? { name: 'center', pos: [0, 0, 0], normal: [0, 1, 0] };
}

interface SocketTx {
  pos: V3;
  rot: V3;
  normal: V3 | undefined;
}

function socketTransform(parent: KitPart | undefined, childSlot: string | undefined, at: string | undefined, warnings: string[], who: string): SocketTx {
  if (!parent) return { pos: [0, 0, 0], rot: [0, 0, 0], normal: undefined };
  const s = findSocket(parent, at, warnings, who);
  const keep = s.slot === true || (childSlot !== undefined && FRAME_KEEPING_SLOTS.has(childSlot));
  return { pos: [s.pos[0], s.pos[1], s.pos[2]], rot: keep ? [0, 0, 0] : rotForNormal(s.normal), normal: [s.normal[0], s.normal[1], s.normal[2]] };
}

function seat(pos: V3, normal: V3 | undefined, parent: ResolvedPlacement | undefined, warnings: string[], who: string): V3 {
  if (!parent || !normal) return pos;
  const size = parent.part.size.map((v, i) => v * parent.scale[i]!);
  const out = pos.map((v, i) => {
    const n = normal[i]!;
    if (Math.abs(n) > 0.5) return clamp(v * Math.sign(n), -0.8 * size[i]!, 0.02) * Math.sign(n);
    const lim = 0.5 * size[i]! + 0.01;
    return clamp(v, -lim, lim);
  }) as V3;
  if (out.some((v, i) => Math.abs(v - pos[i]!) > 0.01)) warnings.push(`${who}: offset [${pos.map(v => v.toFixed(2)).join(',')}] reseated to [${out.map(v => v.toFixed(2)).join(',')}]`);
  return out.map(v => Math.round(v * 1000) / 1000) as V3;
}

function roleColors(raw: unknown, base: Record<Role, string> | undefined): Partial<Record<Role, string>> {
  const out: Partial<Record<Role, string>> = {};
  if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    for (const r of ROLES) {
      const h = sanitizeHex(rec[r]);
      if (h) out[r] = h;
    }
    const glow = sanitizeHex(rec.glow);
    if (glow && !out.emissive) out.emissive = glow;
  }
  return base ? { ...base, ...out } : out;
}

function shapeRole(mat: unknown): { role: Role; color: string | null } {
  const m = mat && typeof mat === 'object' ? (mat as Record<string, unknown>) : {};
  const c = typeof m.color === 'string' ? m.color.trim().toLowerCase() : 'primary';
  if (m.emissive === 'glow' || c === 'glow' || c === 'emissive') return { role: 'emissive', color: sanitizeHex(m.color) };
  if (isRole(c)) return { role: c, color: null };
  const hex = sanitizeHex(c);
  if (hex) return { role: num(m.metalness, 0) >= 0.6 ? 'metal' : 'accent', color: hex };
  return { role: 'primary', color: null };
}

const len = (v: unknown, d: number): number => clamp(Math.abs(num(v, d)), 0.002, 2);

export function sanitizeShape(raw: unknown): ExtraShape | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const type = typeof s.type === 'string' && (SHAPE_TYPES as readonly string[]).includes(s.type) ? (s.type as ShapeType) : null;
  if (!type) return null;
  const sz = v3(s.size, [0.05, 0.05, 0.05]);
  const outline = Array.isArray(s.outline)
    ? s.outline
        .slice(0, 24)
        .filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number')
        .map(p => [clamp(p[0], -2, 2), clamp(p[1], -2, 2)] as [number, number])
    : [];
  const path = Array.isArray(s.path)
    ? s.path
        .slice(0, 16)
        .filter((p): p is [number, number, number] => Array.isArray(p) && p.length >= 3 && p.every(x => typeof x === 'number'))
        .map(p => [clamp(p[0], -2, 2), clamp(p[1], -2, 2), clamp(p[2], -2, 2)] as [number, number, number])
    : [];
  if (type === 'extrude' && outline.length < 3) return null;
  if (type === 'tube' && path.length < 2) return null;
  const { role, color } = shapeRole(s.material);
  return {
    type,
    size: [len(sz[0], 0.05), len(sz[1], 0.05), len(sz[2], 0.05)],
    rTop: clamp(Math.abs(num(s.rTop, num(s.r, 0.02))), 0, 1),
    rBottom: len(s.rBottom, num(s.r, 0.02)),
    r: len(s.r, 0.02),
    h: len(s.h, 0.05),
    tube: len(s.tube, 0.01),
    seg: Math.round(clamp(num(s.seg, 12), 3, 24)),
    depth: len(s.depth, 0.02),
    outline,
    path,
    pos: v3(s.pos, [0, 0, 0], 2),
    rot: v3(s.rot, [0, 0, 0], 360),
    scale: scale3(s.scale),
    role,
    color,
  };
}

export function resolveKit(input: unknown, manifest: KitManifest): ResolvedKit {
  const warnings: string[] = [];
  const orphans: string[] = [];
  const a = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const byId = new Map(manifest.parts.map(p => [p.id, p]));
  const colors = roleColors(a.colors, DEFAULT_ROLE_COLORS) as Record<Role, string>;
  const rawParts = Array.isArray(a.parts) ? a.parts : [];
  const placements: ResolvedPlacement[] = [];
  const ids = new Set<string>();
  let tris = 0;
  const uniqueId = (raw: unknown, prefix: string): string => {
    let id = typeof raw === 'string' && ID_RE.test(raw) ? raw : `${prefix}${ids.size + 1}`;
    while (ids.has(id)) id = `${id.slice(0, 20)}_${ids.size}`;
    ids.add(id);
    return id;
  };
  for (const rp of rawParts.slice(0, KIT_LIMITS.maxParts * 2)) {
    if (placements.length >= KIT_LIMITS.maxParts) {
      warnings.push(`more than ${KIT_LIMITS.maxParts} parts; rest dropped`);
      break;
    }
    if (!rp || typeof rp !== 'object') continue;
    const p = rp as Record<string, unknown>;
    const part = typeof p.part === 'string' ? byId.get(p.part) : undefined;
    if (!part) {
      warnings.push(`unknown kit part "${String(p.part)}" dropped`);
      continue;
    }
    if (tris + part.tris > KIT_LIMITS.maxTris) {
      warnings.push(`tri budget: ${part.id} dropped`);
      continue;
    }
    const id = uniqueId(p.id, 'p');
    const who = `${id} (${part.id})`;
    let parent: string | undefined;
    if (typeof p.parent === 'string' && p.parent) {
      const par = placements.find(x => x.id === p.parent);
      if (par) parent = par.id;
      else if (placements.length) {
        warnings.push(`${who}: parent "${p.parent}" not placed yet; attached to the root`);
        orphans.push(id);
        parent = placements[0]!.id;
      }
    } else if (placements.length) {
      warnings.push(`${who}: second root; attached to ${placements[0]!.id}`);
      orphans.push(id);
      parent = placements[0]!.id;
    }
    const parPl = parent ? placements.find(x => x.id === parent) : undefined;
    const st = socketTransform(parPl?.part, part.slot, typeof p.at === 'string' ? p.at : undefined, warnings, who);
    tris += part.tris;
    placements.push({
      id,
      part,
      parent,
      socketPos: st.pos,
      socketRot: st.rot,
      pos: seat(v3(p.pos, [0, 0, 0], KIT_LIMITS.maxOffset), st.normal, parPl, warnings, who),
      rot: r1(v3(p.rot, [0, 0, 0], 360)),
      scale: scale3(p.scale),
      mirror: p.mirror === true,
      colors: roleColors(p.colors, undefined),
    });
  }
  const extras: ResolvedExtra[] = [];
  for (const re of (Array.isArray(a.extras) ? a.extras : []).slice(0, KIT_LIMITS.maxExtras)) {
    if (!re || typeof re !== 'object') continue;
    const e = re as Record<string, unknown>;
    const shapes = (Array.isArray(e.shapes) ? e.shapes : [])
      .slice(0, KIT_LIMITS.maxShapesPerExtra)
      .map(sanitizeShape)
      .filter((s): s is ExtraShape => s !== null);
    if (!shapes.length) continue;
    const id = uniqueId(e.id, 'x');
    const par = (typeof e.parent === 'string' ? placements.find(x => x.id === e.parent) : undefined) ?? placements[0];
    const st: SocketTx = par && typeof e.at === 'string' ? socketTransform(par.part, 'body', e.at, warnings, id) : { pos: [0, 0, 0], rot: [0, 0, 0], normal: undefined };
    extras.push({
      id,
      label: typeof e.label === 'string' ? e.label.slice(0, 60) : id,
      parent: par?.id,
      socketPos: st.pos,
      socketRot: st.rot,
      pos: seat(v3(e.pos, [0, 0, 0], KIT_LIMITS.maxOffset), st.normal, par, warnings, id),
      rot: r1(v3(e.rot, [0, 0, 0], 360)),
      scale: scale3(e.scale),
      shapes,
    });
  }
  if (!placements.length && !extras.length) warnings.push('assembly has no parts');
  return {
    name: typeof a.name === 'string' && a.name.trim() ? a.name.trim().slice(0, 60) : 'Kit weapon',
    colors,
    placements,
    extras,
    warnings,
    orphans,
    tris,
    stats: a.stats ?? null,
  };
}

export function slotColor(r: ResolvedKit, pl: ResolvedPlacement, slot: { role: Role; color: string; recolourable: boolean }): string {
  if (!slot.recolourable) return pl.colors[slot.role] ?? slot.color;
  return pl.colors[slot.role] ?? r.colors[slot.role] ?? slot.color;
}
