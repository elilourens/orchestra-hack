import { AdditiveBlending, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, type Object3D } from 'three';

export const SP_ORB = 0;
export const SP_SHARD = 1;
export const SP_BOLT = 2;
export const SP_FLARE = 3;
export const SP_SKULL = 4;

const VERT = `
uniform float uTime;
attribute vec3 aPos;
attribute vec3 aDir;
attribute vec4 aCol;
attribute vec4 aShape;
varying vec2 vUv;
varying vec3 vCol;
varying float vShape;
varying float vSeed;
varying float vNear;
void main() {
  vec4 ctr = modelViewMatrix * vec4(aPos, 1.0);
  vec3 vd = (modelViewMatrix * vec4(aDir, 0.0)).xyz;
  vec2 dir = vd.xy;
  float L = length(dir);
  dir = L > 1e-4 ? dir / L : vec2(0.0, 1.0);
  vec2 pp = vec2(-dir.y, dir.x);
  vec2 c = position.xy;
  float size = aCol.w * (1.0 + 0.12 * sin(uTime * 30.0 + aShape.z * 40.0));
  float len = size * (1.0 + aShape.y * min(L, 1.0));
  vec2 off = pp * c.x * size + dir * c.y * len;
  gl_Position = projectionMatrix * vec4(ctr.xyz + vec3(off, 0.0), 1.0);
  vUv = c * 2.0;
  vCol = aCol.rgb;
  vShape = aShape.x;
  vSeed = aShape.z;
  vNear = smoothstep(0.45, 1.4, -ctr.z);
}
`;

const FRAG = `
uniform float uTime;
varying vec2 vUv;
varying vec3 vCol;
varying float vShape;
varying float vSeed;
varying float vNear;
void main() {
  vec2 uv = vUv;
  float r = length(uv);
  int s = int(vShape + 0.5);
  float a = 0.0;
  vec3 rgb = vCol;
  if (s == 1) {
    float d = abs(uv.x) * 2.4 + abs(uv.y);
    float core = smoothstep(1.0, 0.7, d);
    a = core + 0.5 * clamp(1.0 - r, 0.0, 1.0);
    rgb = mix(vCol, vec3(1.6, 1.9, 2.2), smoothstep(0.5, 0.0, d));
  } else if (s == 2) {
    float w = clamp(1.0 - abs(uv.x) * 1.6, 0.0, 1.0);
    a = w * w * smoothstep(1.0, 0.3, abs(uv.y)) * 1.4;
    rgb = mix(vCol, vec3(2.0), w * w * w);
  } else if (s == 3) {
    float g = clamp(1.0 - r, 0.0, 1.0);
    float flick = 0.8 + 0.2 * sin(uTime * 47.0 + vSeed * 30.0);
    a = (g * g + exp(-abs(uv.x) * 10.0) * (1.0 - abs(uv.y)) * 0.8) * flick;
    rgb = mix(vCol, vec3(2.2, 1.9, 1.5), g * g * g);
  } else if (s == 4) {
    float g = clamp(1.0 - r, 0.0, 1.0);
    float eyes = smoothstep(0.16, 0.1, length(uv - vec2(-0.22, 0.08))) + smoothstep(0.16, 0.1, length(uv - vec2(0.22, 0.08)));
    a = g * g * 1.2;
    rgb = mix(vCol * 1.4, vec3(0.0), eyes * 0.9);
  } else {
    float g = clamp(1.0 - r, 0.0, 1.0);
    a = g * g + smoothstep(0.35, 0.0, r);
    rgb = mix(vCol, vec3(2.2), smoothstep(0.4, 0.0, r));
  }
  a *= vNear;
  if (a < 0.01) discard;
  gl_FragColor = vec4(rgb * a, 1.0);
}
`;

export class LiveSprites {
  readonly mesh: Mesh;
  readonly capacity: number;
  private readonly pos: Float32Array;
  private readonly dir: Float32Array;
  private readonly col: Float32Array;
  private readonly shape: Float32Array;
  private readonly aPos: InstancedBufferAttribute;
  private readonly aDir: InstancedBufferAttribute;
  private readonly aCol: InstancedBufferAttribute;
  private readonly aShape: InstancedBufferAttribute;
  private readonly geo: InstancedBufferGeometry;
  private readonly mat: ShaderMaterial;
  private readonly attrs: InstancedBufferAttribute[];

  constructor(capacity: number) {
    this.capacity = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.dir = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 4);
    this.shape = new Float32Array(capacity * 4);
    const quad = new PlaneGeometry(1, 1);
    this.geo = new InstancedBufferGeometry();
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    this.aPos = new InstancedBufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage);
    this.aDir = new InstancedBufferAttribute(this.dir, 3).setUsage(DynamicDrawUsage);
    this.aCol = new InstancedBufferAttribute(this.col, 4).setUsage(DynamicDrawUsage);
    this.aShape = new InstancedBufferAttribute(this.shape, 4).setUsage(DynamicDrawUsage);
    this.geo.setAttribute('aPos', this.aPos);
    this.geo.setAttribute('aDir', this.aDir);
    this.geo.setAttribute('aCol', this.aCol);
    this.geo.setAttribute('aShape', this.aShape);
    this.attrs = [this.aPos, this.aDir, this.aCol, this.aShape];
    this.geo.instanceCount = 0;
    this.mat = new ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: false,
    });
    this.mesh = new Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.matrixAutoUpdate = false;
  }

  attach(parent: Object3D): void {
    parent.add(this.mesh);
  }

  set(i: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, r: number, g: number, b: number, size: number, shape: number, stretch: number, seed: number): void {
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.dir[i * 3] = dx;
    this.dir[i * 3 + 1] = dy;
    this.dir[i * 3 + 2] = dz;
    this.col[i * 4] = r;
    this.col[i * 4 + 1] = g;
    this.col[i * 4 + 2] = b;
    this.col[i * 4 + 3] = size;
    this.shape[i * 4] = shape;
    this.shape[i * 4 + 1] = stretch;
    this.shape[i * 4 + 2] = seed;
  }

  finish(n: number, time: number): void {
    const c = Math.min(n, this.capacity);
    this.geo.instanceCount = c;
    this.mat.uniforms.uTime!.value = time;
    if (c === 0) return;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, c * a.itemSize);
      a.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}
