import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYS, DEFAULT_SETTINGS, KEYS_KEY, keyLabel, parseKeys, parseSettings, SETTINGS_KEY, SettingsStore, VFX_KEY } from '../src/ui/core/settings.ts';

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

describe('parseSettings', () => {
  it('falls back to defaults for missing or broken input', () => {
    expect(parseSettings(null, null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('nope', 42)).toEqual(DEFAULT_SETTINGS);
  });

  it('clamps numbers and rejects unknown enums', () => {
    const s = parseSettings({ sensitivity: 99, fov: 10.4, master: -1, music: 2, quality: 'insane', motion: 'reduce', invertY: 'yes', showFps: true }, null);
    expect(s.sensitivity).toBe(5);
    expect(s.fov).toBe(60);
    expect(s.master).toBe(0);
    expect(s.music).toBe(1);
    expect(s.quality).toBe(DEFAULT_SETTINGS.quality);
    expect(s.motion).toBe('reduce');
    expect(s.invertY).toBe(false);
    expect(s.showFps).toBe(true);
  });

  it('ignores non-finite numbers', () => {
    expect(parseSettings({ sensitivity: Number.NaN, fov: Infinity }, null)).toMatchObject({ sensitivity: DEFAULT_SETTINGS.sensitivity, fov: DEFAULT_SETTINGS.fov });
  });
});

describe('parseKeys', () => {
  it('keeps valid codes and drops junk', () => {
    const k = parseKeys({ jump: 'KeyF', reload: 'Key R!', crouch: 5, bogus: 'KeyZ' });
    expect(k.jump).toBe('KeyF');
    expect(k.reload).toBe(DEFAULT_KEYS.reload);
    expect(k.crouch).toBe(DEFAULT_KEYS.crouch);
    expect(Object.keys(k)).not.toContain('bogus');
  });
});

describe('SettingsStore', () => {
  it('persists patches and reloads them', () => {
    const storage = new MemoryStorage();
    const a = new SettingsStore(storage);
    a.patch({ sensitivity: 2.5, quality: 'low', invertY: true });
    expect(JSON.parse(storage.getItem(SETTINGS_KEY)!)).toMatchObject({ sensitivity: 2.5, quality: 'low', invertY: true });
    const b = new SettingsStore(storage);
    expect(b.get()).toMatchObject({ sensitivity: 2.5, quality: 'low', invertY: true });
  });

  it('keeps Reduce effects in the shared VFX key and reads it back', () => {
    const storage = new MemoryStorage();
    storage.setItem(VFX_KEY, JSON.stringify({ quality: 'medium' }));
    const a = new SettingsStore(storage);
    expect(a.get().reduceEffects).toBe(false);
    a.patch({ reduceEffects: true });
    expect(JSON.parse(storage.getItem(VFX_KEY)!)).toEqual({ quality: 'medium', reduceEffects: true });
    storage.setItem(VFX_KEY, JSON.stringify({ reduceEffects: false }));
    expect(new SettingsStore(storage).get().reduceEffects).toBe(false);
  });

  it('swaps the old key onto the action that clashed', () => {
    const storage = new MemoryStorage();
    const s = new SettingsStore(storage);
    const clash = s.bind('jump', DEFAULT_KEYS.reload);
    expect(clash).toBe('reload');
    expect(s.get().keys.jump).toBe(DEFAULT_KEYS.reload);
    expect(s.get().keys.reload).toBe(DEFAULT_KEYS.jump);
    expect(JSON.parse(storage.getItem(KEYS_KEY)!)).toMatchObject({ jump: DEFAULT_KEYS.reload, reload: DEFAULT_KEYS.jump });
  });

  it('binds without a clash and resets keys only', () => {
    const s = new SettingsStore(new MemoryStorage());
    s.patch({ fov: 100 });
    expect(s.bind('interact', 'KeyG')).toBeNull();
    expect(s.bind('interact', 'KeyF')).toBe('forge');
    expect(s.bind('sprint', 'Mouse3')).toBeNull();
    s.reset('keys');
    expect(s.get().keys).toEqual(DEFAULT_KEYS);
    expect(s.get().fov).toBe(100);
    s.reset('all');
    expect(s.get()).toEqual(DEFAULT_SETTINGS);
  });

  it('notifies subscribers on change', () => {
    const s = new SettingsStore(new MemoryStorage());
    const seen: number[] = [];
    s.value.subscribe(v => seen.push(v.fov), false);
    s.patch({ fov: 90 });
    expect(seen).toEqual([90]);
  });

  it('works without storage', () => {
    const s = new SettingsStore(null);
    s.patch({ master: 0.3 });
    expect(s.get().master).toBe(0.3);
  });
});

describe('keyLabel', () => {
  it('names keys and mouse buttons', () => {
    expect(keyLabel('KeyW')).toBe('W');
    expect(keyLabel('Digit1')).toBe('1');
    expect(keyLabel('ShiftLeft')).toBe('L Shift');
    expect(keyLabel('Mouse2')).toBe('Mouse 2');
  });
});
