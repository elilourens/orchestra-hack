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

export function buildCollisionSoup(root, spec) {
  const accept = compileCollisionFilter(spec);
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse(o => {
    if (o.isMesh) meshes.push(o);
  });
  const chunks = [];
  const used = [];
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
    for (const m of mats) {
      const out = new Float32Array(cnt * 3);
      for (let i = 0; i < cnt; i++) {
        v.fromBufferAttribute(P, I ? I.getX(i) : i).applyMatrix4(m);
        out[i * 3] = v.x;
        out[i * 3 + 1] = v.y;
        out[i * 3 + 2] = v.z;
      }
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
  return { positions, meshes: used };
}
