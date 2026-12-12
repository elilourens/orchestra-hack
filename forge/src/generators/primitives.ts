import type { GeneratorStatus, WeaponClass } from '@oh/shared';
import { classifyPrompt, deriveStats, rng, themeColors, type PromptTraits } from '../classify.ts';
import type { ForgeEnv } from '../env.ts';
import { writeWeaponGlb } from '../geometry/glb.ts';
import { compose, type V3 } from '../geometry/math.ts';
import { type Geom, type MaterialSpec, type Piece, type Role, transformGeom } from '../geometry/mesh.ts';
import { box, chamferBox, cone, cylinder, cylinderZ, taperedBox, torus } from '../geometry/prims.ts';
import { type FitPart, runFit } from '../kit/fit.ts';
import { DEFAULT_ROLE_COLORS } from '../kit/resolve.ts';
import type { GeneratedWeapon, GeneratorContext, WeaponGenerator } from '../types.ts';
import { primitiveCharacterOutput } from './character.ts';

interface Dims {
  body: V3;
  barrelLen: number;
  barrelR: number;
  barrels: number;
  grip: number;
  stock: number;
  mag: number;
  scope: boolean;
}

const DIMS: Record<WeaponClass, Dims> = {
  pistol: { body: [0.034, 0.055, 0.2], barrelLen: 0.07, barrelR: 0.011, barrels: 1, grip: 0.11, stock: 0, mag: 0, scope: false },
  smg: { body: [0.045, 0.07, 0.3], barrelLen: 0.12, barrelR: 0.012, barrels: 1, grip: 0.11, stock: 0.16, mag: 0.16, scope: false },
  rifle: { body: [0.05, 0.08, 0.42], barrelLen: 0.3, barrelR: 0.013, barrels: 1, grip: 0.12, stock: 0.26, mag: 0.15, scope: false },
  shotgun: { body: [0.055, 0.075, 0.36], barrelLen: 0.38, barrelR: 0.017, barrels: 2, grip: 0.12, stock: 0.28, mag: 0, scope: false },
  sniper: { body: [0.05, 0.08, 0.48], barrelLen: 0.5, barrelR: 0.011, barrels: 1, grip: 0.12, stock: 0.3, mag: 0.09, scope: true },
  launcher: { body: [0.1, 0.11, 0.55], barrelLen: 0.35, barrelR: 0.05, barrels: 1, grip: 0.12, stock: 0.15, mag: 0, scope: true },
};

const CLASS_COLORS: Record<WeaponClass, Partial<Record<Role, string>>> = {
  pistol: { primary: '#4a4f58', secondary: '#1f2126', accent: '#c0752a' },
  smg: { primary: '#3d4a3a', secondary: '#1c1f1b', accent: '#d0a030' },
  rifle: { primary: '#5a5040', secondary: '#24221f', accent: '#b04a2a' },
  shotgun: { primary: '#6b4325', secondary: '#2b2420', accent: '#a07a3a' },
  sniper: { primary: '#3a4048', secondary: '#16181c', accent: '#5fb0d0' },
  launcher: { primary: '#556040', secondary: '#23261d', accent: '#e0a020' },
};

function at(g: Geom, p: V3, rot: V3 = [0, 0, 0]): Geom {
  return transformGeom(g, compose(p, rot, [1, 1, 1]));
}

