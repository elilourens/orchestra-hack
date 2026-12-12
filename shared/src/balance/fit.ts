import { MAX_HP } from '../constants.ts';
import type { NumericStat, Range, WeaponStats } from '../weapon.ts';
import { exactShotDamage, exactTtkAt, shotsToKill, sustainedDps, sustainedDpsAt, ttkAt } from './metrics.ts';
import { BALANCE_TABLE, HEAD_SHOT_CAP, SIM_RANGES, TTK_FLOOR, archetypeOf, type Archetype, type ArchetypeRow } from './table.ts';

export type IssueCode = 'one-shot-body' | 'one-shot-head' | 'too-fast' | 'dps' | 'dps-cap' | 'ttk-floor' | 'head-ttk-floor' | 'too-slow' | 'too-slow-far';

export interface EnvelopeIssue {
  code: IssueCode;
  dist: number;
  value: number;
  limit: number;
}

export type BoundsFn = (key: NumericStat) => Range;

const STRONG: ReadonlySet<IssueCode> = new Set(['one-shot-body', 'one-shot-head', 'too-fast', 'dps', 'dps-cap', 'ttk-floor', 'head-ttk-floor']);
const KMIN = 0.01;
const KMAX = 100;
const STEPS = 44;
const PROJECTILE_REPAIR_SPEED = 70;

export function envelopeIssues(w: WeaponStats, arch: Archetype = archetypeOf(w)): EnvelopeIssue[] {
  const env = BALANCE_TABLE[arch].envelope;
  const out: EnvelopeIssue[] = [];
  const shot = w.damage * w.pellets;
  if (shot >= MAX_HP) out.push({ code: 'one-shot-body', dist: 0, value: shot, limit: MAX_HP });
  if (!env.headOneShot && shot * w.headMult >= MAX_HP) out.push({ code: 'one-shot-head', dist: 0, value: shot * w.headMult, limit: MAX_HP });
  const ref = ttkAt(w, env.refRange);
  if (ref < env.ttkMin) out.push({ code: 'too-fast', dist: env.refRange, value: ref, limit: env.ttkMin });
  if (ref > env.ttkMax) out.push({ code: 'too-slow', dist: env.refRange, value: ref, limit: env.ttkMax });
  const dps = sustainedDpsAt(w, env.refRange);
  if (dps > env.dpsMax) out.push({ code: 'dps', dist: env.refRange, value: dps, limit: env.dpsMax });
  const legacy = sustainedDps(w);
  if (legacy > env.dpsCap) out.push({ code: 'dps-cap', dist: 0, value: legacy, limit: env.dpsCap });
  for (const f of env.far) {
    const t = ttkAt(w, f.range);
    if (t > f.ttkMax) out.push({ code: 'too-slow-far', dist: f.range, value: t, limit: f.ttkMax });
  }
  for (const dist of SIM_RANGES) {
    const t = ttkAt(w, dist);
    if (t < TTK_FLOOR) out.push({ code: 'ttk-floor', dist, value: t, limit: TTK_FLOOR });
    const headShot = exactShotDamage(w, dist, 'head');
    const oneShotOk = env.headOneShot && shotsToKill(headShot, MAX_HP) === 1;
    const th = exactTtkAt(w, dist, MAX_HP, 'head');
    if (!oneShotOk && th < TTK_FLOOR) out.push({ code: 'head-ttk-floor', dist, value: th, limit: TTK_FLOOR });
  }
  return out;
}

export function isStrongIssue(code: IssueCode): boolean {
  return STRONG.has(code);
}

function strongOk(w: WeaponStats, arch: Archetype): boolean {
  return envelopeIssues(w, arch).every(i => !STRONG.has(i.code));
}

function weakOk(w: WeaponStats, arch: Archetype): boolean {
  return envelopeIssues(w, arch).every(i => STRONG.has(i.code));
}

function clampNum(v: number, r: Range): number {
  return Math.min(r[1], Math.max(r[0], v));
}

export function headMultCap(shotDamage: number, bounds: Range): number {
  const raw = Math.floor(HEAD_SHOT_CAP / Math.max(1e-6, shotDamage) / 0.05 + 1e-9) * 0.05;
  return Math.round(Math.max(bounds[0], Math.min(bounds[1], raw)) * 100) / 100;
}

