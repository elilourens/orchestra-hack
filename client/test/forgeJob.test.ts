import { describe, expect, it } from 'vitest';
import type { ForgeEvent, GenerateResult } from '@oh/shared';
import type { ForgeHandlers, ForgeRequest, LoadoutSlot, OwnedWeapon } from '../src/ui/bridge/types.ts';
import { ForgeJob, jobProgress } from '../src/ui/screens/forgeJob.ts';

interface Pending {
  req: ForgeRequest;
  handlers: ForgeHandlers;
  signal: AbortSignal;
  resolve(r: GenerateResult): void;
  reject(e: Error): void;
}

function result(prompt: string): GenerateResult {
  return { id: 'abc', prompt, cached: false, ms: 1200, stats: { name: 'Bone Pistol' } } as unknown as GenerateResult;
}

class FakeBridge {
  pending: Pending[] = [];
  kept: GenerateResult[] = [];
  equipped: [LoadoutSlot, string][] = [];
  failEquip = false;

  forgeWeapon(req: ForgeRequest, handlers: ForgeHandlers, signal: AbortSignal): Promise<GenerateResult> {
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      this.pending.push({ req, handlers, signal, resolve, reject });
    });
  }

  async keepWeapon(r: GenerateResult): Promise<OwnedWeapon> {
    this.kept.push(r);
    return { id: `forged:${r.id}`, name: 'Bone Pistol', source: 'forged', prompt: r.prompt } as unknown as OwnedWeapon;
  }

  async equip(slot: LoadoutSlot, id: string): Promise<void> {
    if (this.failEquip) throw new Error('Server said no.');
    this.equipped.push([slot, id]);
  }
}

const tick = () => new Promise(r => setTimeout(r, 0));
const status = (message: string): ForgeEvent => ({ type: 'status', message }) as ForgeEvent;

describe('ForgeJob', () => {
  it('ignores prompts that are too short', async () => {
    const b = new FakeBridge();
    const job = new ForgeJob(b);
    await job.start('  a ');
    expect(job.get().phase).toBe('idle');
    expect(b.pending).toHaveLength(0);
  });

  it('moves through the stages, never backwards, and lands on ready', async () => {
    const b = new FakeBridge();
    const job = new ForgeJob(b);
    const run = job.start('bone pistol');
    expect(job.get().phase).toBe('forging');
    expect(job.busy()).toBe(true);
    const p = b.pending[0]!;
    p.handlers.onEvent(status('painting a concept image'));
    expect(job.get().step).toBe('concept');
    p.handlers.onEvent({ type: 'status', message: 'concept painted (mock)', stage: 'concept', image: 'data:image/svg+xml,x' });
    expect(job.get().concept).toBe('data:image/svg+xml,x');
    p.handlers.onEvent(status('fal queued (queue 2)'));
    p.handlers.onEvent(status('fal upload'));
    expect(job.get().step).toBe('queued');
    p.handlers.onEvent(status('fal in_progress'));
    expect(job.get().step).toBe('in_progress');
    expect(jobProgress(job.get())).toEqual({ done: 3, active: 3, total: 7 });
    p.resolve(result('bone pistol'));
    await run;
    expect(job.get().phase).toBe('ready');
    expect(jobProgress(job.get()).done).toBe(7);
  });

  it('keeps and equips the result as the primary weapon', async () => {
    const b = new FakeBridge();
    const job = new ForgeJob(b);
    const run = job.start('bone pistol');
    b.pending[0]!.resolve(result('bone pistol'));
    await run;
    const w = await job.equip();
    expect(w?.id).toBe('forged:abc');
    expect(b.kept).toHaveLength(1);
    expect(b.equipped).toEqual([['primary', 'forged:abc']]);
    expect(job.get().phase).toBe('equipped');
  });

  it('returns to ready with the kept weapon when equipping fails, and does not keep twice on retry', async () => {
    const b = new FakeBridge();
    const job = new ForgeJob(b);
    const run = job.start('bone pistol');
    b.pending[0]!.resolve(result('bone pistol'));
    await run;
    b.failEquip = true;
    await expect(job.equip()).rejects.toThrow('Server said no.');
    expect(job.get().phase).toBe('ready');
    expect(job.get().weapon?.id).toBe('forged:abc');
    b.failEquip = false;
    await job.equip();
    expect(b.kept).toHaveLength(1);
    expect(job.get().phase).toBe('equipped');
  });

  it('cancel goes back to idle and keeps the prompt', async () => {
    const b = new FakeBridge();
    const job = new ForgeJob(b);
    const run = job.start('slow cleaver rifle');
    job.cancel();
    await run;
    expect(job.get().phase).toBe('idle');
    expect(job.get().prompt).toBe('slow cleaver rifle');
  });

  it('a failed forge becomes an error state with the message', async () => {
    const b = new FakeBridge();
    const job = new ForgeJob(b);
    const run = job.start('fail');
    b.pending[0]!.reject(new Error('The forge could not build that.'));
    await run;
    expect(job.get().phase).toBe('error');
    expect(job.get().error).toBe('The forge could not build that.');
  });

  it('reset drops a run in flight and ignores its late result', async () => {
    const b = new FakeBridge();
    const job = new ForgeJob(b);
    const run = job.start('bone pistol');
    const p = b.pending[0]!;
    job.reset();
    expect(p.signal.aborted).toBe(true);
    p.resolve(result('bone pistol'));
    await run;
    await tick();
    expect(job.get().phase).toBe('idle');
    expect(job.get().prompt).toBe('');
  });
});
