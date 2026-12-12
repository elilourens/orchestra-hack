import { hash01 } from '../hit.ts';
import type { WeaponStats } from '../weapon.ts';
import { BALANCE_TABLE, archetypeOf, type Archetype } from './table.ts';

export interface Stance {
  sprint: boolean;
  crouch: boolean;
  airborne: boolean;
}

export interface WeaponHandling {
  archetype: Archetype;
  spreadHip: number;
  spreadSprint: number;
  spreadCrouch: number;
  spreadAir: number;
  recoilPitch: number;
  recoilYaw: number;
  recovery: number;
}

const DEG = Math.PI / 180;

function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function recoilScale(w: Pick<WeaponStats, 'damage' | 'pellets'>, arch: Archetype): number {
  const ref = BALANCE_TABLE[arch].reference;
  const k = Math.sqrt((w.damage * w.pellets) / Math.max(1e-6, ref.damage * ref.pellets));
  return Math.min(1.8, Math.max(0.6, k));
}

export function weaponHandling(w: WeaponStats): WeaponHandling {
  const archetype = archetypeOf(w);
  const h = BALANCE_TABLE[archetype].handling;
  const hip = w.spreadDeg;
  const k = recoilScale(w, archetype);
  return {
    archetype,
    spreadHip: hip,
    spreadSprint: r2(Math.max(hip * h.sprintMult, hip + h.sprintAdd)),
    spreadCrouch: r2(hip * h.crouchMult),
    spreadAir: r2(Math.max(hip * h.airMult, hip + h.sprintAdd * 0.5)),
    recoilPitch: r2(h.recoilPitch * k),
    recoilYaw: r2(h.recoilYaw * k),
    recovery: h.recovery,
  };
}

export function effectiveSpreadDeg(h: WeaponHandling, s: Stance): number {
  if (s.airborne) return h.spreadAir;
  if (s.sprint) return h.spreadSprint;
  if (s.crouch) return h.spreadCrouch;
  return h.spreadHip;
}

export interface RecoilState {
  pitch: number;
  yaw: number;
}

export function newRecoil(): RecoilState {
  return { pitch: 0, yaw: 0 };
}

export function recoilKick(st: RecoilState, h: WeaponHandling, seq: number, crouch: boolean): { pitch: number; yaw: number } {
  const m = crouch ? 0.8 : 1;
  const pitch = h.recoilPitch * m * DEG;
  const side = hash01(seq * 1.37 + 0.21) * 2 - 1;
  const yaw = h.recoilYaw * m * side * DEG;
  st.pitch += pitch;
  st.yaw += yaw;
  return { pitch, yaw };
}

export function recoilRecover(st: RecoilState, h: WeaponHandling, dt: number): { pitch: number; yaw: number } {
  const step = h.recovery * DEG * dt;
  const total = Math.hypot(st.pitch, st.yaw);
  if (total <= 1e-9) {
    st.pitch = 0;
    st.yaw = 0;
    return { pitch: 0, yaw: 0 };
  }
  const f = Math.min(1, step / total);
  const dp = st.pitch * f;
  const dy = st.yaw * f;
  st.pitch -= dp;
  st.yaw -= dy;
  return { pitch: -dp, yaw: -dy };
}