export function scalePower(base: WeaponStats, k: number, bounds: BoundsFn, maxShot: number, arch: Archetype): WeaponStats {
  const capHead = (out: WeaponStats) => {
    if (!BALANCE_TABLE[arch].envelope.headOneShot) out.headMult = Math.min(out.headMult, headMultCap(out.damage * out.pellets, bounds('headMult')));
    return out;
  };
  if (k === 1) return capHead({ ...base });
  const db = bounds('damage');
  const dRange: Range = [db[0], Math.max(db[0], Math.min(db[1], maxShot / base.pellets))];
  const rRange = bounds('rpm');
  const power = base.damage * base.rpm * k;
  let d = clampNum(base.damage * Math.sqrt(k), dRange);
  const r = clampNum(power / d, rRange);
  d = clampNum(power / r, dRange);
  return capHead({ ...base, damage: Math.max(0.5, Math.floor(d * 2 + 1e-6) / 2), rpm: Math.round(r) });
}

function boundary(pred: (k: number) => boolean, okLow: boolean): number {
  let lo = Math.log(KMIN);
  let hi = Math.log(KMAX);
  for (let i = 0; i < STEPS; i++) {
    const mid = (lo + hi) / 2;
    const ok = pred(Math.exp(mid));
    if (ok === okLow) lo = mid;
    else hi = mid;
  }
  return Math.exp(okLow ? lo : hi);
}

interface Solved {
  w: WeaponStats;
  feasible: boolean;
}

function solve(base: WeaponStats, bounds: BoundsFn, maxShot: number, arch: Archetype): Solved {
  const at = (k: number) => scalePower(base, k, bounds, maxShot, arch);
  const s = (k: number) => strongOk(at(k), arch);
  const wk = (k: number) => weakOk(at(k), arch);
  const s1 = s(1);
  const w1 = wk(1);
  if (s1 && w1) return { w: at(1), feasible: true };
  const kDown = s1 ? (s(KMAX) ? KMAX : Math.max(1, boundary(s, true))) : !s(KMIN) ? KMIN : boundary(s, true);
  const kUp = w1 ? (wk(KMIN) ? KMIN : Math.min(1, boundary(wk, false))) : !wk(KMAX) ? Infinity : boundary(wk, false);
  if (kUp <= kDown) {
    const k = Math.min(kDown, Math.max(kUp, 1));
    return { w: at(k), feasible: true };
  }
  return { w: s1 ? at(1) : at(kDown), feasible: false };
}

type Repair = (out: WeaponStats, set: (key: NumericStat, v: number) => void, ref: ArchetypeRow['reference']) => void;

const REPAIRS: readonly Repair[] = [
  (o, set, ref) => {
    if (o.spreadDeg > ref.spreadDeg) set('spreadDeg', ref.spreadDeg);
  },
  (o, set, ref) => {
    const speed = ref.projectileSpeed > 0 ? ref.projectileSpeed : PROJECTILE_REPAIR_SPEED;
    if (o.fireMode === 'projectile' && o.projectileSpeed < speed) set('projectileSpeed', speed);
  },
  (o, set, ref) => {
    if (o.falloffMin < ref.falloffMin) set('falloffMin', ref.falloffMin);
    if (o.falloffStart < ref.falloffStart) set('falloffStart', Math.min(ref.falloffStart, o.range));
  },
  (o, set, ref) => {
    if (o.range < ref.range) set('range', ref.range);
    if (o.falloffStart < ref.falloffStart) set('falloffStart', Math.min(ref.falloffStart, o.range));
  },
  (o, set, ref) => {
    if (o.reloadMs > ref.reloadMs) set('reloadMs', ref.reloadMs);
  },
  (o, set, ref) => {
    if (o.magSize < ref.magSize) set('magSize', ref.magSize);
  },
];

export function repairSteps(w: WeaponStats, arch: Archetype, bounds: BoundsFn): WeaponStats[] {
  const ref = BALANCE_TABLE[arch].reference;
  const out: WeaponStats = { ...w };
  const set = (key: NumericStat, v: number) => {
    out[key] = clampNum(v, bounds(key));
  };
  const steps: WeaponStats[] = [];
  for (const r of REPAIRS) {
    const before = JSON.stringify(out);
    r(out, set, ref);
    if (JSON.stringify(out) !== before) steps.push({ ...out });
  }
  return steps;
}

export function fitEnvelope(w: WeaponStats, bounds: BoundsFn, maxShot: number): WeaponStats {
  const arch = archetypeOf(w);
  if (envelopeIssues(w, arch).length === 0) return w;
  const first = solve(w, bounds, maxShot, arch);
  if (first.feasible) return first.w;
  let last = first.w;
  for (const step of repairSteps(w, arch, bounds)) {
    const r = solve(step, bounds, maxShot, arch);
    if (r.feasible) return r.w;
    last = r.w;
  }
  return last;
}
