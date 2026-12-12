export interface Snapshot {
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  flags: number;
}

export function lerpAngle(a: number, b: number, k: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}

export class InterpBuffer {
  readonly cap: number;
  private buf: Snapshot[];
  private start = 0;
  private count = 0;

  constructor(cap = 32) {
    this.cap = cap;
    this.buf = [];
    for (let i = 0; i < cap; i++) this.buf.push({ t: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, flags: 0 });
  }

  get size(): number {
    return this.count;
  }

  clear(): void {
    this.start = 0;
    this.count = 0;
  }

  at(i: number): Snapshot {
    return this.buf[(this.start + i) % this.cap]!;
  }

  latest(): Snapshot | null {
    return this.count > 0 ? this.at(this.count - 1) : null;
  }

  push(t: number, x: number, y: number, z: number, yaw: number, pitch: number, flags: number): void {
    const last = this.latest();
    if (last && t <= last.t) {
      if (t === last.t) {
        last.x = x;
        last.y = y;
        last.z = z;
        last.yaw = yaw;
        last.pitch = pitch;
        last.flags = flags;
      }
      return;
    }
    let slot: Snapshot;
    if (this.count < this.cap) {
      slot = this.buf[(this.start + this.count) % this.cap]!;
      this.count++;
    } else {
      slot = this.buf[this.start]!;
      this.start = (this.start + 1) % this.cap;
    }
    slot.t = t;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.yaw = yaw;
    slot.pitch = pitch;
    slot.flags = flags;
  }

  sample(t: number, out: Snapshot, maxExtrapolateMs = 100): boolean {
    if (this.count === 0) return false;
    const first = this.at(0);
    if (this.count === 1 || t <= first.t) {
      copy(this.count === 1 ? first : first, out);
      out.t = t;
      return true;
    }
    for (let i = 1; i < this.count; i++) {
      const b = this.at(i);
      if (b.t >= t) {
        const a = this.at(i - 1);
        const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
        out.t = t;
        out.x = a.x + (b.x - a.x) * k;
        out.y = a.y + (b.y - a.y) * k;
        out.z = a.z + (b.z - a.z) * k;
        out.yaw = lerpAngle(a.yaw, b.yaw, k);
        out.pitch = a.pitch + (b.pitch - a.pitch) * k;
        out.flags = k < 0.5 ? a.flags : b.flags;
        return true;
      }
    }
    const b = this.at(this.count - 1);
    const a = this.at(this.count - 2);
    const span = b.t - a.t;
    const over = Math.min(t - b.t, maxExtrapolateMs);
    const k = span > 0 && span < 250 ? over / span : 0;
    out.t = t;
    out.x = b.x + (b.x - a.x) * k;
    out.y = b.y + (b.y - a.y) * k;
    out.z = b.z + (b.z - a.z) * k;
    out.yaw = b.yaw;
    out.pitch = b.pitch;
    out.flags = b.flags;
    return true;
  }
}

function copy(s: Snapshot, out: Snapshot): void {
  out.t = s.t;
  out.x = s.x;
  out.y = s.y;
  out.z = s.z;
  out.yaw = s.yaw;
  out.pitch = s.pitch;
  out.flags = s.flags;
}

export class ClockSync {
  private offset = 0;
  private have = false;

  observe(serverMs: number, localMs: number): void {
    const o = localMs - serverMs;
    if (!this.have) {
      this.offset = o;
      this.have = true;
      return;
    }
    if (o < this.offset) this.offset = o;
    else this.offset += (o - this.offset) * 0.01;
  }

  toServer(localMs: number): number {
    return localMs - this.offset;
  }

  toLocal(serverMs: number): number {
    return serverMs + this.offset;
  }

  get ready(): boolean {
    return this.have;
  }
}
