import { copyMoveState, newMoveState, stepMove, type CollisionWorld, type InputFrame, type MoveState } from './controller.ts';

export interface PredictedFrame extends InputFrame {
  px: number;
  py: number;
  pz: number;
}

export class InputHistory {
  readonly cap: number;
  private frames: PredictedFrame[] = [];
  private head = 0;
  private count = 0;

  constructor(cap = 240) {
    this.cap = cap;
    for (let i = 0; i < cap; i++) this.frames.push({ seq: 0, fwd: 0, strafe: 0, jump: false, crouch: false, sprint: false, yaw: 0, pitch: 0, dt: 0, px: 0, py: 0, pz: 0 });
  }

  get size(): number {
    return this.count;
  }

  push(f: InputFrame, pos: { x: number; y: number; z: number }): void {
    const slot = this.frames[(this.head + this.count) % this.cap]!;
    if (this.count === this.cap) this.head = (this.head + 1) % this.cap;
    else this.count++;
    slot.seq = f.seq;
    slot.fwd = f.fwd;
    slot.strafe = f.strafe;
    slot.jump = f.jump;
    slot.crouch = f.crouch;
    slot.sprint = f.sprint;
    slot.yaw = f.yaw;
    slot.pitch = f.pitch;
    slot.dt = f.dt;
    slot.px = pos.x;
    slot.py = pos.y;
    slot.pz = pos.z;
  }

  predictedAt(seq: number): PredictedFrame | null {
    for (let i = this.count - 1; i >= 0; i--) {
      const f = this.frames[(this.head + i) % this.cap]!;
      if (f.seq === seq) return f;
      if (f.seq < seq) return null;
    }
    return null;
  }

  dropThrough(seq: number): void {
    while (this.count > 0 && this.frames[this.head]!.seq <= seq) {
      this.head = (this.head + 1) % this.cap;
      this.count--;
    }
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
  }

  forEach(cb: (f: InputFrame) => void): void {
    for (let i = 0; i < this.count; i++) cb(this.frames[(this.head + i) % this.cap]!);
  }
}

const scratch = newMoveState();

export function reconcile(
  state: MoveState,
  history: InputHistory,
  ackSeq: number,
  sx: number,
  sy: number,
  sz: number,
  world: CollisionWorld,
  moveMult: number,
  base: { grounded: boolean; crouch: boolean; vx: number; vy: number; vz: number },
): number {
  history.dropThrough(ackSeq);
  copyMoveState(state, scratch);
  scratch.pos.x = sx;
  scratch.pos.y = sy;
  scratch.pos.z = sz;
  scratch.vx = base.vx;
  scratch.vy = base.vy;
  scratch.vz = base.vz;
  scratch.grounded = base.grounded;
  scratch.crouch = base.crouch;
  let replayed = 0;
  history.forEach(f => {
    stepMove(scratch, f, world, moveMult);
    replayed++;
  });
  const yaw = state.yaw;
  const pitch = state.pitch;
  copyMoveState(scratch, state);
  state.yaw = yaw;
  state.pitch = pitch;
  return replayed;
}
