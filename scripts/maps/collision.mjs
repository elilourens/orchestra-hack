import * as THREE from 'three';

export function splitMeshName(name) {
  const raw = name || '';
  const i = raw.indexOf('__');
  const room = i < 0 ? raw : raw.slice(0, i);
  const mk = i < 0 ? '' : raw.slice(i + 2).replace(/\.\d+$/, '');
  return { room, mk };
}

export function compileCollisionFilter(spec) {
  const prefixes = spec.excludePrefixes ?? [];
  const pattern = spec.excludePattern ? new RegExp(spec.excludePattern) : null;
  const nocolFlag = spec.nocolFlag === undefined ? 'nocol' : spec.nocolFlag;
  return (name, userData) => {
    const ud = userData ?? {};
    const { room, mk } = splitMeshName(name);
    for (const p of prefixes) if (name.startsWith(p) || room === p) return false;
    if (nocolFlag && ud[nocolFlag]) return false;
    if (pattern && pattern.test(mk)) return false;
    return true;
  };
}

export function isClosedGeometry(g) {
  const P = g.attributes.position;
  const I = g.index;
  const cnt = I ? I.count : P.count;
  if (cnt < 12) return false;
  const ids = new Map();
  const id = i => {
    const k = `${P.getX(i).toFixed(4)},${P.getY(i).toFixed(4)},${P.getZ(i).toFixed(4)}`;
    let v = ids.get(k);
    if (v === undefined) {
      v = ids.size;
      ids.set(k, v);
    }
    return v;
  };
  const edges = new Map();
  for (let i = 0; i + 2 < cnt; i += 3) {
    const a = id(I ? I.getX(i) : i);
    const b = id(I ? I.getX(i + 1) : i + 1);
    const c = id(I ? I.getX(i + 2) : i + 2);
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const k = u < v ? u * 4194304 + v : v * 4194304 + u;
      edges.set(k, (edges.get(k) ?? 0) + 1);
    }
  }
  for (const n of edges.values()) if (n !== 2) return false;
  return true;
}

export function buildCollisionSoup(root, spec) {
  const accept = compileCollisionFilter(spec);
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse(o => {
    if (o.isMesh) meshes.push(o);
  });
  const chunks = [];
  const used = [];
  const closed = [];
  let total = 0;
  const v = new THREE.Vector3();
  const im = new THREE.Matrix4();
  const mw = new THREE.Matrix4();
  for (const o of meshes) {
    if (!accept(o.name, o.userData)) continue;
    const g = o.geometry;
    const P = g.attributes.position;
    const I = g.index;
    const cnt = I ? I.count : P.count;
    const mats = [];
    if (o.isInstancedMesh) {
      for (let k = 0; k < o.count; k++) {
        o.getMatrixAt(k, im);
        mats.push(mw.multiplyMatrices(o.matrixWorld, im).clone());
      }
    } else mats.push(o.matrixWorld);
    const isClosed = isClosedGeometry(g);
    for (const m of mats) {
      const out = new Float32Array(cnt * 3);
      for (let i = 0; i < cnt; i++) {
        v.fromBufferAttribute(P, I ? I.getX(i) : i).applyMatrix4(m);
        out[i * 3] = v.x;
        out[i * 3 + 1] = v.y;
        out[i * 3 + 2] = v.z;
      }
      if (isClosed) closed.push({ name: o.name, start: total, count: out.length });
      chunks.push(out);
      total += out.length;
    }
    used.push({ name: o.name, tris: (cnt / 3) * mats.length });
  }
  const positions = new Float32Array(total);
  let off = 0;
  for (const c of chunks) {
    positions.set(c, off);
    off += c.length;
  }
  const solids = closed.map(c => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = c.start; i < c.start + c.count; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (positions[i + k] < min[k]) min[k] = positions[i + k];
        if (positions[i + k] > max[k]) max[k] = positions[i + k];
      }
    }
    return { ...c, positions, min, max };
  });
  return { positions, meshes: used, solids };
}
