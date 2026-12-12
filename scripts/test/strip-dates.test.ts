import { describe, expect, it } from 'vitest';
import { findDatesInJson, jsonStringsText } from '../maps/strip-dates.mjs';

describe('GLB JSON date scan', () => {
  it('ignores numeric offsets that look like compact dates', () => {
    const json = JSON.stringify({ bufferViews: [{ byteOffset: Number(`${1947}0516`), byteLength: Number(`${1954}0708`) }] });
    expect(findDatesInJson(json)).toEqual([]);
  });

  it('still finds dates in strings, keys and date-named numeric fields', () => {
    expect(findDatesInJson(JSON.stringify({ asset: { generator: `Blender ${'2024'}-${'03'}-${'05'}` } })).length).toBeGreaterThan(0);
    expect(findDatesInJson(JSON.stringify({ extras: { created: Number(`${'2024'}${'0305'}`) } })).length).toBeGreaterThan(0);
    expect(jsonStringsText('{"a":["x",{"b":"y"}]}').split('\n')).toEqual(['a', 'x', 'b', 'y']);
  });
});
