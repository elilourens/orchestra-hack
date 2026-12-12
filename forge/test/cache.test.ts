import { describe, expect, it } from 'vitest';
import { CACHE_VERSION, cacheKey } from '../src/cache.ts';

describe('cacheKey', () => {
  it('is stable for the same normalized prompt', () => {
    const a = cacheKey('Frost Wyvern Crossbow', 'kit', 'mock', false);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(cacheKey('  frost   wyvern\tcrossbow ', 'kit', 'mock', false)).toBe(a);
    expect(cacheKey('FROST WYVERN CROSSBOW', 'kit', 'mock', false)).toBe(a);
  });

  it('changes with generator, mode and concept flag', () => {
    const base = cacheKey('frost wyvern crossbow', 'kit', 'mock', false);
    const keys = [
      cacheKey('frost wyvern crossbow', 'primitives', 'mock', false),
      cacheKey('frost wyvern crossbow', 'img3d-fal', 'mock', false),
      cacheKey('frost wyvern crossbow', 'kit', 'live', false),
      cacheKey('frost wyvern crossbow', 'kit', 'mock', true),
      cacheKey('frost wyvern longbow', 'kit', 'mock', false),
    ];
    expect(new Set([base, ...keys]).size).toBe(keys.length + 1);
  });

  it('includes a version constant', () => {
    expect(CACHE_VERSION.length).toBeGreaterThan(0);
  });
});
