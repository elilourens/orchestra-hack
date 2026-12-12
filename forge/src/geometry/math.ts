export type V3 = [number, number, number];
export type Mat4 = Float64Array;

export function identity(): Mat4 {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!;
      out[c * 4 + r] = s;
    }
  }
  return out;
}

export function translation(x: number, y: number, z: number): Mat4 {
  const m = identity();
  m[12] = x;
  m[13] = y;
  m[14] = z;
  return m;
}

export function scaling(x: number, y: number, z: number): Mat4 {
  const m = identity();
  m[0] = x;
  m[5] = y;
  m[10] = z;
  return m;
}

const DEG = Math.PI / 180;

export function rotationEulerDeg(rx: number, ry: number, rz: number): Mat4 {
  const a = Math.cos(rx * DEG);
  const b = Math.sin(rx * DEG);
  const c = Math.cos(ry * DEG);
  const d = Math.sin(ry * DEG);
  const e = Math.cos(rz * DEG);
  const f = Math.sin(rz * DEG);
  const m = identity();
  const ae = a * e;
  const af = a * f;
  const be = b * e;
  const bf = b * f;
  m[0] = c * e;
  m[4] = -c * f;
  m[8] = d;
  m[1] = af + be * d;
  m[5] = ae - bf * d;
  m[9] = -b * c;
  m[2] = bf - ae * d;
  m[6] = be + af * d;
  m[10] = a * c;
  return m;
}

export function compose(pos: V3, rotDeg: V3, scale: V3): Mat4 {
  return multiply(translation(pos[0], pos[1], pos[2]), multiply(rotationEulerDeg(rotDeg[0], rotDeg[1], rotDeg[2]), scaling(scale[0], scale[1], scale[2])));
}

export function transformPoint(m: Mat4, x: number, y: number, z: number): V3 {
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ];
}

export function determinant3(m: Mat4): number {
  return m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!) - m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!) + m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!);
}

export interface Box {
  min: V3;
  max: V3;
}

export function emptyBox(): Box {
  return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
}

export function isEmptyBox(b: Box): boolean {
  return !(b.min[0] <= b.max[0] && b.min[1] <= b.max[1] && b.min[2] <= b.max[2]);
}

export function expandBox(b: Box, p: readonly number[]): void {
  for (let i = 0; i < 3; i++) {
    const v = p[i]!;
    if (v < b.min[i]!) b.min[i] = v;
    if (v > b.max[i]!) b.max[i] = v;
  }
}

export function unionBox(a: Box, b: Box): Box {
  const out = emptyBox();
  if (!isEmptyBox(a)) {
    expandBox(out, a.min);
    expandBox(out, a.max);
  }
  if (!isEmptyBox(b)) {
    expandBox(out, b.min);
    expandBox(out, b.max);
  }
  return out;
}

export function boxSize(b: Box): V3 {
  if (isEmptyBox(b)) return [0, 0, 0];
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
}

export function boxCenter(b: Box): V3 {
  return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
}

export function boxVolume(b: Box): number {
  const s = boxSize(b);
  return Math.max(1e-12, s[0] * s[1] * s[2]);
}

export function separation(a: Box, b: Box): V3 {
  const out: V3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    if (a.max[i]! < b.min[i]!) out[i] = b.min[i]! - a.max[i]!;
    else if (a.min[i]! > b.max[i]!) out[i] = b.max[i]! - a.min[i]!;
  }
  return out;
}

export function boxGap(a: Box, b: Box): number {
  const s = separation(a, b);
  return Math.hypot(s[0], s[1], s[2]);
}

export function intersectionVolume(a: Box, b: Box): number {
  let v = 1;
  for (let i = 0; i < 3; i++) {
    const lo = Math.max(a.min[i]!, b.min[i]!);
    const hi = Math.min(a.max[i]!, b.max[i]!);
    if (hi <= lo) return 0;
    v *= hi - lo;
  }
  return v;
}

export function translateBox(b: Box, t: readonly number[]): Box {
  return { min: [b.min[0] + t[0]!, b.min[1] + t[1]!, b.min[2] + t[2]!], max: [b.max[0] + t[0]!, b.max[1] + t[1]!, b.max[2] + t[2]!] };
}

export function round(v: number, step = 0.001): number {
  return Math.round(v / step) * step;
}
