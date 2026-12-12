export const OCCLUDER_DEFAULTS = {
  voxel: 0.25,
  minHeight: 1.6,
  minExtent: 0.8,
  slabMinExtent: 1.5,
  slabMinArea: 4,
  slabMaxThickness: 0.6,
  slabHeadroom: 2.0,
  maxBoxes: 300,
};

function sepAxis(a, b, p0a, p0b, p1a, p1b, ha, hb) {
  const p0 = a * p0a - b * p0b;
  const p1 = a * p1a - b * p1b;
  const rad = Math.abs(a) * ha + Math.abs(b) * hb;
  return Math.min(p0, p1) > rad || Math.max(p0, p1) < -rad;
}

export function triBoxOverlap(c, h, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const v0x = ax - c[0], v0y = ay - c[1], v0z = az - c[2];
  const v1x = bx - c[0], v1y = by - c[1], v1z = bz - c[2];
  const v2x = cx - c[0], v2y = cy - c[1], v2z = cz - c[2];
  if (Math.min(v0x, v1x, v2x) > h[0] || Math.max(v0x, v1x, v2x) < -h[0]) return false;
  if (Math.min(v0y, v1y, v2y) > h[1] || Math.max(v0y, v1y, v2y) < -h[1]) return false;
  if (Math.min(v0z, v1z, v2z) > h[2] || Math.max(v0z, v1z, v2z) < -h[2]) return false;
  const e0x = v1x - v0x, e0y = v1y - v0y, e0z = v1z - v0z;
  const e1x = v2x - v1x, e1y = v2y - v1y, e1z = v2z - v1z;
  const e2x = v0x - v2x, e2y = v0y - v2y, e2z = v0z - v2z;
  if (sepAxis(e0z, e0y, v0y, v0z, v2y, v2z, h[1], h[2])) return false;
  if (sepAxis(e0x, e0z, v0z, v0x, v2z, v2x, h[2], h[0])) return false;
  if (sepAxis(e0y, e0x, v1x, v1y, v2x, v2y, h[0], h[1])) return false;
  if (sepAxis(e1z, e1y, v0y, v0z, v2y, v2z, h[1], h[2])) return false;
  if (sepAxis(e1x, e1z, v0z, v0x, v2z, v2x, h[2], h[0])) return false;
  if (sepAxis(e1y, e1x, v0x, v0y, v1x, v1y, h[0], h[1])) return false;
  if (sepAxis(e2z, e2y, v0y, v0z, v1y, v1z, h[1], h[2])) return false;
  if (sepAxis(e2x, e2z, v0z, v0x, v1z, v1x, h[2], h[0])) return false;
  if (sepAxis(e2y, e2x, v1x, v1y, v2x, v2y, h[0], h[1])) return false;
  const nx = e0y * e1z - e0z * e1y;
  const ny = e0z * e1x - e0x * e1z;
  const nz = e0x * e1y - e0y * e1x;
  const d = nx * v0x + ny * v0y + nz * v0z;
  const r = h[0] * Math.abs(nx) + h[1] * Math.abs(ny) + h[2] * Math.abs(nz);
  return Math.abs(d) <= r;
}

export function makeGrid(min, max, voxel) {
  const origin = [0, 0, 0];
  const dims = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    origin[i] = (Math.floor(min[i] / voxel - 0.5) + 0.5) * voxel;
    dims[i] = Math.max(1, Math.ceil((max[i] - origin[i]) / voxel));
  }
  return { origin, dims, voxel, data: new Uint8Array(dims[0] * dims[1] * dims[2]) };
}

export function voxelIndex(g, x, y, z) {
  return (y * g.dims[2] + z) * g.dims[0] + x;
}

