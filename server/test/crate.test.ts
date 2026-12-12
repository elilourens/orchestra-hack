import { describe, expect, it } from 'vitest';
import { CRATE_SPOTS, decodeNav, findPath, nearestNode, nodeX, nodeZ } from '@oh/shared';
import { MAPS } from '../src/maps.gen.ts';

describe('crate spots on the real maps', () => {
  for (const [id, spots] of Object.entries(CRATE_SPOTS)) {
    it(`${id}: every crate is on nav, reachable, clear of props and spawns`, () => {
      const m = MAPS[id];
      expect(m, `map ${id} exists`).toBeDefined();
      const g = decodeNav(m!.nav!);
      const s0 = m!.spawns[0]!.pos;
      const start = nearestNode(g, s0[0], s0[1], s0[2]);
      for (const c of spots) {
        const n = nearestNode(g, c.pos[0], c.pos[1], c.pos[2], 2);
        expect(n, `${c.label} on nav`).toBeGreaterThanOrEqual(0);
        expect(Math.hypot(nodeX(g, n) - c.pos[0], nodeZ(g, n) - c.pos[2])).toBeLessThan(0.75);
        expect(findPath(g, start, n, 40_000).complete, `${c.label} reachable`).toBe(true);
        const inProp = m!.occluders.some(b => c.pos[0] > b.min[0] && c.pos[0] < b.max[0] && c.pos[2] > b.min[2] && c.pos[2] < b.max[2] && b.min[1] < c.pos[1] + 1 && b.max[1] > c.pos[1] + 0.1);
        expect(inProp, `${c.label} inside a prop`).toBe(false);
        expect(Math.min(...m!.spawns.map(s => Math.hypot(s.pos[0] - c.pos[0], s.pos[2] - c.pos[2])))).toBeGreaterThan(3);
        for (const z of m!.zombieSpawns) expect(Math.hypot(z[0] - c.pos[0], z[2] - c.pos[2])).toBeGreaterThan(2.5);
      }
    });
  }
});
