import { CHARACTER_HITBOX, STAND_HEIGHT, normalizePrompt, sanitizeName } from '@oh/shared';
import { hashSeed, rng } from '../classify.ts';
import { writeMeshGlb } from '../geometry/glb.ts';
import { compose, type V3 } from '../geometry/math.ts';
import { type Geom, type MaterialSpec, type Piece, type Role, groupsTris, mergeByMaterial, transformGeom } from '../geometry/mesh.ts';
import { box, chamferBox, cylinder, sphere } from '../geometry/prims.ts';
import type { GeneratedWeapon } from '../types.ts';

const OUTFITS: { words: string[]; jacket: string; pants: string; accent: string; name: string }[] = [
  { words: ['hunter', 'zombie', 'slayer'], jacket: '#7a4a1f', pants: '#3a3a30', accent: '#e07a1a', name: 'Zombie Hunter' },
  { words: ['medic', 'doctor', 'nurse'], jacket: '#d8d4c8', pants: '#3b4b5b', accent: '#b02020', name: 'Field Medic' },
  { words: ['police', 'cop', 'officer', 'swat'], jacket: '#1f2a3a', pants: '#1a1d24', accent: '#c8b030', name: 'Night Officer' },
  { words: ['priest', 'exorcist', 'nun'], jacket: '#16161a', pants: '#202024', accent: '#d8d0b0', name: 'Exorcist' },
  { words: ['scavenger', 'wasteland', 'rusty', 'scrap'], jacket: '#6b5a3a', pants: '#4a4232', accent: '#9a6a2a', name: 'Scavenger' },
  { words: ['corgi', 'dog', 'pup'], jacket: '#5a3e2a', pants: '#2e3330', accent: '#e0a040', name: 'Corgi Survivor' },
];

const SKIN = ['#e0b896', '#c58f6a', '#8d5a3c', '#5e3a26', '#f0cfb0'];

export interface CharacterBuild {
  glb: Uint8Array;
  tris: number;
  name: string;
  height: number;
  sockets: Record<string, [number, number, number]>;
}

function at(g: Geom, p: V3, rot: V3 = [0, 0, 0], s: V3 = [1, 1, 1]): Geom {
  return transformGeom(g, compose(p, rot, s));
}

function limb(r1: number, r2: number, from: V3, to: V3): Geom {
  const d: V3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  const mid: V3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
  const rz = (Math.atan2(-d[0], d[1]) * 180) / Math.PI;
  const rx = (Math.atan2(d[2], Math.hypot(d[0], d[1])) * 180) / Math.PI;
  return at(cylinder(r2, r1, len, 10), mid, [rx, 0, rz]);
}

