import { type Mat4, type V3, compose, identity, multiply, rotationEulerDeg, scaling, transformPoint, translation } from '../geometry/math.ts';
import { type Geom, type MaterialSpec, type Piece, type Role, transformGeom } from '../geometry/mesh.ts';
import { box, capsule, cone, cylinder, extrude, sphere, torus, tube, wedge } from '../geometry/prims.ts';
import type { KitPart } from './manifest.ts';
import { hasRealPart, proxyPieces, realPieces } from './proxy.ts';
import { type ExtraShape, type ResolvedKit, type ResolvedPlacement, slotColor } from './resolve.ts';

export interface BuiltPart {
  id: string;
  label: string;
  slot: string;
  parent: string | undefined;
  pieces: Piece[];
}

export interface BuiltKit {
  parts: BuiltPart[];
  gripHint: V3 | null;
  realParts: number;
  proxyParts: number;
}

function shapeGeom(s: ExtraShape): Geom {
  switch (s.type) {
    case 'box':
      return box(s.size[0], s.size[1], s.size[2]);
    case 'cylinder':
      return cylinder(s.rTop, s.rBottom, s.h, s.seg);
    case 'cone':
      return cone(s.r, s.h, s.seg);
    case 'sphere':
      return sphere(s.r, Math.max(8, s.seg), Math.max(6, Math.round(s.seg * 0.66)));
    case 'torus':
      return torus(s.r, s.tube, 6, Math.max(8, s.seg));
    case 'capsule':
      return capsule(s.r, s.h, s.seg);
    case 'extrude':
      return extrude(s.outline, s.depth);
    case 'tube':
      return tube(s.path, s.r, Math.min(8, s.seg));
    case 'wedge':
      return wedge(s.size[0], s.size[1], s.size[2]);
  }
}

function stripSuffix(n: string): string {
  return n.replace(/\.\d{3}$/, '');
}

export async function buildKit(r: ResolvedKit, kitDir: string | null): Promise<BuiltKit> {
  const inner = new Map<string, { g: Mat4; scale: V3 }>();
  const parts: BuiltPart[] = [];
  let realCount = 0;
  let proxyCount = 0;
  const hang = (parentId: string | undefined, socketPos: V3, socketRot: V3, pos: V3, rot: V3, scale: V3, mirror: boolean): Mat4 => {
    const par = parentId ? inner.get(parentId) : undefined;
    const ps = par?.scale ?? [1, 1, 1];
    const comp = multiply(translation(socketPos[0] + pos[0] / ps[0], socketPos[1] + pos[1] / ps[1], socketPos[2] + pos[2] / ps[2]), scaling(1 / ps[0], 1 / ps[1], 1 / ps[2]));
    const local = multiply(comp, multiply(rotationEulerDeg(socketRot[0], socketRot[1], socketRot[2]), compose([0, 0, 0], rot, [scale[0] * (mirror ? -1 : 1), scale[1], scale[2]])));
    return multiply(par?.g ?? identity(), local);
  };
  const matFor = (pl: ResolvedPlacement, part: KitPart) => {
    const bySlot = new Map(part.materials.map(m => [m.slot, m]));
    const byRole = new Map<Role, (typeof part.materials)[number]>();
    for (const m of [...part.materials].sort((a, b) => b.tris - a.tris)) if (!byRole.has(m.role)) byRole.set(m.role, m);
    return {
      role: (role: Role): MaterialSpec => {
        const slot = byRole.get(role);
        return { role, color: slot ? slotColor(r, pl, slot) : (pl.colors[role] ?? r.colors[role]) };
      },
      slot: (name: string): MaterialSpec => {
        const slot = bySlot.get(name) ?? bySlot.get(stripSuffix(name));
        if (!slot) return { role: 'primary', color: pl.colors.primary ?? r.colors.primary };
        return { role: slot.role, color: slotColor(r, pl, slot) };
      },
    };
  };
  let gripHint: V3 | null = null;
  for (const pl of r.placements) {
    const g = hang(pl.parent, pl.socketPos, pl.socketRot, pl.pos, pl.rot, pl.scale, pl.mirror);
    inner.set(pl.id, { g, scale: pl.scale });
    const mats = matFor(pl, pl.part);
    let local: Piece[];
    if (hasRealPart(kitDir, pl.part)) {
      try {
        local = await realPieces(kitDir!, pl.part, mats.slot);
        realCount++;
      } catch {
        local = proxyPieces(pl.part, mats.role);
        proxyCount++;
      }
    } else {
      local = proxyPieces(pl.part, mats.role);
      proxyCount++;
    }
    parts.push({ id: pl.id, label: pl.part.id, slot: pl.part.slot, parent: pl.parent, pieces: local.map(p => ({ mat: p.mat, geom: transformGeom(p.geom, g) })) });
    if (!pl.parent) {
      const gs = pl.part.sockets.find(s => s.name === 'grip');
      if (gs) gripHint = transformPoint(g, gs.pos[0], gs.pos[1], gs.pos[2]);
    }
  }
  for (const e of r.extras) {
    const g = hang(e.parent, e.socketPos, e.socketRot, e.pos, e.rot, e.scale, false);
    const pieces: Piece[] = [];
    for (const s of e.shapes) {
      const m = multiply(g, compose(s.pos, s.rot, s.scale));
      pieces.push({ mat: { role: s.role, color: s.color ?? r.colors[s.role] }, geom: transformGeom(shapeGeom(s), m) });
    }
    parts.push({ id: e.id, label: e.label, slot: 'extra', parent: e.parent, pieces });
  }
  return { parts: parts.filter(p => p.pieces.length > 0), gripHint, realParts: realCount, proxyParts: proxyCount };
}