export function voxelize(positions, { min, max, voxel }) {
  const g = makeGrid(min, max, voxel);
  const [nx, , nz] = g.dims;
  const h = [voxel * 0.5, voxel * 0.5, voxel * 0.5];
  const c = [0, 0, 0];
  for (let t = 0; t + 8 < positions.length; t += 9) {
    const ax = positions[t], ay = positions[t + 1], az = positions[t + 2];
    const bx = positions[t + 3], by = positions[t + 4], bz = positions[t + 5];
    const cx = positions[t + 6], cy = positions[t + 7], cz = positions[t + 8];
    const lo = [Math.min(ax, bx, cx), Math.min(ay, by, cy), Math.min(az, bz, cz)];
    const hi = [Math.max(ax, bx, cx), Math.max(ay, by, cy), Math.max(az, bz, cz)];
    const i0 = [0, 0, 0];
    const i1 = [0, 0, 0];
    let skip = false;
    for (let k = 0; k < 3; k++) {
      i0[k] = Math.max(0, Math.floor((lo[k] - g.origin[k]) / voxel));
      i1[k] = Math.min(g.dims[k] - 1, Math.floor((hi[k] - g.origin[k]) / voxel));
      if (i0[k] > i1[k]) skip = true;
    }
    if (skip) continue;
    const single = i0[0] === i1[0] && i0[1] === i1[1] && i0[2] === i1[2];
    for (let y = i0[1]; y <= i1[1]; y++) {
      c[1] = g.origin[1] + (y + 0.5) * voxel;
      for (let z = i0[2]; z <= i1[2]; z++) {
        c[2] = g.origin[2] + (z + 0.5) * voxel;
        for (let x = i0[0]; x <= i1[0]; x++) {
          const idx = (y * nz + z) * nx + x;
          if (g.data[idx]) continue;
          c[0] = g.origin[0] + (x + 0.5) * voxel;
          if (single || triBoxOverlap(c, h, ax, ay, az, bx, by, bz, cx, cy, cz)) g.data[idx] = 1;
        }
      }
    }
  }
  return g;
}

export function columnRunMask(g, minVoxels) {
  const [nx, ny, nz] = g.dims;
  const out = new Uint8Array(g.data.length);
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      let y = 0;
      while (y < ny) {
        if (!g.data[(y * nz + z) * nx + x]) {
          y++;
          continue;
        }
        let e = y;
        while (e < ny && g.data[(e * nz + z) * nx + x]) e++;
        if (e - y >= minVoxels) for (let k = y; k < e; k++) out[(k * nz + z) * nx + x] = 1;
        y = e;
      }
    }
  }
  return out;
}

export function greedyMerge(mask, dims, { vertical = true } = {}) {
  const [nx, ny, nz] = dims;
  const used = new Uint8Array(mask.length);
  const at = (x, y, z) => (y * nz + z) * nx + x;
  const free = (x, y, z) => mask[at(x, y, z)] && !used[at(x, y, z)];
  const boxes = [];
  for (let y = 0; y < ny; y++) {
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        if (!free(x, y, z)) continue;
        let x1 = x;
        while (x1 + 1 < nx && free(x1 + 1, y, z)) x1++;
        let z1 = z;
        for (;;) {
          if (z1 + 1 >= nz) break;
          let ok = true;
          for (let xx = x; xx <= x1 && ok; xx++) if (!free(xx, y, z1 + 1)) ok = false;
          if (!ok) break;
          z1++;
        }
        let y1 = y;
        if (vertical) {
          for (;;) {
            if (y1 + 1 >= ny) break;
            let ok = true;
            for (let zz = z; zz <= z1 && ok; zz++) for (let xx = x; xx <= x1 && ok; xx++) if (!free(xx, y1 + 1, zz)) ok = false;
            if (!ok) break;
            y1++;
          }
        }
        for (let yy = y; yy <= y1; yy++) for (let zz = z; zz <= z1; zz++) for (let xx = x; xx <= x1; xx++) used[at(xx, yy, zz)] = 1;
        boxes.push({ i0: [x, y, z], i1: [x1, y1, z1] });
      }
    }
  }
  return boxes;
}

export function floorLayerMask(g, exclude, maxThick) {
  const [nx, ny, nz] = g.dims;
  const out = new Uint8Array(g.data.length);
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      let y = 0;
      while (y < ny) {
        const i = (y * nz + z) * nx + x;
        if (!g.data[i] || exclude[i]) {
          y++;
          continue;
        }
        let e = y;
        while (e < ny && g.data[(e * nz + z) * nx + x] && !exclude[(e * nz + z) * nx + x]) e++;
        for (let k = y; k < Math.min(e, y + maxThick); k++) out[(k * nz + z) * nx + x] = 1;
        y = e;
      }
    }
  }
  return out;
}

