import type { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { bucketTriangles, cellKeyOf } from '../src/map/chunk.ts';

describe('map chunking', () => {
  it('keys cells on the xz grid', () => {
    expect(cellKeyOf(1, 1, 8)).toBe('0,0');
    expect(cellKeyOf(-1, 17, 8)).toBe('-1,2');
  });

  it('buckets triangles by centroid and keeps every index', () => {
    const verts = [
      [0, 0, 0], [1, 0, 0], [0, 0, 1],
      [20, 0, 0], [21, 0, 0], [20, 0, 1],
      [2, 5, 2], [3, 5, 2], [2, 5, 3],
    ];
    const get = (i: number, out: Vector3) => out.set(verts[i]![0]!, verts[i]![1]!, verts[i]![2]!);
    const b = bucketTriangles(null, verts.length, get, 8);
    expect(b.size).toBe(2);
    expect(b.get('0,0')).toEqual([0, 1, 2, 6, 7, 8]);
    expect(b.get('2,0')).toEqual([3, 4, 5]);
  });
});
