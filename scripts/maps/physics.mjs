import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

export function buildBVH(positions) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return new MeshBVH(g);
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