export function primitiveParts(traits: PromptTraits): FitPart[] {
  const d = DIMS[traits.weaponClass];
  const r = rng(traits.seed ^ 0x51ed270b);
  const k = 0.9 + r() * 0.2;
  const palette: Record<Role, string> = { ...DEFAULT_ROLE_COLORS, ...CLASS_COLORS[traits.weaponClass], ...themeColors(traits.themes) };
  const m = (role: Role): MaterialSpec => ({ role, color: palette[role] });
  const parts: FitPart[] = [];
  const part = (id: string, slot: string, parent: string | undefined, pieces: Piece[]): void => {
    parts.push({ id, slot, parent, pieces });
  };
  const [bw, bh, bl] = [d.body[0], d.body[1], d.body[2] * k];
  const bodyFront = -bl * 0.62;
  const bodyCz = bodyFront + bl / 2;
  part('body', 'body', undefined, [
    { mat: m('primary'), geom: at(chamferBox(bw, bh, bl, Math.min(bw, bh) * 0.18), [0, bh / 2, bodyCz]) },
    { mat: m('secondary'), geom: at(box(bw * 1.04, bh * 0.2, bl * 0.6), [0, bh * 0.25, bodyCz]) },
  ]);
  const barrelLen = d.barrelLen * k;
  const barrelY = bh * 0.62;
  const barrelPieces: Piece[] = [];
  for (let i = 0; i < d.barrels; i++) {
    const dx = d.barrels > 1 ? (i - (d.barrels - 1) / 2) * d.barrelR * 2.1 : 0;
    barrelPieces.push({ mat: m(traits.weaponClass === 'launcher' ? 'primary' : 'metal'), geom: at(cylinderZ(d.barrelR, d.barrelR, barrelLen + 0.01, 14), [dx, barrelY, bodyFront - barrelLen / 2 + 0.005]) });
  }
  barrelPieces.push({ mat: m('accent'), geom: at(cylinderZ(d.barrelR * (d.barrels > 1 ? 2.3 : 1.25), d.barrelR * (d.barrels > 1 ? 2.3 : 1.25), 0.018, 14), [0, barrelY, bodyFront - barrelLen + 0.009]) });
  part('barrel', 'barrel', 'body', barrelPieces);
  const gripH = d.grip;
  const grip = taperedBox(bw * 0.8, gripH, 0.04, 1, 1);
  for (let i = 0; i < grip.pos.length; i += 3) grip.pos[i + 2] = grip.pos[i + 2]! + (0.5 - (grip.pos[i + 1]! + gripH / 2) / gripH) * 0.035;
  part('grip', 'grip', 'body', [{ mat: m(traits.themes.includes('wood') || traits.themes.includes('steampunk') ? 'wood' : 'secondary'), geom: at(grip, [0, -gripH / 2 + 0.004, 0.0]) }]);
  if (d.stock > 0) {
    part('stock', 'stock', 'body', [{ mat: m(traits.themes.includes('wood') ? 'wood' : 'secondary'), geom: at(taperedBox(bw * 0.8, bh * 1.3, d.stock * k, 0.55), [0, bh * 0.35, bodyFront + bl + (d.stock * k) / 2 - 0.005]) }]);
  }
  if (d.mag > 0) {
    part('mag', 'mag', 'body', [{ mat: m('secondary'), geom: at(box(bw * 0.55, d.mag, 0.05), [0, -d.mag / 2 + 0.004, bodyFront + bl * 0.3], [-8, 0, 0]) }]);
  }
  if (d.scope) {
    const sr = Math.max(0.018, bw * 0.35);
    part('scope', 'sight', 'body', [
      { mat: m('secondary'), geom: at(cylinderZ(sr, sr, bl * 0.5, 14), [0, bh + sr + 0.012, bodyCz]) },
      { mat: m('metal'), geom: at(box(bw * 0.4, 0.016, bl * 0.2), [0, bh + 0.006, bodyCz]) },
      { mat: m('glass'), geom: at(cylinderZ(sr * 0.85, sr * 0.85, 0.004, 14), [0, bh + sr + 0.012, bodyCz - bl * 0.25 - 0.002]) },
    ]);
  } else {
    part('sight', 'sight', 'body', [{ mat: m('metal'), geom: at(box(0.01, 0.014, 0.02), [0, bh + 0.006, bodyFront + 0.02]) }]);
  }
  const deco: Piece[] = [];
  if (traits.themes.includes('frost')) for (let i = 0; i < 3; i++) deco.push({ mat: m('glass'), geom: at(cone(0.012, 0.05 + i * 0.012, 6), [(i - 1) * 0.012, bh + 0.025, bodyCz - 0.04 + i * 0.03]) });
  if (traits.themes.includes('steampunk')) {
    deco.push({ mat: m('brass'), geom: at(cylinder(0.035, 0.035, 0.008, 14), [bw / 2 + 0.004, bh / 2, bodyCz], [0, 0, 90]) });
    deco.push({ mat: m('brass'), geom: at(cylinderZ(0.01, 0.01, bl * 0.7, 10), [0, bh + 0.01, bodyCz]) });
  }
  if (traits.themes.includes('plasma') || traits.themes.includes('toxic') || traits.themes.includes('fire')) {
    for (let i = 0; i < 2; i++) deco.push({ mat: m('emissive'), geom: at(torus(d.barrelR * 1.6, d.barrelR * 0.35, 6, 14), [0, barrelY, bodyFront - barrelLen * (0.3 + i * 0.3)], [90, 0, 0]) });
  }
  if (traits.themes.includes('beast') || traits.themes.includes('bone')) {
    for (let i = 0; i < 5; i++) deco.push({ mat: m('bone'), geom: at(cone(0.006, 0.02, 6), [0, barrelY - d.barrelR - 0.008, bodyFront - barrelLen * (0.15 + i * 0.17)], [180, 0, 0]) });
  }
  if (traits.themes.includes('scrap')) deco.push({ mat: m('accent'), geom: at(box(0.004, bh * 0.7, bl * 0.3), [-bw / 2 - 0.002, bh / 2, bodyCz + 0.03], [0, 0, 6]) });
  if (deco.length) part('deco', 'deco', 'body', deco);
  return parts;
}

export async function generatePrimitiveWeapon(prompt: string): Promise<GeneratedWeapon> {
  const traits = classifyPrompt(prompt);
  const stats = deriveStats(prompt, traits);
  const fit = await runFit(primitiveParts(traits), { weaponClass: traits.weaponClass, snap: true });
  const glb = await writeWeaponGlb(fit.groups, { name: stats.name, grip: fit.attach.grip, muzzle: fit.attach.muzzle });
  return { glb, rawStats: stats, tris: fit.report.tris, attach: fit.attach, fit: fit.report, mode: 'mock', costUsd: 0, conceptUsed: false };
}

export const primitivesGenerator: WeaponGenerator = {
  id: 'primitives',
  concept: 'none',
  kinds: ['weapon', 'character'],
  status(_env: ForgeEnv, _mock: boolean): GeneratorStatus {
    return { id: 'primitives', available: true, mode: 'mock', reason: 'procedural primitives from prompt keywords (always available)' };
  },
  async generate(prompt: string, ctx: GeneratorContext): Promise<GeneratedWeapon> {
    const t0 = Date.now();
    const out = ctx.kind === 'character' ? await primitiveCharacterOutput(prompt, true) : await generatePrimitiveWeapon(prompt);
    ctx.costs.record({ generator: 'primitives', model: 'procedural', mode: 'mock', usd: 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
    return out;
  },
};
