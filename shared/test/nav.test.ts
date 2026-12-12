import { describe, expect, it } from 'vitest';
import { decodeBase64, decodeNav, encodeBase64, encodeNav, findPath, nearestNode, neighbors, nodeAtCell, smoothPath, walkableStraight, type NavGrid } from '../src/index.ts';

function grid(w: number, h: number, blocked: (x: number, z: number) => boolean, y = 0): NavGrid {
  const nodes: { ix: number; iz: number; y: number; mask: number }[] = [];
  const open = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < h && !blocked(x, z);
  for (let x = 0; x < w; x++) {
    for (let z = 0; z < h; z++) {
      if (!open(x, z)) continue;
      let mask = 0;
      if (open(x + 1, z)) mask |= 1;
      if (open(x - 1, z)) mask |= 2;
      if (open(x, z + 1)) mask |= 4;
      if (open(x, z - 1)) mask |= 8;
      nodes.push({ ix: x, iz: z, y, mask });
    }
  }
  return decodeNav(encodeNav(0.5, nodes));
}

describe('nav encoding', () => {
  it('round-trips base64 of every length', () => {
    for (let n = 0; n < 9; n++) {
      const b = new Uint8Array(n).map((_, i) => (i * 37 + 11) & 255);
      expect([...decodeBase64(encodeBase64(b))]).toEqual([...b]);
    }
  });

  it('round-trips nodes including negative cells and heights', () => {
    const g = decodeNav(encodeNav(0.5, [{ ix: -40, iz: 7, y: -1.25, mask: 5 }, { ix: 3, iz: -9, y: 3.5, mask: 10 }]));
    expect(g.count).toBe(2);
    expect([g.ix[0], g.iz[0], g.y[0], g.mask[0]]).toEqual([-40, 7, -1.25, 5]);
    expect([g.ix[1], g.iz[1], g.y[1], g.mask[1]]).toEqual([3, -9, 3.5, 10]);
    expect(nodeAtCell(g, 3, -9, 3.4)).toBe(1);
    expect(nodeAtCell(g, 3, -9, 0)).toBe(-1);
  });
});

describe('A* on the nav grid', () => {
  const wall = (x: number, z: number) => x === 5 && z < 9;
  const g = grid(10, 10, wall);
  const at = (x: number, z: number) => nodeAtCell(g, x, z, 0);

  it('routes around a wall', () => {
    const r = findPath(g, at(0, 0), at(9, 0));
    expect(r.complete).toBe(true);
    const cells = r.nodes.map(i => [g.ix[i], g.iz[i]]);
    expect(cells.some(([x, z]) => x === 5 && z === 9)).toBe(true);
    for (const [x, z] of cells) expect(wall(x!, z!)).toBe(false);
  });

  it('only steps diagonally when both sides are open', () => {
    const nb: number[] = [];
    const n = neighbors(g, at(4, 8), nb).map(i => `${g.ix[i]},${g.iz[i]}`);
    expect(n).toContain('4,9');
    expect(n).not.toContain('5,9');
  });

  it('returns a partial path toward an unreachable goal', () => {
    const island = grid(6, 6, x => x === 3);
    const r = findPath(island, nodeAtCell(island, 0, 0, 0), nodeAtCell(island, 5, 5, 0));
    expect(r.complete).toBe(false);
    const last = r.nodes[r.nodes.length - 1]!;
    expect(island.ix[last]).toBe(2);
  });

  it('smooths straight runs and keeps corners walkable', () => {
    const r = findPath(g, at(0, 0), at(9, 0));
    const s = smoothPath(g, r.nodes);
    expect(s.length).toBeLessThan(r.nodes.length);
    for (let i = 1; i < s.length; i++) expect(walkableStraight(g, s[i - 1]!, s[i]!)).toBe(true);
  });

  it('finds the nearest node from a world position', () => {
    expect(nearestNode(g, 2.6, 0, 1.1)).toBe(at(6, 2));
    expect(nearestNode(g, 1.1, 0, 1.4)).toBe(at(2, 3));
  });
});
