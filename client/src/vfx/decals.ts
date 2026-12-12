import { Color, DynamicDrawUsage, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, NormalBlending, PlaneGeometry, ShaderMaterial, type Fog, type FogExp2, type Object3D } from 'three';

export const DECAL_HOLE = 0;
export const DECAL_SCORCH = 1;
export const DECAL_GOO = 2;
export const DECAL_FROST = 3;
export const DECAL_CRACK = 4;
export const DECAL_SPLINTER = 5;
export const DECAL_DENT = 6;
export const DECAL_PAW = 7;

const STRIDE = 16;

const VERT = `
uniform float uTime;
uniform float uFogDensity;
attribute vec3 aPos;
attribute vec3 aNrm;
attribute vec4 aData;
attribute vec4 aCol;
attribute vec2 aLife;
varying vec2 vUv;
varying vec4 vCol;
varying float vShape;
varying float vSeed;
varying float vAge;
varying float vVis;
void main() {
  float age = uTime - aLife.x;
  if (aLife.y <= 0.0 || age < 0.0 || age > aLife.y) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  vec3 n = normalize(aNrm);
  vec3 tg = normalize(abs(n.y) < 0.95 ? cross(n, vec3(0.0, 1.0, 0.0)) : cross(n, vec3(1.0, 0.0, 0.0)));
  vec3 bt = cross(n, tg);
  float cs = cos(aData.y);
  float sn = sin(aData.y);
  vec2 c = position.xy;
  vec2 r = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs) * aData.x;
  vec3 p = aPos + n * 0.012 + tg * r.x + bt * r.y;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float d = -mv.z * uFogDensity;
  vVis = exp(-d * d);
  vUv = c * 2.0;
  vCol = aCol;
  vCol.a *= smoothstep(aLife.y, aLife.y - 3.0, age) * smoothstep(0.0, 0.05, age);
  vShape = aData.z;
  vSeed = aData.w;
  vAge = age;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = `
