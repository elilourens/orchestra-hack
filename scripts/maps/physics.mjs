import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

export function buildBVH(positions, solids = []) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const bvh = new MeshBVH(g);
  bvh.solids = solids;
  return bvh;
}

const ray = new THREE.Ray();

export function groundAt(bvh, x, y, z, step = 0.42) {
  ray.origin.set(x, y + step + 0.05, z);
  ray.direction.set(0, -1, 0);
  const hit = bvh.raycastFirst(ray, THREE.DoubleSide);
  return hit ? hit.point.y : null;
}

export function rayBlocked(bvh, a, b) {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = d.length();
  if (len < 1e-6) return null;
  ray.origin.set(a[0], a[1], a[2]);
  ray.direction.copy(d.divideScalar(len));
  const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, len);
  return hit && hit.distance < len ? hit : null;
}

export function capsuleHits(bvh, x, y, z, radius = 0.3, height = 1.8, step = 0.42) {
  const seg = new THREE.Line3(new THREE.Vector3(x, y + step + radius, z), new THREE.Vector3(x, y + height - radius, z));
  const box = new THREE.Box3();
  box.expandByPoint(seg.start);
  box.expandByPoint(seg.end);
  box.min.addScalar(-radius);
  box.max.addScalar(radius);
  const tp = new THREE.Vector3();
  const cp = new THREE.Vector3();
  let hits = 0;
  let minD = Infinity;
  bvh.shapecast({
    intersectsBounds: b => b.intersectsBox(box),
    intersectsTriangle: tri => {
      const d = tri.closestPointToSegment(seg, tp, cp);
      if (d < minD) minD = d;
      if (d < radius) hits++;
      return false;
    },
  });
  return { hits, minD };
}

export function rayBoxHit(a, b, box) {
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 3; i++) {
    const d = b[i] - a[i];
    if (Math.abs(d) < 1e-12) {
      if (a[i] < box.min[i] || a[i] > box.max[i]) return false;
      continue;
    }
    let ta = (box.min[i] - a[i]) / d;
    let tb = (box.max[i] - a[i]) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}

export function shrinkBox(box, s) {
  const min = box.min.map((v, i) => Math.min(v + s, (box.min[i] + box.max[i]) / 2));
  const max = box.max.map((v, i) => Math.max(v - s, (box.min[i] + box.max[i]) / 2));
  return { min, max };
}

export function occludersBlock(boxes, a, b, shrink = 0.12) {
  for (const bx of boxes) if (rayBoxHit(a, b, shrink ? shrinkBox(bx, shrink) : bx)) return bx;
  return null;
}

export function clearance(bvh, x, y, z, maxR = 2, lo = 0.45, hi = 1.8) {
  const seg = new THREE.Line3(new THREE.Vector3(x, y + lo, z), new THREE.Vector3(x, y + hi, z));
  const box = new THREE.Box3(new THREE.Vector3(x - maxR, y + lo, z - maxR), new THREE.Vector3(x + maxR, y + hi, z + maxR));
  const tp = new THREE.Vector3();
  const cp = new THREE.Vector3();
  let minD = maxR;
  bvh.shapecast({
    intersectsBounds: b => b.intersectsBox(box),
    intersectsTriangle: tri => {
      const d = tri.closestPointToSegment(seg, tp, cp);
      if (tp.y < y + lo - 1e-3 || tp.y > y + hi + 1e-3) return false;
      if (d < minD) minD = d;
      return false;
    },
  });
  return minD;
}

const PARITY_DIRS = [
  [0.8164, 0.0137, 0.5773],
  [-0.6, 0.0219, 0.7997],
  [0.0531, 0.0071, -0.9986],
];

function rayTriParity(tris, start, count, o, d) {
  let n = 0;
  for (let t = start; t < start + count; t += 9) {
    const ax = tris[t], ay = tris[t + 1], az = tris[t + 2];
    const e1x = tris[t + 3] - ax, e1y = tris[t + 4] - ay, e1z = tris[t + 5] - az;
    const e2x = tris[t + 6] - ax, e2y = tris[t + 7] - ay, e2z = tris[t + 8] - az;
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) continue;
    const inv = 1 / det;
    const sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az;
    const u = (sx * px + sy * py + sz * pz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    if ((e2x * qx + e2y * qy + e2z * qz) * inv > 1e-6) n++;
  }
  return n & 1;
}

export function insideSolid(bvh, x, y, z) {
  const solids = bvh.solids ?? [];
  const o = [x, y, z];
  for (const s of solids) {
    if (x < s.min[0] || x > s.max[0] || y < s.min[1] || y > s.max[1] || z < s.min[2] || z > s.max[2]) continue;
    let odd = 0;
    for (const d of PARITY_DIRS) odd += rayTriParity(s.positions, s.start, s.count, o, d);
    if (odd >= 2) return s.name;
  }
  return null;
}
