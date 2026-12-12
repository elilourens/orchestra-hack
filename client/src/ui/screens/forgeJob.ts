import type { ForgeEvent, GenerateResult } from '@oh/shared';
import { Signal } from '../core/signal.ts';
import type { OwnedWeapon, UiBridge } from '../bridge/types.ts';
import { FORGE_STEPS, type ForgeStepId, forgeStatusText, forgeStepIndex, forgeStepOf } from '../components/forge-progress.ts';
import { prettyStatus } from './forgeStages.ts';

export type JobPhase = 'idle' | 'forging' | 'ready' | 'equipping' | 'equipped' | 'error';

export interface JobState {
  phase: JobPhase;
  prompt: string;
  step: ForgeStepId | null;
  stepAt: number;
  concept: string | null;
  status: string;
  result: GenerateResult | null;
  weapon: OwnedWeapon | null;
  error: string;
}

export const IDLE_JOB: JobState = { phase: 'idle', prompt: '', step: null, stepAt: 0, concept: null, status: '', result: null, weapon: null, error: '' };

export function jobProgress(s: JobState): { done: number; active: number; total: number } {
  const total = FORGE_STEPS.length;
  if (s.phase === 'ready' || s.phase === 'equipping' || s.phase === 'equipped') return { done: total, active: -1, total };
  const i = s.step ? forgeStepIndex(s.step) : 0;
  if (s.phase === 'forging') return { done: i, active: i, total };
  if (s.phase === 'error') return { done: i, active: -1, total };
  return { done: 0, active: -1, total };
}

function isAbort(e: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (e instanceof Error && (e.name === 'AbortError' || /abort|cancel/i.test(e.message)));
}

type JobBridge = Pick<UiBridge, 'forgeWeapon' | 'keepWeapon' | 'equip'>;

export class ForgeJob {
  readonly state = new Signal<JobState>(IDLE_JOB);
  private controller: AbortController | null = null;
  private token = 0;
  private readonly bridge: JobBridge;

  constructor(bridge: JobBridge) {
    this.bridge = bridge;
  }

  get(): JobState {
    return this.state.get();
  }

  busy(): boolean {
    const p = this.get().phase;
    return p === 'forging' || p === 'equipping';
  }

  async start(text: string): Promise<void> {
    const prompt = text.trim();
    if (prompt.length < 3 || this.busy()) return;
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const my = ++this.token;
    this.state.set({ ...IDLE_JOB, phase: 'forging', prompt, step: 'concept', stepAt: Date.now(), status: 'Sending the prompt…' });
    const onEvent = (ev: ForgeEvent) => {
      if (my !== this.token) return;
      if (ev.type !== 'status' && ev.type !== 'error') return;
      const cur = this.get();
      const next = ev.type === 'status' ? forgeStepOf(ev) : null;
      const advance = next !== null && next !== 'done' && (cur.step === null || forgeStepIndex(next) > forgeStepIndex(cur.step));
      const concept = ev.type === 'status' && ev.image ? ev.image : cur.concept;
      this.state.set({ ...cur, step: advance ? next : cur.step, stepAt: advance ? Date.now() : cur.stepAt, concept, status: ev.type === 'status' ? forgeStatusText(ev) : prettyStatus(ev.message) });
    };
    try {
      const result = await this.bridge.forgeWeapon({ prompt }, { onEvent }, controller.signal);
      if (my !== this.token) return;
      this.state.set({ ...this.get(), phase: 'ready', step: 'done', result, status: result.cached ? 'Replayed from the cache.' : `Done in ${(result.ms / 1000).toFixed(1)} s.` });
    } catch (e) {
      if (my !== this.token) return;
      if (isAbort(e, controller.signal)) this.state.set({ ...IDLE_JOB, prompt });
      else this.state.set({ ...this.get(), phase: 'error', error: (e as Error).message || 'The forge failed.', status: 'Failed.' });
    } finally {
      if (my === this.token) this.controller = null;
    }
  }

  cancel(): void {
    if (this.get().phase !== 'forging') return;
    this.controller?.abort();
  }

  async equip(): Promise<OwnedWeapon | null> {
    const cur = this.get();
    if (cur.phase !== 'ready' || !cur.result) return null;
    const my = this.token;
    this.state.set({ ...cur, phase: 'equipping', status: 'Equipping…' });
    try {
      const weapon = cur.weapon ?? (await this.bridge.keepWeapon(cur.result));
      if (my !== this.token) return null;
      this.state.set({ ...this.get(), weapon });
      await this.bridge.equip('primary', weapon.id);
      if (my !== this.token) return null;
      this.state.set({ ...this.get(), phase: 'equipped', status: `${weapon.name} equipped.` });
      return weapon;
    } catch (e) {
      if (my !== this.token) return null;
      this.state.set({ ...this.get(), phase: 'ready', status: (e as Error).message || 'Could not equip that weapon.' });
      throw e;
    }
  }

  reset(): void {
    this.controller?.abort();
    this.controller = null;
    this.token += 1;
    this.state.set(IDLE_JOB);
  }
}
