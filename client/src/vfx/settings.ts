export type VfxQuality = 'low' | 'medium' | 'high';

export interface VfxOptions {
  quality: VfxQuality;
  reduceEffects: boolean;
  reducedMotion: boolean;
}

export const VFX_SETTINGS_KEY = 'corgiwars.vfx';
const UI_SETTINGS_KEY = 'corgiwars.settings';

export interface VfxBudget {
  additive: number;
  alpha: number;
  decals: number;
  lights: number;
  motes: number;
  density: number;
  projectiles: number;
}

export const VFX_BUDGETS: Record<VfxQuality, VfxBudget> = {
  low: { additive: 768, alpha: 384, decals: 32, lights: 0, motes: 0, density: 0.45, projectiles: 48 },
  medium: { additive: 1536, alpha: 768, decals: 80, lights: 1, motes: 48, density: 0.75, projectiles: 64 },
  high: { additive: 3072, alpha: 1536, decals: 160, lights: 2, motes: 110, density: 1, projectiles: 64 },
};

function readJson(key: string): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function systemReducedMotion(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function asQuality(v: unknown): VfxQuality | null {
  if (v === 'low' || v === 'medium' || v === 'high') return v;
  if (v === 'ultra') return 'high';
  return null;
}

export function readVfxOptions(base: 'low' | 'high'): VfxOptions {
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const ui = readJson(UI_SETTINGS_KEY);
  const own = readJson(VFX_SETTINGS_KEY);
  let quality: VfxQuality = base === 'low' ? 'low' : (asQuality(ui?.quality) ?? 'high');
  const forced = asQuality(q.get('fx'));
  if (forced) quality = forced;
  const motion = ui?.motion;
  const reducedMotion = motion === 'reduce' ? true : motion === 'full' ? false : systemReducedMotion();
  const reduceEffects = q.get('reducefx') === '1' || own?.reduceEffects === true || ui?.reduceEffects === true;
  return { quality, reduceEffects, reducedMotion };
}

export function saveVfxOptions(o: Partial<VfxOptions>): void {
  try {
    const prev = readJson(VFX_SETTINGS_KEY) ?? {};
    localStorage.setItem(VFX_SETTINGS_KEY, JSON.stringify({ ...prev, ...o }));
  } catch {
    return;
  }
}
