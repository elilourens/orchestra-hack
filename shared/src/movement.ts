export const STAMINA_MAX = 100;
export const STAMINA_DRAIN_PER_S = 22;
export const STAMINA_REGEN_PER_S = 28;
export const STAMINA_REGEN_DELAY_MS = 900;
export const STAMINA_MIN_TO_SPRINT = 15;
export const STAMINA_JUMP_COST = 8;
export const STAMINA_SERVER_SLACK = 25;
export const SPRINT_GRACE_MS = 700;

export interface Stamina {
  value: number;
  sinceDrainMs: number;
  exhausted: boolean;
}

export function newStamina(): Stamina {
  return { value: STAMINA_MAX, sinceDrainMs: STAMINA_REGEN_DELAY_MS, exhausted: false };
}

export function canSprint(s: Stamina): boolean {
  return !s.exhausted && s.value > 0;
}

export function stepStamina(s: Stamina, sprinting: boolean, dtSec: number): void {
  const dt = Math.max(0, Math.min(dtSec, 1));
  if (sprinting) {
    s.value = Math.max(0, s.value - STAMINA_DRAIN_PER_S * dt);
    s.sinceDrainMs = 0;
    if (s.value <= 0) s.exhausted = true;
    return;
  }
  s.sinceDrainMs += dt * 1000;
  if (s.sinceDrainMs >= STAMINA_REGEN_DELAY_MS) s.value = Math.min(STAMINA_MAX, s.value + STAMINA_REGEN_PER_S * dt);
  if (s.exhausted && s.value >= STAMINA_MIN_TO_SPRINT) s.exhausted = false;
}

export function spendJump(s: Stamina): void {
  s.value = Math.max(0, s.value - STAMINA_JUMP_COST);
  s.sinceDrainMs = 0;
}
