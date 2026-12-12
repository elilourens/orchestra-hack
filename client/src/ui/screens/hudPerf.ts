export const hudPerf = {
  flushes: 0,
  totalMs: 0,
  maxMs: 0,
  record(ms: number): void {
    this.flushes += 1;
    this.totalMs += ms;
    if (ms > this.maxMs) this.maxMs = ms;
  },
  reset(): void {
    this.flushes = 0;
    this.totalMs = 0;
    this.maxMs = 0;
  },
  avg(): number {
    return this.flushes ? this.totalMs / this.flushes : 0;
  },
};
