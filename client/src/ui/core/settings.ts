import { Signal } from './signal.ts';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type MotionPref = 'system' | 'reduce' | 'full';

export const ACTIONS = ['forward', 'back', 'left', 'right', 'jump', 'crouch', 'sprint', 'reload', 'interact', 'primary', 'secondary', 'scoreboard', 'forge'] as const;
export type Action = (typeof ACTIONS)[number];

export const ACTION_LABELS: Record<Action, string> = {
  forward: 'Move forward',
  back: 'Move back',
  left: 'Strafe left',
  right: 'Strafe right',
  jump: 'Jump',
  crouch: 'Crouch',
  sprint: 'Sprint',
  reload: 'Reload',
  interact: 'Interact',
  primary: 'Primary weapon',
  secondary: 'Secondary weapon',
  scoreboard: 'Scoreboard',
  forge: 'Forge in match',
};

export const DEFAULT_KEYS: Record<Action, string> = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  crouch: 'ControlLeft',
  sprint: 'ShiftLeft',
  reload: 'KeyR',
  interact: 'KeyE',
  primary: 'Digit1',
  secondary: 'Digit2',
  scoreboard: 'Tab',
  forge: 'KeyF',
};

export interface QualityProfile {
  postFx: boolean;
  shadows: 'off' | 'low' | 'high';
  renderScale: number;
}

export const QUALITY: Record<Quality, QualityProfile> = {
  low: { postFx: false, shadows: 'off', renderScale: 0.67 },
  medium: { postFx: false, shadows: 'low', renderScale: 0.85 },
  high: { postFx: true, shadows: 'low', renderScale: 1 },
  ultra: { postFx: true, shadows: 'high', renderScale: 1 },
};

export interface UiSettings {
  sensitivity: number;
  invertY: boolean;
  fov: number;
  quality: Quality;
  master: number;
  music: number;
  sfx: number;
  voice: number;
  motion: MotionPref;
  reduceEffects: boolean;
  showFps: boolean;
  keys: Record<Action, string>;
}

export const DEFAULT_SETTINGS: UiSettings = {
  sensitivity: 1,
  invertY: false,
  fov: 80,
  quality: 'high',
  master: 0.8,
  music: 0.5,
  sfx: 0.9,
  voice: 0.8,
  motion: 'system',
  reduceEffects: false,
  showFps: false,
  keys: { ...DEFAULT_KEYS },
};

export const RANGES = {
  sensitivity: [0.1, 5, 0.05],
  fov: [60, 110, 1],
  master: [0, 1, 0.05],
  music: [0, 1, 0.05],
  sfx: [0, 1, 0.05],
  voice: [0, 1, 0.05],
} as const satisfies Partial<Record<keyof UiSettings, readonly [number, number, number]>>;

export const SETTINGS_KEY = 'corgiwars.settings';
export const KEYS_KEY = 'corgiwars.keybinds';
export const VFX_KEY = 'corgiwars.vfx';

function num(v: unknown, lo: number, hi: number, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
}

function pick<T extends string>(v: unknown, allowed: readonly T[], d: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : d;
}

export function parseKeys(raw: unknown): Record<Action, string> {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_KEYS };
  for (const a of ACTIONS) {
    const v = src[a];
    if (typeof v === 'string' && /^[A-Za-z0-9]{1,24}$/.test(v)) out[a] = v;
  }
  return out;
}

