export interface Tracked {
  id: string;
  kind: number;
  state: number;
  dead: boolean;
  deadAtMs: number;
  serverSpeed: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  lastX: number;
  lastZ: number;
  phase: number;
  attack: number;
  flash: number;
  hitPending: boolean;
  dist: number;
  slot: number;
  seen: number;
  score: number;
  want: boolean;
}

export function newTracked(): Tracked {
  return { id: '', kind: 0, state: 0, dead: false, deadAtMs: 0, serverSpeed: 0, x: 0, y: 0, z: 0, yaw: 0, speed: 0, lastX: 0, lastZ: 0, phase: 0, attack: 0, flash: 0, hitPending: false, dist: 0, slot: -1, seen: 0, score: 0, want: false };
}
