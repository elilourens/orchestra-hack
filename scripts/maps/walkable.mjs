import { capsuleHits, groundAt, insideSolid } from './physics.mjs';
import { PLAYER } from './validate.mjs';

export function walkableRegion(bvh, seeds, limits, { cell = 0.5, radius = 0.25, maxCells = 250000 } = {}) {
  const visited = new Set();
  const queue = [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const key = (ix, iz, y) => `${ix},${iz},${Math.round(y * 2)}`;
  const inside = (x, z) => x >= limits.min[0] && x <= limits.max[0] && z >= limits.min[2] && z <= limits.max[2];
  for (const s of seeds) {
    const ix = Math.round(s[0] / cell);
    const iz = Math.round(s[2] / cell);
    const g = groundAt(bvh, ix * cell, s[1] + 0.3, iz * cell, 0.4);
    if (g === null || insideSolid(bvh, ix * cell, g + 1, iz * cell)) continue;
    const k = key(ix, iz, g);
    if (visited.has(k)) continue;
    visited.add(k);
    queue.push([ix, g, iz]);
  }
  let head = 0;
  const reached = new Set();
  while (head < queue.length && visited.size < maxCells) {
    const [ix, y, iz] = queue[head++];
    reached.add(`${ix},${iz}`);
    const x = ix * cell;
    const z = iz * cell;
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = ix + dx;
      const nz = iz + dz;
      if (!inside(nx * cell, nz * cell)) continue;
      const g = groundAt(bvh, nx * cell, y, nz * cell, PLAYER.step);
      if (g === null || g < y - 0.6) continue;
      const k = key(nx, nz, g);
      if (visited.has(k)) continue;
      visited.add(k);
      if (capsuleHits(bvh, nx * cell, g, nz * cell, radius, PLAYER.height, PLAYER.step).hits > 0) continue;
      queue.push([nx, g, nz]);
    }
  }
  return { cells: head, min, max, truncated: visited.size >= maxCells, reached, cell };
}

export function isReached(region, x, z) {
  return region.reached.has(`${Math.round(x / region.cell)},${Math.round(z / region.cell)}`);
}

export function boundsFromWalkable(region) {
  const lo = v => Math.floor(v * 2) / 2;
  const hi = v => Math.ceil(v * 2) / 2;
  return {
    min: [lo(region.min[0] - 1), Math.floor(region.min[1]) - 5, lo(region.min[2] - 1)],
    max: [hi(region.max[0] + 1), Math.ceil(region.max[1]) + 8, hi(region.max[2] + 1)],
  };
}
