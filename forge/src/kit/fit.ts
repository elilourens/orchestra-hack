import type { FitIssue, FitReport, WeaponAttach, WeaponClass } from '@oh/shared';
import { TRI_BUDGET_MAX } from '@oh/shared';
import { type Box, type V3, boxCenter, boxGap, boxSize, boxVolume, emptyBox, intersectionVolume, isEmptyBox, separation, unionBox } from '../geometry/math.ts';
import { type MaterialGroup, type Piece, groupsTris, mergeByMaterial, piecesBox, scaleGeom, translateGeom } from '../geometry/mesh.ts';
import { decimateGroups } from '../geometry/simplify.ts';

export interface FitPart {
  id: string;
  slot: string;
  parent: string | undefined;
  pieces: Piece[];
}

export interface FitOptions {
  weaponClass: WeaponClass;
  triBudget?: number;
  snap?: boolean;
  gripHint?: V3 | null;
  orphans?: readonly string[];
  normalizeFrame?: boolean;
}

export interface FitOutcome {
  report: FitReport;
  groups: MaterialGroup[];
  attach: WeaponAttach;
  parts: FitPart[];
}

export const TOUCH_EPS = 0.01;

export const CLASS_LENGTH: Record<WeaponClass, [number, number]> = {
  pistol: [0.15, 0.5],
  smg: [0.3, 0.85],
  rifle: [0.6, 1.3],
  shotgun: [0.55, 1.3],
  sniper: [0.8, 1.6],
  launcher: [0.6, 1.6],
};

export const GLOBAL_LENGTH: [number, number] = [0.15, 1.6];

const GRIP_SLOTS = new Set(['grip']);
const FRONT_SLOTS = new Set(['barrel', 'muzzle', 'front']);

export function partBox(p: FitPart): Box {
  return piecesBox(p.pieces);
}

function r3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function cm(v: number): string {
  return `${Math.round(v * 1000) / 10} cm`;
}

function translatePart(p: FitPart, t: V3): void {
  for (const pc of p.pieces) translateGeom(pc.geom, t);
}

function descendants(parts: readonly FitPart[], id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of parts) {
      if (p.parent && out.has(p.parent) && !out.has(p.id)) {
        out.add(p.id);
        grew = true;
      }
    }
  }
  return out;
}

export function touchComponents(parts: readonly FitPart[], boxes: readonly Box[]): number[] {
  const comp = parts.map((_, i) => i);
  const find = (i: number): number => {
    while (comp[i] !== i) i = comp[i] = comp[comp[i]!]!;
    return i;
  };
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      if (boxGap(boxes[i]!, boxes[j]!) <= TOUCH_EPS) comp[find(i)] = find(j);
    }
  }
  return parts.map((_, i) => find(i));
}

export interface FloatingInfo {
  id: string;
  gap: number;
}

export function findFloating(parts: readonly FitPart[]): FloatingInfo[] {
  if (parts.length < 2) return [];
  const boxes = parts.map(partBox);
  const comps = touchComponents(parts, boxes);
  const main = comps[0]!;
  const out: FloatingInfo[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (comps[i] === main) continue;
    let gap = Infinity;
    for (let j = 0; j < parts.length; j++) if (comps[j] === main) gap = Math.min(gap, boxGap(boxes[i]!, boxes[j]!));
    out.push({ id: parts[i]!.id, gap });
  }
  return out;
}