export async function buildPrimitiveCharacter(prompt: string): Promise<CharacterBuild> {
  const text = normalizePrompt(prompt);
  const seed = hashSeed(text);
  const r = rng(seed ^ 0x2c1b3c6d);
  const outfit = OUTFITS.find(o => o.words.some(w => text.includes(w))) ?? OUTFITS[seed % OUTFITS.length]!;
  const skin = SKIN[seed % SKIN.length]!;
  const m = (role: Role, color: string): MaterialSpec => ({ role, color });
  const jacket = m('fabric', outfit.jacket);
  const pants = m('fabric', outfit.pants);
  const accent = m('accent', outfit.accent);
  const leather = m('leather', '#2a1d14');
  const metal = m('metal', '#6a6e74');
  const skinM = m('skin', skin);
  const glow = m('emissive', '#d8f0ff');
  const H = STAND_HEIGHT - 0.03;
  const p: Piece[] = [];
  const add = (mat: MaterialSpec, geom: Geom): void => {
    p.push({ mat, geom });
  };
  for (const sx of [-1, 1]) {
    const x = 0.1 * sx;
    add(leather, at(chamferBox(0.12, 0.11, 0.26, 0.02), [x, 0.055, -0.03]));
    add(pants, limb(0.06, 0.065, [x, 0.1, 0], [x, 0.5, 0]));
    add(m('secondary', '#3a3a36'), at(box(0.13, 0.1, 0.06), [x, 0.5, -0.06]));
    add(pants, limb(0.065, 0.08, [x, 0.5, 0], [x * 1.05, 0.92, 0]));
    const shoulder: V3 = [0.22 * sx, 1.42, 0];
    const elbow: V3 = [0.36 * sx, 1.18, 0.02];
    const wrist: V3 = [0.46 * sx, 0.96, 0];
    add(jacket, at(sphere(0.075, 10, 6), shoulder));
    add(jacket, limb(0.065, 0.055, shoulder, elbow));
    add(jacket, limb(0.055, 0.045, elbow, wrist));
    add(accent, at(cylinder(0.05, 0.05, 0.04, 10), wrist, [0, 0, (Math.atan2(0.1 * sx, 0.22) * 180) / Math.PI]));
    add(skinM, at(chamferBox(0.07, 0.11, 0.04, 0.01), [0.49 * sx, 0.88, 0], [0, 0, 18 * sx]));
  }
  add(pants, at(chamferBox(0.32, 0.18, 0.2, 0.03), [0, 0.98, 0]));
  add(leather, at(box(0.34, 0.05, 0.22), [0, 1.04, 0]));
  add(metal, at(box(0.06, 0.04, 0.02), [0, 1.04, -0.115]));
  add(jacket, at(chamferBox(0.42, 0.42, 0.24, 0.04), [0, 1.27, 0]));
  add(accent, at(chamferBox(0.36, 0.3, 0.05, 0.015), [0, 1.27, -0.13]));
  add(leather, at(box(0.06, 0.5, 0.26), [0.1, 1.28, 0], [0, 0, -28]));
  add(m('secondary', '#3d4232'), at(chamferBox(0.3, 0.36, 0.14, 0.03), [0, 1.3, 0.18]));
  add(m('secondary', '#2f3328'), at(box(0.26, 0.08, 0.12), [0, 1.08, 0.18]));
  add(metal, at(cylinder(0.025, 0.025, 0.1, 8), [-0.14, 1.36, -0.13], [90, 0, 0]));
  add(glow, at(cylinder(0.02, 0.02, 0.01, 8), [-0.14, 1.36, -0.185], [90, 0, 0]));
  add(skinM, at(cylinder(0.055, 0.06, 0.1, 10), [0, 1.5, 0]));
  const hy = CHARACTER_HITBOX.headCenterY - 0.03;
  add(skinM, at(sphere(0.115, 14, 10), [0, hy, 0], [0, 0, 0], [0.95, 1.1, 1]));
  add(skinM, at(box(0.06, 0.05, 0.05), [0, hy - 0.02, -0.11]));
  add(m('secondary', '#1a1a1a'), at(box(0.17, 0.035, 0.04), [0, hy + 0.025, -0.095]));
  const hooded = r() > 0.5;
  if (hooded) add(jacket, at(sphere(0.135, 12, 8), [0, hy + 0.03, 0.025], [0, 0, 0], [1, 1.05, 1.05]));
  else add(m('metal', '#4a5040'), at(sphere(0.13, 12, 6), [0, hy + 0.05, 0.01], [0, 0, 0], [1, 0.75, 1.05]));
  add(glow, at(box(0.15, 0.03, 0.02), [0, hy + 0.03, -0.12]));
  let groups = mergeByMaterial(p);
  let minY = Infinity;
  let maxY = -Infinity;
  for (const g of groups) {
    for (let i = 1; i < g.geom.pos.length; i += 3) {
      minY = Math.min(minY, g.geom.pos[i]!);
      maxY = Math.max(maxY, g.geom.pos[i]!);
    }
  }
  const s = H / (maxY - minY);
  groups = groups.map(g => ({ mat: g.mat, geom: transformGeom(g.geom, compose([0, -minY * s, 0], [0, 0, 0], [s, s, s])) }));
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  const sockets: Record<string, [number, number, number]> = { hand_r: [r3(0.49 * s), r3(0.88 * s - minY * s), 0], head: [0, r3(hy * s - minY * s), 0] };
  const name = sanitizeName(`${outfit.name}`, 'Survivor');
  const glb = await writeMeshGlb(groups, name, { sockets, height: r3(H) }, 'character');
  return { glb, tris: groupsTris(groups), name, height: r3(H), sockets };
}

export async function primitiveCharacterOutput(prompt: string, mock: boolean): Promise<GeneratedWeapon> {
  const c = await buildPrimitiveCharacter(prompt);
  return {
    glb: c.glb,
    rawStats: null,
    tris: c.tris,
    attach: { grip: c.sockets.hand_r!, muzzle: c.sockets.head! },
    fit: null,
    mode: mock ? 'mock' : 'live',
    costUsd: 0,
    conceptUsed: false,
    name: c.name,
    height: c.height,
    sockets: c.sockets,
  };
}
