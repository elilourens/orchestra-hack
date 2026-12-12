import { Box3, BufferGeometry, Mesh, Sphere, Uint32BufferAttribute, Uint16BufferAttribute, Vector3, type InstancedMesh, type SkinnedMesh } from 'three';

export function cellKeyOf(x: number, z: number, cell: number): string {
  return `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
}

export function bucketTriangles(index: ArrayLike<number> | null, vertexCount: number, getPos: (i: number, out: Vector3) => Vector3, cell: number): Map<string, number[]> {
  const buckets = new Map<string, number[]>();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const n = index ? index.length : vertexCount;
  for (let t = 0; t + 2 < n; t += 3) {
    const ia = index ? index[t]! : t;
    const ib = index ? index[t + 1]! : t + 1;
    const ic = index ? index[t + 2]! : t + 2;
    getPos(ia, a);
    getPos(ib, b);
    getPos(ic, c);
    const key = cellKeyOf((a.x + b.x + c.x) / 3, (a.z + b.z + c.z) / 3, cell);
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(ia, ib, ic);
  }
  return buckets;
}

export function chunkMesh(mesh: Mesh, cell: number, minTris: number): Mesh[] | null {
  if ((mesh as InstancedMesh).isInstancedMesh || (mesh as SkinnedMesh).isSkinnedMesh || Array.isArray(mesh.material)) return null;
  const g = mesh.geometry;
  if (g.groups.length > 1 || Object.keys(g.morphAttributes).length > 0) return null;
  const pos = g.getAttribute('position');
  if (!pos) return null;
  const idx = g.getIndex();
  const triCount = (idx ? idx.count : pos.count) / 3;
  if (triCount < minTris) return null;
  if (!g.boundingBox) g.computeBoundingBox();
  const box = g.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
  if (Math.max(box.max.x - box.min.x, box.max.z - box.min.z) < cell * 1.5) return null;
  const m = mesh.matrixWorld;
  const getPos = (i: number, out: Vector3) => out.fromBufferAttribute(pos, i).applyMatrix4(m);
  const buckets = bucketTriangles(idx ? (idx.array as ArrayLike<number>) : null, pos.count, getPos, cell);
  if (buckets.size < 2) return null;
  const out: Mesh[] = [];
  const v = new Vector3();
  for (const list of buckets.values()) {
    const geo = new BufferGeometry();
    for (const [name, attr] of Object.entries(g.attributes)) geo.setAttribute(name, attr);
    geo.setIndex(pos.count > 65535 ? new Uint32BufferAttribute(list, 1) : new Uint16BufferAttribute(list, 1));
    const bb = new Box3();
    for (const i of list) bb.expandByPoint(v.fromBufferAttribute(pos, i));
    geo.boundingBox = bb;
    const sphere = new Sphere();
    bb.getBoundingSphere(sphere);
    geo.boundingSphere = sphere;
    const chunk = new Mesh(geo, mesh.material);
    chunk.name = mesh.name;
    chunk.userData = mesh.userData;
    chunk.matrix.copy(mesh.matrix);
    chunk.matrixAutoUpdate = false;
    chunk.renderOrder = mesh.renderOrder;
    chunk.castShadow = mesh.castShadow;
    chunk.receiveShadow = mesh.receiveShadow;
    out.push(chunk);
  }
  return out;
}