export function parseSettings(raw: unknown, keysRaw: unknown): UiSettings {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_SETTINGS;
  return {
    sensitivity: num(s.sensitivity, RANGES.sensitivity[0], RANGES.sensitivity[1], d.sensitivity),
    invertY: typeof s.invertY === 'boolean' ? s.invertY : d.invertY,
    fov: Math.round(num(s.fov, RANGES.fov[0], RANGES.fov[1], d.fov)),
    quality: pick(s.quality, ['low', 'medium', 'high', 'ultra'], d.quality),
    master: num(s.master, 0, 1, d.master),
    music: num(s.music, 0, 1, d.music),
    sfx: num(s.sfx, 0, 1, d.sfx),
    voice: num(s.voice, 0, 1, d.voice),
    motion: pick(s.motion, ['system', 'reduce', 'full'], d.motion),
    reduceEffects: typeof s.reduceEffects === 'boolean' ? s.reduceEffects : d.reduceEffects,
    showFps: typeof s.showFps === 'boolean' ? s.showFps : d.showFps,
    keys: parseKeys(keysRaw),
  };
}

function readJson(storage: Storage | null, key: string): unknown {
  if (!storage) return null;
  try {
    const t = storage.getItem(key);
    return t ? (JSON.parse(t) as unknown) : null;
  } catch {
    return null;
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export class SettingsStore {
  readonly value: Signal<UiSettings>;
  private readonly storage: Storage | null;
  constructor(storage: Storage | null = safeStorage()) {
    this.storage = storage;
    const base = readJson(storage, SETTINGS_KEY);
    const vfx = readJson(storage, VFX_KEY);
    const reduceEffects = vfx && typeof vfx === 'object' ? (vfx as Record<string, unknown>).reduceEffects : undefined;
    const merged = typeof reduceEffects === 'boolean' ? { ...(base && typeof base === 'object' ? base : {}), reduceEffects } : base;
    this.value = new Signal(parseSettings(merged, readJson(storage, KEYS_KEY)));
  }
  get(): UiSettings {
    return this.value.get();
  }
  patch(p: Partial<UiSettings>): void {
    const next = parseSettings({ ...this.get(), ...p }, p.keys ?? this.get().keys);
    this.value.set(next);
    this.save(next);
  }
  bind(action: Action, code: string): Action | null {
    const keys = { ...this.get().keys };
    const clash = ACTIONS.find(a => a !== action && keys[a] === code) ?? null;
    if (clash) keys[clash] = keys[action];
    keys[action] = code;
    this.patch({ keys });
    return clash;
  }
  reset(section: 'all' | 'keys'): void {
    if (section === 'keys') this.patch({ keys: { ...DEFAULT_KEYS } });
    else this.patch({ ...DEFAULT_SETTINGS, keys: { ...DEFAULT_KEYS } });
  }
  private save(s: UiSettings): void {
    if (!this.storage) return;
    try {
      const { keys, ...rest } = s;
      this.storage.setItem(SETTINGS_KEY, JSON.stringify(rest));
      this.storage.setItem(KEYS_KEY, JSON.stringify(keys));
      const vfx = readJson(this.storage, VFX_KEY);
      const prev = vfx && typeof vfx === 'object' ? (vfx as Record<string, unknown>) : {};
      if (prev.reduceEffects !== s.reduceEffects) this.storage.setItem(VFX_KEY, JSON.stringify({ ...prev, reduceEffects: s.reduceEffects }));
    } catch {
      return;
    }
  }
}

export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  if (code.startsWith('Arrow')) return code.slice(5);
  const named: Record<string, string> = {
    Space: 'Space',
    ShiftLeft: 'L Shift',
    ShiftRight: 'R Shift',
    ControlLeft: 'L Ctrl',
    ControlRight: 'R Ctrl',
    AltLeft: 'L Alt',
    AltRight: 'R Alt',
    Tab: 'Tab',
    CapsLock: 'Caps',
    Backquote: '`',
    Enter: 'Enter',
    Backspace: 'Bksp',
    Mouse0: 'Mouse 1',
    Mouse1: 'Mouse 3',
    Mouse2: 'Mouse 2',
    Mouse3: 'Mouse 4',
    Mouse4: 'Mouse 5',
  };
  return named[code] ?? code;
}

export function prefersReducedMotion(s: UiSettings): boolean {
  if (s.motion === 'reduce') return true;
  if (s.motion === 'full') return false;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