function toWorld(g, b) {
  const v = g.voxel;
  const r = n => Math.round(n * 1000) / 1000;
  return {
    min: [r(g.origin[0] + b.i0[0] * v), r(g.origin[1] + b.i0[1] * v), r(g.origin[2] + b.i0[2] * v)],
    max: [r(g.origin[0] + (b.i1[0] + 1) * v), r(g.origin[1] + (b.i1[1] + 1) * v), r(g.origin[2] + (b.i1[2] + 1) * v)],
  };
}

function standingRoomBelow(g, x, y, z, need) {
  const [nx, , nz] = g.dims;
  let floor = -1;
  for (let k = 0; k < y; k++) {
    if (g.data[(k * nz + z) * nx + x]) {
      floor = k;
      break;
    }
  }
  return floor >= 0 && y - (floor + 1) >= need;
}

export function boxSize(b) {
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
}

export function isWallLike(b, opts = OCCLUDER_DEFAULTS) {
  const s = boxSize(b);
  return s[1] >= opts.minHeight - 1e-6 && Math.max(s[0], s[2]) >= opts.minExtent - 1e-6;
}

function wallScore(b) {
  const s = boxSize(b);
  return Math.max(s[0], s[2]) * s[1] + Math.min(s[0], s[2]) * 0.01;
}

function slabScore(b) {
  const s = boxSize(b);
  return s[0] * s[2];
}

export function generateOccluders(positions, options = {}) {
  const opts = { ...OCCLUDER_DEFAULTS, ...options };
  if (!opts.min || !opts.max) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (positions[i + k] < min[k]) min[k] = positions[i + k];
        if (positions[i + k] > max[k]) max[k] = positions[i + k];
      }
    }
    opts.min = opts.min ?? min;
    opts.max = opts.max ?? max;
  }
  const g = voxelize(positions, { min: opts.min, max: opts.max, voxel: opts.voxel });
  const minRun = Math.ceil(opts.minHeight / opts.voxel - 1e-6);
  const wallMask = columnRunMask(g, minRun);
  const walls = greedyMerge(wallMask, g.dims, { vertical: true })
    .map(b => toWorld(g, b))
    .filter(b => isWallLike(b, opts));

  const maxThick = Math.max(1, Math.round(opts.slabMaxThickness / opts.voxel));
  const slabMask = floorLayerMask(g, wallMask, maxThick);
  const slabsRaw = greedyMerge(slabMask, g.dims, { vertical: true });
  const headroom = Math.ceil(opts.slabHeadroom / opts.voxel - 1e-6);
  const slabs = [];
  for (const b of slabsRaw) {
    const w = toWorld(g, b);
    const s = boxSize(w);
    if (s[1] > opts.slabMaxThickness + 1e-6) continue;
    if (Math.min(s[0], s[2]) < opts.slabMinExtent - 1e-6 || s[0] * s[2] < opts.slabMinArea - 1e-6) continue;
    let pass = 0;
    let total = 0;
    for (const fx of [0.25, 0.5, 0.75]) {
      for (const fz of [0.25, 0.5, 0.75]) {
        const sx = Math.round(b.i0[0] + (b.i1[0] - b.i0[0]) * fx);
        const sz = Math.round(b.i0[2] + (b.i1[2] - b.i0[2]) * fz);
        total++;
        if (standingRoomBelow(g, sx, b.i0[1], sz, headroom)) pass++;
      }
    }
    if (pass / total >= 0.7) slabs.push(w);
  }
  walls.sort((a, b) => wallScore(b) - wallScore(a));
  slabs.sort((a, b) => slabScore(b) - slabScore(a));
  const slabCap = Math.min(slabs.length, Math.floor(opts.maxBoxes * 0.2));
  const wallCap = Math.min(walls.length, opts.maxBoxes - slabCap);
  const keptSlabs = slabs.slice(0, Math.min(slabs.length, opts.maxBoxes - wallCap));
  const result = [...walls.slice(0, wallCap), ...keptSlabs];
  return {
    boxes: result,
    stats: {
      voxel: opts.voxel,
      dims: g.dims,
      solidVoxels: g.data.reduce((a, v) => a + v, 0),
      wallCandidates: walls.length,
      slabCandidates: slabs.length,
      walls: wallCap,
      slabs: keptSlabs.length,
      dropped: walls.length - wallCap + slabs.length - keptSlabs.length,
    },
  };
}