uniform float uLit;
uniform vec3 uFogColor;
varying vec2 vUv;
varying vec4 vCol;
varying float vShape;
varying float vSeed;
varying float vAge;
varying float vVis;
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec2 uv = vUv;
  float r = length(uv);
  int s = int(vShape + 0.5);
  vec3 rgb = vCol.rgb;
  float a = 0.0;
  float glow = 0.0;
  float ang = atan(uv.y, uv.x);
  if (s == 0) {
    float jag = 0.08 * vnoise(vec2(ang * 3.0 + vSeed * 50.0, vSeed));
    float core = smoothstep(0.28 + jag, 0.18, r);
    float rim = smoothstep(0.75, 0.3, r) * (0.35 + 0.4 * vnoise(uv * 6.0 + vSeed * 20.0));
    a = max(core, rim * 0.7);
    rgb = mix(rgb, vec3(0.02), core);
  } else if (s == 1) {
    float n = vnoise(uv * 3.0 + vSeed * 13.0);
    a = smoothstep(1.0, 0.2, r + (n - 0.5) * 0.6) * 0.85;
    float ember = smoothstep(0.25, 0.0, r) * smoothstep(4.0, 0.0, vAge);
    glow = ember;
    rgb = mix(rgb, vec3(0.01), smoothstep(0.7, 0.1, r));
  } else if (s == 2) {
    float blob = r - 0.55 - 0.25 * vnoise(vec2(ang * 2.5 + vSeed * 30.0, vSeed * 7.0));
    float dots = 1.0 - smoothstep(0.0, 0.12, length(fract(uv * 2.2 + vSeed) - 0.5) - 0.12 * hash(floor(uv * 2.2 + vSeed)));
    a = max(smoothstep(0.04, -0.04, blob), dots * step(r, 0.95) * 0.8);
    glow = 0.6 * smoothstep(0.3, -0.3, blob);
  } else if (s == 3) {
    float best = 0.0;
    for (int i = 0; i < 3; i++) {
      float aa = float(i) * 1.0472 + vSeed * 3.0;
      vec2 dir = vec2(cos(aa), sin(aa));
      best = max(best, exp(-abs(dot(uv, vec2(-dir.y, dir.x))) * 18.0));
    }
    float grain = 0.55 + 0.45 * hash(floor(uv * 11.0 + vSeed * 7.0));
    float frostPatch = smoothstep(0.95, 0.25, r + (grain - 0.75) * 0.3);
    a = (best * 0.35 * smoothstep(0.95, 0.4, r) + frostPatch * 0.5 * grain) * step(r, 1.0);
    rgb = mix(rgb, vec3(0.82, 0.9, 1.0), 0.55);
    glow = 0.12 * best;
  } else if (s == 4) {
    float cr = 0.0;
    for (int i = 0; i < 5; i++) {
      float aa = float(i) * 1.2566 + vSeed * 5.0 + hash(vec2(float(i), vSeed)) * 0.6;
      vec2 dir = vec2(cos(aa), sin(aa));
      float along = dot(uv, dir);
      cr = max(cr, exp(-abs(dot(uv, vec2(-dir.y, dir.x))) * 40.0) * step(0.0, along) * step(along, 0.55 + 0.4 * hash(vec2(vSeed, float(i)))));
    }
    a = max(cr * 0.9, smoothstep(0.14, 0.08, r));
    rgb = mix(vec3(0.85, 0.95, 1.0), vec3(0.05), smoothstep(0.14, 0.08, r));
  } else if (s == 5) {
    float core = smoothstep(0.24, 0.14, r);
    float sp = 0.0;
    for (int i = 0; i < 4; i++) {
      float aa = float(i) * 1.5708 + vSeed * 6.0;
      vec2 dir = vec2(cos(aa), sin(aa));
      float along = dot(uv, dir);
      sp = max(sp, smoothstep(0.08, 0.0, abs(dot(uv, vec2(-dir.y, dir.x)))) * step(0.0, along) * smoothstep(0.7, 0.2, along));
    }
    a = max(core, sp * 0.8);
    rgb = mix(rgb, vec3(0.03), core);
  } else if (s == 6) {
    float ring = exp(-pow((r - 0.32) * 12.0, 2.0));
    float core = smoothstep(0.26, 0.16, r);
    a = max(core * 0.9, ring * 0.8);
    rgb = mix(rgb * 1.3, vec3(0.04), core);
    glow = ring * smoothstep(1.5, 0.0, vAge) * 0.8;
  } else {
    float d = length((uv - vec2(0.0, -0.28)) * vec2(1.0, 1.25)) - 0.36;
    d = min(d, length(uv - vec2(-0.45, 0.22)) - 0.15);
    d = min(d, length(uv - vec2(-0.16, 0.5)) - 0.16);
    d = min(d, length(uv - vec2(0.16, 0.5)) - 0.16);
    d = min(d, length(uv - vec2(0.45, 0.22)) - 0.15);
    a = smoothstep(0.03, -0.01, d) * 0.85;
  }
  a *= vCol.a;
  if (a < 0.01) discard;
  vec3 lit = rgb * uLit + rgb * glow * 2.0;
  lit = mix(uFogColor, lit, vVis);
  gl_FragColor = vec4(lit, a);
}
`;

export class DecalPool {
  readonly mesh: Mesh;
  readonly capacity: number;
  private limit: number;
  private readonly data: Float32Array;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly geo: InstancedBufferGeometry;
  private readonly mat: ShaderMaterial;
  private next = 0;
  private high = 0;
  private dirty = false;
  time = 0;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.limit = capacity;
    this.data = new Float32Array(capacity * STRIDE);
    this.buffer = new InstancedInterleavedBuffer(this.data, STRIDE, 1).setUsage(DynamicDrawUsage);
    const quad = new PlaneGeometry(1, 1);
    this.geo = new InstancedBufferGeometry();
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    this.geo.setAttribute('aPos', new InterleavedBufferAttribute(this.buffer, 3, 0));
    this.geo.setAttribute('aNrm', new InterleavedBufferAttribute(this.buffer, 3, 3));
    this.geo.setAttribute('aData', new InterleavedBufferAttribute(this.buffer, 4, 6));
    this.geo.setAttribute('aCol', new InterleavedBufferAttribute(this.buffer, 4, 10));
    this.geo.setAttribute('aLife', new InterleavedBufferAttribute(this.buffer, 2, 14));
    this.geo.instanceCount = 0;
    this.mat = new ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uLit: { value: 1 }, uFogDensity: { value: 0 }, uFogColor: { value: new Color() } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: false,
    });
    this.mesh = new Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.matrixAutoUpdate = false;
  }

  attach(parent: Object3D): void {
    parent.add(this.mesh);
  }

  setLimit(n: number): void {
    this.limit = Math.max(1, Math.min(this.capacity, n));
  }

  setLit(v: number): void {
    this.mat.uniforms.uLit!.value = v;
  }

  setFog(fog: Fog | FogExp2 | null): void {
    const u = this.mat.uniforms;
    if (fog && (fog as FogExp2).isFogExp2) {
      u.uFogDensity!.value = (fog as FogExp2).density;
      (u.uFogColor!.value as Color).copy(fog.color);
    } else if (fog && (fog as Fog).isFog) {
      u.uFogDensity!.value = 1.2 / Math.max(1, (fog as Fog).far);
      (u.uFogColor!.value as Color).copy(fog.color);
    } else u.uFogDensity!.value = 0;
  }

  add(x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number, shape: number, r: number, g: number, b: number, a: number, life: number): void {
    const i = this.next;
    this.next = (i + 1) % this.limit;
    const d = this.data;
    const o = i * STRIDE;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = nx;
    d[o + 4] = ny;
    d[o + 5] = nz;
    d[o + 6] = size;
    d[o + 7] = Math.random() * Math.PI * 2;
    d[o + 8] = shape;
    d[o + 9] = Math.random();
    d[o + 10] = r;
    d[o + 11] = g;
    d[o + 12] = b;
    d[o + 13] = a;
    d[o + 14] = this.time;
    d[o + 15] = life;
    if (i + 1 > this.high) this.high = i + 1;
    this.dirty = true;
  }

  live(): number {
    let n = 0;
    for (let i = 0; i < this.high; i++) {
      const o = i * STRIDE;
      const age = this.time - this.data[o + 14]!;
      if (this.data[o + 15]! > 0 && age >= 0 && age <= this.data[o + 15]!) n++;
    }
    return n;
  }

  update(dt: number): void {
    this.time += dt;
    this.mat.uniforms.uTime!.value = this.time;
    if (this.dirty) {
      this.buffer.clearUpdateRanges();
      this.buffer.needsUpdate = true;
      this.dirty = false;
    }
    this.geo.instanceCount = Math.min(this.high, this.limit);
  }

  clear(): void {
    this.data.fill(0);
    this.high = 0;
    this.next = 0;
    this.dirty = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}