export function snapFloatingParts(parts: FitPart[]): { snapped: string[]; issues: FitIssue[] } {
  const snapped: string[] = [];
  const issues: FitIssue[] = [];
  for (let pass = 0; pass < parts.length; pass++) {
    if (parts.length < 2) break;
    const boxes = parts.map(partBox);
    const comps = touchComponents(parts, boxes);
    const main = comps[0]!;
    const detachedIdx = parts.map((_, i) => i).filter(i => comps[i] !== main);
    if (!detachedIdx.length) break;
    const target = comps[detachedIdx[0]!]!;
    const members = detachedIdx.filter(i => comps[i] === target);
    const memberIds = new Set(members.map(i => parts[i]!.id));
    let best: { i: number; j: number; gap: number; viaParent: boolean } | null = null;
    for (const i of members) {
      const p = parts[i]!;
      const pj = p.parent ? parts.findIndex(q => q.id === p.parent) : -1;
      if (pj >= 0 && comps[pj] === main) {
        const gap = boxGap(boxes[i]!, boxes[pj]!);
        if (!best || !best.viaParent || gap < best.gap) best = { i, j: pj, gap, viaParent: true };
      }
    }
    if (!best) {
      for (const i of members) {
        for (let j = 0; j < parts.length; j++) {
          if (comps[j] !== main) continue;
          const gap = boxGap(boxes[i]!, boxes[j]!);
          if (!best || gap < best.gap) best = { i, j, gap, viaParent: false };
        }
      }
    }
    if (!best) break;
    const sep = separation(boxes[best.i]!, boxes[best.j]!);
    const t: V3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) t[k] = sep[k]! === 0 ? 0 : sep[k]! + Math.sign(sep[k]!) * 0.002;
    const moved = new Set<string>();
    for (const id of memberIds) for (const d of descendants(parts, id)) if (comps[parts.findIndex(q => q.id === d)] !== main) moved.add(d);
    for (const p of parts) if (moved.has(p.id)) translatePart(p, t);
    const anchor = parts[best.i]!;
    const onto = parts[best.j]!;
    for (const id of moved) snapped.push(id);
    issues.push({ code: 'snapped', part: anchor.id, detail: `${[...moved].join(', ')} moved ${cm(Math.hypot(t[0], t[1], t[2]))} onto ${onto.id}${best.viaParent ? ' (its parent)' : ' (nearest part)'}` });
  }
  return { snapped, issues };
}

function findGripPoint(parts: readonly FitPart[], hint: V3 | null | undefined): { point: V3; source: string } {
  const grip = parts.find(p => GRIP_SLOTS.has(p.slot));
  if (grip) {
    const b = partBox(grip);
    const c = boxCenter(b);
    const body = parts[0] && parts[0] !== grip ? partBox(parts[0]) : null;
    let top = body ? Math.min(b.max[1], body.min[1]) : b.max[1];
    if (top < b.min[1] + 0.02) top = b.max[1];
    return { point: [c[0], top - Math.min(0.035, (top - b.min[1]) * 0.35), c[2]], source: `grip part ${grip.id}` };
  }
  if (hint) return { point: [hint[0], hint[1], hint[2]], source: 'body grip socket' };
  const body = parts[0];
  if (!body) return { point: [0, 0, 0], source: 'origin' };
  const b = partBox(body);
  const s = boxSize(b);
  const c = boxCenter(b);
  return { point: [c[0], b.min[1] + s[1] * 0.3, c[2] + s[2] * 0.2], source: `body ${body.id}` };
}

function pointBoxDistance(p: V3, b: Box): number {
  let d2 = 0;
  for (let k = 0; k < 3; k++) {
    const v = p[k]! < b.min[k]! ? b.min[k]! - p[k]! : p[k]! > b.max[k]! ? p[k]! - b.max[k]! : 0;
    d2 += v * v;
  }
  return Math.sqrt(d2);
}

