import {
  AIR_CONTROL,
  CROUCH_HEIGHT,
  CROUCH_SPEED,
  GRAVITY,
  JUMP_SPEED,
  PLAYER_RADIUS,
  SPRINT_SPEED,
  STAND_HEIGHT,
  STEP_HEIGHT,
  WALK_SPEED,
} from '@oh/shared';

export interface MutV3 {
  x: number;
  y: number;
  z: number;
}

export interface CollisionWorld {
  pushOut(p: MutV3, radius: number, bottom: number, top: number): void;
  groundAt(x: number, y: number, z: number, probeUp: number): number | null;
  ceilingHit(x: number, y: number, z: number, height: number): boolean;
}

export interface MoveState {
  pos: MutV3;
  vx: number;
  vy: number;
  vz: number;
  grounded: boolean;
  crouch: boolean;
  yaw: number;
  pitch: number;
}

export interface InputFrame {
  seq: number;
  fwd: number;
  strafe: number;
  jump: boolean;
  crouch: boolean;
  sprint: boolean;
  yaw: number;
  pitch: number;
  dt: number;
}

export function newMoveState(): MoveState {
  return { pos: { x: 0, y: 0, z: 0 }, vx: 0, vy: 0, vz: 0, grounded: true, crouch: false, yaw: 0, pitch: 0 };
}

export function copyMoveState(src: MoveState, dst: MoveState): void {
  dst.pos.x = src.pos.x;
  dst.pos.y = src.pos.y;
  dst.pos.z = src.pos.z;
  dst.vx = src.vx;
  dst.vy = src.vy;
  dst.vz = src.vz;
  dst.grounded = src.grounded;
  dst.crouch = src.crouch;
  dst.yaw = src.yaw;
  dst.pitch = src.pitch;
}

const MAX_SUBSTEP = 0.08;

export function stepMove(s: MoveState, inp: InputFrame, world: CollisionWorld, moveMult: number): void {
  const dt = inp.dt;
  s.yaw = inp.yaw;
  s.pitch = inp.pitch;
  if (inp.crouch) s.crouch = true;
  else if (s.crouch && !world.ceilingHit(s.pos.x, s.pos.y, s.pos.z, STAND_HEIGHT)) s.crouch = false;
  const height = s.crouch ? CROUCH_HEIGHT : STAND_HEIGHT;
  const base = s.crouch ? CROUCH_SPEED : inp.sprint && inp.fwd > 0 ? SPRINT_SPEED : WALK_SPEED;
  const speed = base * moveMult;
  const sy = Math.sin(s.yaw);
  const cy = Math.cos(s.yaw);
  let wx = -sy * inp.fwd + cy * inp.strafe;
  let wz = -cy * inp.fwd - sy * inp.strafe;
  const wl = Math.hypot(wx, wz);
  if (wl > 1) {
    wx /= wl;
    wz /= wl;
  }
  const tx = wx * speed;
  const tz = wz * speed;
  if (s.grounded) {
    s.vx = tx;
    s.vz = tz;
  } else {
    const k = Math.min(1, AIR_CONTROL * 8 * dt);
    s.vx += (tx - s.vx) * k;
    s.vz += (tz - s.vz) * k;
  }
  if (inp.jump && s.grounded && !s.crouch) {
    s.vy = JUMP_SPEED;
    s.grounded = false;
  }
  const mx = s.vx * dt;
  const mz = s.vz * dt;
  const steps = Math.max(1, Math.ceil(Math.hypot(mx, mz) / MAX_SUBSTEP));
  for (let i = 0; i < steps; i++) {
    s.pos.x += mx / steps;
    s.pos.z += mz / steps;
    world.pushOut(s.pos, PLAYER_RADIUS, STEP_HEIGHT, height);
    if (s.grounded) {
      const g = world.groundAt(s.pos.x, s.pos.y, s.pos.z, STEP_HEIGHT);
      if (g !== null && g <= s.pos.y + STEP_HEIGHT && g >= s.pos.y - STEP_HEIGHT * 0.75) s.pos.y = g;
      else s.grounded = false;
    }
  }
  if (!s.grounded) {
    s.vy -= GRAVITY * dt;
    if (s.vy < -40) s.vy = -40;
    const ny = s.pos.y + s.vy * dt;
    if (s.vy > 0 && world.ceilingHit(s.pos.x, s.pos.y, s.pos.z, height + s.vy * dt)) {
      s.vy = 0;
    } else {
      s.pos.y = ny;
    }
    if (s.vy <= 0) {
      const g = world.groundAt(s.pos.x, s.pos.y, s.pos.z, Math.max(STEP_HEIGHT, -s.vy * dt + 0.05));
      if (g !== null && s.pos.y <= g + 0.001) {
        s.pos.y = g;
        s.vy = 0;
        s.grounded = true;
      }
    }
  } else {
    s.vy = 0;
  }
}
