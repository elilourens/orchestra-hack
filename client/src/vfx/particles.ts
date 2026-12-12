import {
  AdditiveBlending,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  Vector4,
  type Fog,
  type FogExp2,
  type Object3D,
} from 'three';

export const SH_GLOW = 0;
export const SH_SPARK = 1;
export const SH_STAR = 2;
export const SH_RING = 3;
export const SH_SHARD = 4;
export const SH_SMOKE = 5;
export const SH_BONE = 6;
export const SH_PAW = 7;
export const SH_GOO = 8;
export const SH_CASING = 9;
export const SH_FLAME = 10;
export const SH_CHUNK = 11;
export const SH_FUR = 12;
export const SH_BISCUIT = 13;
export const SH_FLAKE = 14;
export const SH_BUBBLE = 15;
export const SH_BOLT = 16;

export const MODE_BILLBOARD = 0;
export const MODE_STREAK = 1;
export const MODE_BEAM = 2;
export const MODE_PLANE = 3;

const STRIDE = 32;

const VERT = `
uniform float uTime;
uniform float uFogDensity;
attribute vec3 aPos;
attribute vec3 aVel;
attribute vec3 aAxis;
attribute vec4 aTime;
attribute vec4 aSize;
attribute vec4 aColA;
attribute vec4 aColB;
attribute vec4 aShape;
attribute vec3 aExtra;
varying vec2 vUv;
varying vec4 vCol;
varying float vShape;
varying float vT;
varying float vSeed;
varying float vVis;
varying float vEmissive;
varying float vFlash;
uniform float uFlashCos;
uniform vec3 uNear;

vec3 motion(float age) {
  float k = aTime.w;
  float f = k > 0.001 ? (1.0 - exp(-k * age)) / k : age;
  vec3 p = aPos + aVel * f;
  p.y -= 0.5 * aTime.z * age * age;
  p.y = max(p.y, aExtra.x);
  return p;
}

void main() {
  float age = uTime - aTime.x;
  float life = aTime.y;
  if (age < 0.0 || age > life) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  float t = age / life;
  int mode = int(aShape.y + 0.5);
  float size = mix(aSize.x, aSize.y, t);
  vec2 c = position.xy;
  vUv = c * 2.0;
  vec4 mv;
  float nearZ = -1.0;
  if (mode == 2) {
    float len = max(length(aAxis), 0.001);
    float speed = aVel.x;
    float seg = aVel.y;
    float head = speed > 0.0 ? min(1.0, age * speed / len) : 1.0;
    float tail = speed > 0.0 ? max(0.0, head - seg / len) : 0.0;
    float along = mix(tail, head, c.y + 0.5);
    vec4 a = modelViewMatrix * vec4(aPos, 1.0);
    vec4 b = modelViewMatrix * vec4(aPos + aAxis, 1.0);
    vec3 d = b.xyz - a.xyz;
    vec3 pm = a.xyz + d * along;
    vec3 sd = cross(d, pm);
    float sl = length(sd);
    sd = sl > 1e-6 ? sd / sl : vec3(1.0, 0.0, 0.0);
    mv = vec4(pm + sd * c.x * size, 1.0);
  } else if (mode == 3) {
    vec3 n = normalize(aAxis);
    vec3 tg = normalize(abs(n.y) < 0.95 ? cross(n, vec3(0.0, 1.0, 0.0)) : cross(n, vec3(1.0, 0.0, 0.0)));
    vec3 bt = cross(n, tg);
    float ang = aShape.z * 6.2831 + aSize.w * age;
    float cs = cos(ang);
    float sn = sin(ang);
    vec2 r = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
    vec3 p = motion(age) + (tg * r.x + bt * r.y) * size;
    mv = modelViewMatrix * vec4(p, 1.0);
  } else if (mode == 1) {
    vec3 p = motion(age);
    vec3 vel = aVel * exp(-aTime.w * age);
    vel.y -= aTime.z * age;
    vec4 ctr = modelViewMatrix * vec4(p, 1.0);
    vec3 vv = (modelViewMatrix * vec4(vel, 0.0)).xyz;
    vec2 dir = vv.xy;
    float L = length(dir);
    dir = L > 1e-4 ? dir / L : vec2(0.0, 1.0);
    vec2 pp = vec2(-dir.y, dir.x);
    float len = size + L * aSize.z;
    mv = vec4(ctr.xyz + vec3(pp * c.x * size + dir * c.y * len, 0.0), 1.0);
  } else {
    vec3 p = motion(age);
    vec4 ctr = modelViewMatrix * vec4(p, 1.0);
    nearZ = -ctr.z;
    float ang = aShape.z * 6.2831 + aSize.w * age;
    float cs = cos(ang);
    float sn = sin(ang);
    vec2 r = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
    mv = vec4(ctr.xyz + vec3(r * size, 0.0), 1.0);
  }
  float dist = -mv.z;
  float fogF = uFogDensity * dist;
  float nearF = nearZ > 0.0 ? smoothstep(uNear.x, uNear.y + size * uNear.z, nearZ) : smoothstep(uNear.x, uNear.y, dist);
  if (nearZ > 0.0 && uNear.z > 0.0) nearF *= 1.0 - 0.9 * smoothstep(0.45, 1.5, size / max(nearZ, 0.05));
  vVis = exp(-fogF * fogF) * nearF;
  vec4 col = mix(aColA, aColB, t);
  float fin = aShape.w > 0.0 ? smoothstep(0.0, aShape.w, t) : 1.0;
  col.a *= fin;
  vCol = col;
  vShape = aShape.x;
  vT = t;
  vSeed = aShape.z;
  vEmissive = aExtra.y;
  float fd = length(mv.xyz);
  float ca = -mv.z / max(fd, 0.001);
  vFlash = smoothstep(uFlashCos, uFlashCos + (1.0 - uFlashCos) * 0.6, ca) / (1.0 + fd * fd * 0.03);
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = `
uniform float uLit;
uniform vec3 uFogColor;
uniform float uAdditive;
varying vec2 vUv;
varying vec4 vCol;
varying float vShape;
varying float vT;
varying float vSeed;
varying float vVis;
varying float vEmissive;
varying float vFlash;
uniform vec4 uFlash;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float sdCapsule(vec2 p, vec2 a, vec2 b, float r) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

float sdBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 uv = vUv;
  float r = length(uv);
  int s = int(vShape + 0.5);
  float a = 0.0;
  vec3 rgb = vCol.rgb;
  if (s == 0) {
    a = clamp(1.0 - r, 0.0, 1.0);
    a = a * a;
  } else if (s == 1) {
    float w = clamp(1.0 - abs(uv.x), 0.0, 1.0);
    float l = clamp(1.0 - abs(uv.y), 0.0, 1.0);
    a = w * w * w * sqrt(l) * smoothstep(-1.0, 0.4, uv.y);
    rgb *= 1.0 + w * w * 1.5;
  } else if (s == 2) {
    float g = clamp(1.0 - r, 0.0, 1.0);
    float rays = exp(-abs(uv.x) * 14.0) * clamp(1.0 - abs(uv.y), 0.0, 1.0) + exp(-abs(uv.y) * 14.0) * clamp(1.0 - abs(uv.x), 0.0, 1.0);
    vec2 d = vec2(uv.x + uv.y, uv.x - uv.y) * 0.7071;
    float diag = exp(-abs(d.x) * 22.0) * clamp(1.0 - abs(d.y) * 1.4, 0.0, 1.0) + exp(-abs(d.y) * 22.0) * clamp(1.0 - abs(d.x) * 1.4, 0.0, 1.0);
    a = g * g * 0.9 + rays + diag * 0.45;
    rgb *= 1.0 + g * g * g * 2.0;
  } else if (s == 3) {
    float band = (r - 0.78) * 9.0;
    a = exp(-band * band) * step(r, 1.0);
  } else if (s == 4) {
    float d = abs(uv.x) * 2.2 + abs(uv.y);
    a = smoothstep(1.0, 0.86, d);
    rgb *= 0.75 + 0.7 * smoothstep(0.5, 0.0, abs(uv.x * 2.2 - uv.y * 0.3));
  } else if (s == 5) {
    float n = vnoise(uv * 2.3 + vSeed * 17.0 + vec2(0.0, vT * 1.4)) + 0.5 * vnoise(uv * 5.0 - vSeed * 9.0);
    a = smoothstep(1.0, 0.15, r + (n - 0.75) * 0.55) * 0.85;
    rgb *= 0.82 + 0.3 * n;
  } else if (s == 6) {
    float d = sdCapsule(uv, vec2(-0.5, 0.0), vec2(0.5, 0.0), 0.14);
    d = min(d, length(uv - vec2(-0.6, 0.17)) - 0.17);
    d = min(d, length(uv - vec2(-0.6, -0.17)) - 0.17);
    d = min(d, length(uv - vec2(0.6, 0.17)) - 0.17);
    d = min(d, length(uv - vec2(0.6, -0.17)) - 0.17);
    a = smoothstep(0.03, -0.01, d);
    rgb *= 1.0 - 0.45 * smoothstep(-0.07, 0.0, d) + 0.25 * smoothstep(0.05, -0.1, uv.y);
  } else if (s == 7) {
    float d = length((uv - vec2(0.0, -0.28)) * vec2(1.0, 1.25)) - 0.36;
    d = min(d, length(uv - vec2(-0.45, 0.22)) - 0.15);
    d = min(d, length(uv - vec2(-0.16, 0.5)) - 0.16);
    d = min(d, length(uv - vec2(0.16, 0.5)) - 0.16);
    d = min(d, length(uv - vec2(0.45, 0.22)) - 0.15);
    a = smoothstep(0.03, -0.01, d);
  } else if (s == 8) {
    float wob = 0.08 * sin(atan(uv.y, uv.x) * 3.0 + vSeed * 20.0 + vT * 6.0);
    float d = r - 0.78 - wob;
    a = smoothstep(0.05, -0.04, d);
    float hl = smoothstep(0.32, 0.0, length(uv - vec2(-0.28, 0.32)));
    rgb = rgb * (0.65 + 0.45 * smoothstep(0.0, -0.5, d)) + hl * 0.9;
  } else if (s == 9) {
    float d = sdBox(uv, vec2(0.26, 0.82), 0.12);
    a = smoothstep(0.04, -0.02, d);
    float band = smoothstep(0.12, 0.0, abs(uv.x + 0.08));
    rgb *= 0.6 + band * 1.2 + 0.25 * step(0.55, uv.y);
  } else if (s == 10) {
    vec2 q = vec2(uv.x * (1.25 + uv.y * 0.35), uv.y * 0.85 + 0.15);
    float n = vnoise(vec2(uv.x * 3.0 + vSeed * 13.0, uv.y * 2.5 - vT * 5.0 - vSeed * 4.0));
    float d = length(q) + (n - 0.5) * 0.55;
    a = smoothstep(1.0, 0.25, d);
    rgb *= 1.0 + 1.6 * smoothstep(0.6, 0.0, d);
  } else if (s == 11) {
    float ang = atan(uv.y, uv.x);
    float sector = floor((ang + 3.1416) / 6.2832 * 6.0);
    float rr = 0.55 + 0.4 * hash(vec2(sector, vSeed * 31.0));
    a = smoothstep(rr + 0.03, rr - 0.03, r);
    rgb *= 0.7 + 0.5 * smoothstep(-0.8, 0.8, uv.y - uv.x * 0.3);
  } else if (s == 12) {
    float best = 0.0;
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      float cx = (fi - 2.0) * 0.16 + sin(uv.y * 2.4 + fi * 1.7 + vSeed * 9.0) * 0.18 * (uv.y + 1.0) * 0.5;
      float strand = exp(-abs(uv.x - cx) * 26.0) * smoothstep(1.0, 0.2, abs(uv.y));
      best = max(best, strand);
    }
    a = best;
    rgb *= 0.8 + 0.4 * smoothstep(-1.0, 1.0, uv.y);
  } else if (s == 13) {
    float d = sdBox(uv, vec2(0.78, 0.42), 0.3);
    a = smoothstep(0.04, -0.02, d);
    float dots = 0.0;
    dots += smoothstep(0.09, 0.05, length(uv - vec2(-0.36, 0.0)));
    dots += smoothstep(0.09, 0.05, length(uv - vec2(0.0, 0.0)));
    dots += smoothstep(0.09, 0.05, length(uv - vec2(0.36, 0.0)));
    rgb *= (1.0 - 0.45 * dots) * (0.75 + 0.35 * smoothstep(-0.4, 0.4, uv.y));
  } else if (s == 14) {
    float best = 0.0;
    for (int i = 0; i < 3; i++) {
      float ang = float(i) * 1.0472;
      vec2 dir = vec2(cos(ang), sin(ang));
      float dl = abs(dot(uv, vec2(-dir.y, dir.x)));
      best = max(best, exp(-dl * 24.0));
    }
    a = best * clamp(1.0 - r, 0.0, 1.0) + 0.6 * exp(-r * 6.0);
  } else if (s == 15) {
    float band = (r - 0.8) * 7.0;
    a = exp(-band * band) * 0.9 + 0.12 * step(r, 0.8);
    a += smoothstep(0.25, 0.0, length(uv - vec2(-0.3, 0.32))) * 0.9;
    a *= step(r, 1.0);
  } else {
    float w = clamp(1.0 - abs(uv.x), 0.0, 1.0);
    float jag = abs(uv.x - (vnoise(vec2(uv.y * 6.0, vSeed * 40.0 + vT * 20.0)) - 0.5) * 0.9);
    a = exp(-jag * 9.0) * smoothstep(1.0, 0.7, abs(uv.y)) + w * w * 0.15;
    rgb *= 1.0 + exp(-jag * 18.0) * 1.5;
  }
  a *= vCol.a;
  if (a < 0.004) discard;
  if (uAdditive > 0.5) {
    gl_FragColor = vec4(rgb * a * vVis, 1.0);
  } else {
    vec3 lit = rgb * (mix(uLit, 1.0, vEmissive) + uFlash.rgb * uFlash.a * vFlash * (1.0 - vEmissive));
    lit = mix(uFogColor, lit, vVis);
    gl_FragColor = vec4(lit, a * smoothstep(0.0, 0.2, vVis + 0.1));
  }
}
`;

export class ParticleState {
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  ax = 0;
  ay = 1;
  az = 0;
  delay = 0;
  life = 0.5;
  gravity = 0;
  drag = 0;
  size0 = 0.1;
  size1 = 0.1;
  stretch = 0;
  spin = 0;
  r0 = 1;
  g0 = 1;
  b0 = 1;
  a0 = 1;
  r1 = 1;
  g1 = 1;
  b1 = 1;
  a1 = 0;
  shape = SH_GLOW;
  mode = MODE_BILLBOARD;
  seed = 0;
  fadeIn = 0;
  floor = -1e5;
  emissive = 0;

  reset(): this {
    this.vx = this.vy = this.vz = 0;
    this.ax = 0;
    this.ay = 1;
    this.az = 0;
    this.delay = 0;
    this.life = 0.5;
    this.gravity = 0;
    this.drag = 0;
    this.size0 = this.size1 = 0.1;
    this.stretch = 0;
    this.spin = 0;
    this.r0 = this.g0 = this.b0 = this.a0 = 1;
    this.r1 = this.g1 = this.b1 = 1;
    this.a1 = 0;
    this.shape = SH_GLOW;
    this.mode = MODE_BILLBOARD;
    this.seed = Math.random();
    this.fadeIn = 0;
    this.floor = -1e5;
    this.emissive = 0;
    return this;
  }

  pos(x: number, y: number, z: number): this {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }

  vel(x: number, y: number, z: number): this {
    this.vx = x;
    this.vy = y;
    this.vz = z;
    return this;
  }

  axis(x: number, y: number, z: number): this {
    this.ax = x;
    this.ay = y;
    this.az = z;
    return this;
  }

  col(r: number, g: number, b: number, a: number): this {
    this.r0 = this.r1 = r;
    this.g0 = this.g1 = g;
    this.b0 = this.b1 = b;
    this.a0 = a;
    this.a1 = 0;
    return this;
  }

  colEnd(r: number, g: number, b: number, a: number): this {
    this.r1 = r;
    this.g1 = g;
    this.b1 = b;
    this.a1 = a;
    return this;
  }

  sz(s0: number, s1: number): this {
    this.size0 = s0;
    this.size1 = s1;
    return this;
  }
}

export class ParticlePool {
  readonly mesh: Mesh;
  readonly capacity: number;
  readonly s = new ParticleState();
  private readonly data: Float32Array;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly geo: InstancedBufferGeometry;
  private readonly mat: ShaderMaterial;
  private next = 0;
  private dirtyLo = Infinity;
  private dirtyHi = -1;
  private high = 0;
  private wrapped = false;
  time = 0;
  spawned = 0;

  constructor(capacity: number, additive: boolean, renderOrder: number) {
    this.capacity = capacity;
    this.data = new Float32Array(capacity * STRIDE);
    for (let i = 0; i < capacity; i++) this.data[i * STRIDE + 10] = -1;
    this.buffer = new InstancedInterleavedBuffer(this.data, STRIDE, 1).setUsage(DynamicDrawUsage);
    const quad = new PlaneGeometry(1, 1);
    this.geo = new InstancedBufferGeometry();
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    const at = (name: string, size: number, off: number) => this.geo.setAttribute(name, new InterleavedBufferAttribute(this.buffer, size, off));
    at('aPos', 3, 0);
    at('aVel', 3, 3);
    at('aAxis', 3, 6);
    at('aTime', 4, 9);
    at('aSize', 4, 13);
    at('aColA', 4, 17);
    at('aColB', 4, 21);
    at('aShape', 4, 25);
    at('aExtra', 3, 29);
    this.geo.instanceCount = 0;
    this.mat = new ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFogDensity: { value: 0 },
        uFogColor: { value: new Color(0, 0, 0) },
        uLit: { value: 1 },
        uFlash: { value: new Vector4(0, 0, 0, 0) },
        uFlashCos: { value: 0.9 },
        uNear: { value: new Vector3(0.06, 0.4, 0) },
        uAdditive: { value: additive ? 1 : 0 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: DoubleSide,
      blending: additive ? AdditiveBlending : NormalBlending,
      fog: false,
    });
    this.mesh = new Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.mesh.matrixAutoUpdate = false;
  }

  attach(parent: Object3D): void {
    parent.add(this.mesh);
  }

  setLit(v: number): void {
    this.mat.uniforms.uLit!.value = v;
  }

  setNear(a: number, b: number, sizeK = 0): void {
    (this.mat.uniforms.uNear!.value as Vector3).set(a, b, sizeK);
  }

  setFlash(color: Color | null, angle: number, strength: number): void {
    const u = this.mat.uniforms;
    const f = u.uFlash!.value as Vector4;
    if (color) f.set(color.r, color.g, color.b, strength);
    else f.set(0, 0, 0, 0);
    u.uFlashCos!.value = Math.cos(angle);
  }

  setFog(fog: Fog | FogExp2 | null): void {
    const u = this.mat.uniforms;
    if (fog && (fog as FogExp2).isFogExp2) {
      u.uFogDensity!.value = (fog as FogExp2).density;
      (u.uFogColor!.value as Color).copy(fog.color);
    } else if (fog && (fog as Fog).isFog) {
      const f = fog as Fog;
      u.uFogDensity!.value = 1.2 / Math.max(1, f.far);
      (u.uFogColor!.value as Color).copy(f.color);
    } else {
      u.uFogDensity!.value = 0;
    }
  }

  commit(): void {
    const s = this.s;
    const i = this.next;
    this.next = i + 1 >= this.capacity ? 0 : i + 1;
    if (this.next === 0) this.wrapped = true;
    const d = this.data;
    const o = i * STRIDE;
    d[o] = s.x;
    d[o + 1] = s.y;
    d[o + 2] = s.z;
    d[o + 3] = s.vx;
    d[o + 4] = s.vy;
    d[o + 5] = s.vz;
    d[o + 6] = s.ax;
    d[o + 7] = s.ay;
    d[o + 8] = s.az;
    d[o + 9] = this.time + s.delay;
    d[o + 10] = s.life;
    d[o + 11] = s.gravity;
    d[o + 12] = s.drag;
    d[o + 13] = s.size0;
    d[o + 14] = s.size1;
    d[o + 15] = s.stretch;
    d[o + 16] = s.spin;
    d[o + 17] = s.r0;
    d[o + 18] = s.g0;
    d[o + 19] = s.b0;
    d[o + 20] = s.a0;
    d[o + 21] = s.r1;
    d[o + 22] = s.g1;
    d[o + 23] = s.b1;
    d[o + 24] = s.a1;
    d[o + 25] = s.shape;
    d[o + 26] = s.mode;
    d[o + 27] = s.seed;
    d[o + 28] = s.fadeIn;
    d[o + 29] = s.floor;
    d[o + 30] = s.emissive;
    if (i < this.dirtyLo) this.dirtyLo = i;
    if (i > this.dirtyHi) this.dirtyHi = i;
    if (i + 1 > this.high) this.high = i + 1;
    this.spawned++;
  }

  update(dt: number): void {
    this.time += dt;
    this.mat.uniforms.uTime!.value = this.time;
    if (this.dirtyHi >= 0) {
      this.buffer.clearUpdateRanges();
      this.buffer.addUpdateRange(this.dirtyLo * STRIDE, (this.dirtyHi - this.dirtyLo + 1) * STRIDE);
      this.buffer.needsUpdate = true;
      this.dirtyLo = Infinity;
      this.dirtyHi = -1;
    }
    this.geo.instanceCount = this.wrapped ? this.capacity : this.high;
  }

  live(): number {
    let n = 0;
    const d = this.data;
    const lim = this.wrapped ? this.capacity : this.high;
    for (let i = 0; i < lim; i++) {
      const o = i * STRIDE;
      const age = this.time - d[o + 9]!;
      if (age >= 0 && age <= d[o + 10]!) n++;
    }
    return n;
  }

  clear(): void {
    for (let i = 0; i < this.capacity; i++) this.data[i * STRIDE + 10] = -1;
    this.high = 0;
    this.wrapped = false;
    this.next = 0;
    this.buffer.clearUpdateRanges();
    this.buffer.needsUpdate = true;
    this.geo.instanceCount = 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}