export async function runFit(input: FitPart[], opts: FitOptions): Promise<FitOutcome> {
  const parts = input.filter(p => p.pieces.length > 0 && !isEmptyBox(partBox(p)));
  const budget = Math.min(opts.triBudget ?? TRI_BUDGET_MAX, TRI_BUDGET_MAX);
  const issues: FitIssue[] = [];
  let fatal = false;
  for (const id of opts.orphans ?? []) issues.push({ code: 'orphan', part: id, detail: 'parent missing; attached to the root part' });

  const floating = findFloating(parts);
  for (const f of floating) issues.push({ code: 'floating', part: f.id, detail: `touches no part of the main body (gap ${cm(f.gap)})` });
  let snapped: string[] = [];
  if (floating.length && opts.snap !== false) {
    const res = snapFloatingParts(parts);
    snapped = res.snapped;
    issues.push(...res.issues);
  }
  const still = findFloating(parts);
  if (still.length) {
    fatal = true;
    for (const f of still) if (!floating.some(x => x.id === f.id)) issues.push({ code: 'floating', part: f.id, detail: `still detached (gap ${cm(f.gap)})` });
  }

  for (let i = 0; i < parts.length; i++) {
    const pb = partBox(parts[i]!);
    const pv = boxVolume(pb);
    for (let j = 0; j < parts.length; j++) {
      if (i === j) continue;
      const qb = partBox(parts[j]!);
      if (boxVolume(qb) <= pv) continue;
      const pct = intersectionVolume(pb, qb) / pv;
      if (pct > 0.9) {
        issues.push({ code: 'buried', part: parts[i]!.id, detail: `${Math.round(pct * 100)}% inside ${parts[j]!.id}` });
        break;
      }
    }
  }

  if (opts.normalizeFrame !== false && parts.length) {
    const g = findGripPoint(parts, opts.gripHint);
    const d = Math.hypot(g.point[0], g.point[1], g.point[2]);
    if (d > 0.0005) {
      const t: V3 = [-g.point[0], -g.point[1], -g.point[2]];
      for (const p of parts) translatePart(p, t);
      if (d > 0.05) issues.push({ code: 'grip', detail: `grip point (${g.source}) was ${cm(d)} from the origin; re-centred` });
    }
  }

  let all = emptyBox();
  for (const p of parts) all = unionBox(all, partBox(p));
  const [lo, hi] = CLASS_LENGTH[opts.weaponClass];
  const len = boxSize(all)[2];
  if (len > 0 && (len < lo || len > hi)) {
    const target = Math.min(hi, Math.max(lo, len));
    const s = target / len;
    for (const p of parts) for (const pc of p.pieces) scaleGeom(pc.geom, s);
    issues.push({ code: 'scale', detail: `length ${len.toFixed(2)} m outside the ${opts.weaponClass} range ${lo}-${hi} m; rescaled to ${target.toFixed(2)} m` });
    all = emptyBox();
    for (const p of parts) all = unionBox(all, partBox(p));
  }
  const size = boxSize(all);
  if (size[2] < GLOBAL_LENGTH[0] - 1e-6 || size[2] > GLOBAL_LENGTH[1] + 1e-6) {
    fatal = true;
    issues.push({ code: 'scale', detail: `overall length ${size[2].toFixed(2)} m outside ${GLOBAL_LENGTH[0]}-${GLOBAL_LENGTH[1]} m` });
  }
  if (size[0] > 1.2 || size[1] > 0.8) issues.push({ code: 'bounds', detail: `unusually ${size[0] > 1.2 ? 'wide' : 'tall'}: ${size.map(v => v.toFixed(2)).join(' x ')} m` });
  if (Math.max(size[0], size[1], size[2]) > 1.8) {
    fatal = true;
    issues.push({ code: 'bounds', detail: `too large: ${size.map(v => v.toFixed(2)).join(' x ')} m` });
  }
  if (all.max[2] > 0.95) issues.push({ code: 'bounds', detail: `extends ${all.max[2].toFixed(2)} m behind the grip` });

  if (parts.length && pointBoxDistance([0, 0, 0], all) > 0.001) {
    fatal = true;
    issues.push({ code: 'grip', detail: 'the grip point is outside the weapon' });
  } else if (parts.length && Math.min(...parts.map(p => pointBoxDistance([0, 0, 0], partBox(p)))) > 0.04) {
    issues.push({ code: 'grip', detail: 'no part within 4 cm of the grip point' });
  }

  const fronts = parts.filter(p => FRONT_SLOTS.has(p.slot));
  const frontPart = (fronts.length ? fronts : parts).reduce<FitPart | null>((best, p) => (!best || partBox(p).min[2] < partBox(best).min[2] ? p : best), null);
  let muzzle: V3 = [0, 0, all.min[2]];
  if (frontPart) {
    const fb = partBox(frontPart);
    const c = boxCenter(fb);
    muzzle = [r3(c[0]), r3(c[1]), r3(fb.min[2])];
  }
  if (muzzle[2] > -0.05) {
    fatal = true;
    issues.push({ code: 'muzzle', part: frontPart?.id ?? '', detail: `muzzle at z=${muzzle[2].toFixed(2)} is not in front of the grip (-Z)` });
  }
  const body = parts[0];
  if (body && frontPart && body !== frontPart) {
    const bb = partBox(body);
    if (muzzle[2] > bb.min[2] + 0.01) issues.push({ code: 'muzzle', part: frontPart.id, detail: `muzzle ${cm(muzzle[2] - bb.min[2])} behind the front of the body ${body.id}` });
  }
  if (all.min[2] < muzzle[2] - 0.15) issues.push({ code: 'muzzle', detail: `parts reach ${cm(muzzle[2] - all.min[2])} past the muzzle` });

  let groups = mergeByMaterial(parts.flatMap(p => p.pieces));
  const before = groupsTris(groups);
  if (before > budget) {
    groups = await decimateGroups(groups, budget);
    const after = groupsTris(groups);
    issues.push({ code: 'tris', detail: `${before} tris over the ${budget} budget; decimated to ${after}` });
    if (after > budget) fatal = true;
  }
  const tris = groupsTris(groups);
  return {
    report: { ok: !fatal, issues, snapped: snapped.length, tris, size: [r3(size[0]), r3(size[1]), r3(size[2])] },
    groups,
    attach: { grip: [0, 0, 0], muzzle },
    parts,
  };
}
