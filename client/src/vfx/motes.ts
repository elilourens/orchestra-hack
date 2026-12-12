import { AdditiveBlending, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, Vector3, type Camera, type Color, type Object3D } from 'three';

const VERT = `
uniform float uTime;
uniform vec3 uCam;
uniform vec3 uFwd;
uniform float uCone;
uniform float uBox;
uniform float uAmbient;
attribute vec4 aSeed;
varying vec2 vUv;
varying float vBright;
void main() {
  vec3 drift = vec3(sin(uTime * 0.21 + aSeed.w * 17.0), -0.12 - 0.06 * aSeed.w, cos(uTime * 0.17 + aSeed.w * 11.0)) * 0.18;
  vec3 base = aSeed.xyz * uBox + drift * uTime;
  vec3 rel = mod(base - uCam + uBox * 0.5, uBox) - uBox * 0.5;
  vec3 p = uCam + rel;
  vec3 to = rel;
  float d = length(to);
  float cosA = d > 1e-3 ? dot(to / d, uFwd) : 0.0;
  float inCone = smoothstep(uCone - 0.04, uCone + 0.05, cosA);
  float twinkle = 0.6 + 0.4 * sin(uTime * (1.5 + aSeed.w * 2.0) + aSeed.w * 40.0);
  vBright = (inCone * 1.0 + uAmbient) * twinkle * smoothstep(0.25, 0.8, d) * smoothstep(uBox * 0.5, uBox * 0.3, d) / (1.0 + d * 0.35);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float size = 0.006 + 0.01 * aSeed.w;
  mv.xy += position.xy * size;
  vUv = position.xy * 2.0;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = `
uniform vec3 uColor;
varying vec2 vUv;
varying float vBright;
void main() {
  float r = length(vUv);
  float a = clamp(1.0 - r, 0.0, 1.0);
  a = a * a * vBright;
  if (a < 0.003) discard;
  gl_FragColor = vec4(uColor * a, 1.0);
}
`;

export class Motes {
  readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;
  private readonly geo: InstancedBufferGeometry;
  private readonly fwd = new Vector3();
  private time = 0;

  constructor(count: number, color: Color, coneAngle: number, ambient: number) {
    const quad = new PlaneGeometry(1, 1);
    this.geo = new InstancedBufferGeometry();
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    const seeds = new Float32Array(count * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    this.geo.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4));
    this.geo.instanceCount = count;
    this.mat = new ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCam: { value: new Vector3() },
        uFwd: { value: new Vector3(0, 0, -1) },
        uCone: { value: Math.cos(coneAngle) },
        uBox: { value: 9 },
        uAmbient: { value: ambient },
        uColor: { value: color.clone() },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: false,
    });
    this.mesh = new Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.matrixAutoUpdate = false;
  }

  attach(parent: Object3D): void {
    parent.add(this.mesh);
  }

  setCount(n: number): void {
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
  }

  update(dt: number, camera: Camera): void {
    this.time += dt;
    const u = this.mat.uniforms;
    u.uTime!.value = this.time;
    (u.uCam!.value as Vector3).setFromMatrixPosition(camera.matrixWorld);
    camera.getWorldDirection(this.fwd);
    (u.uFwd!.value as Vector3).copy(this.fwd);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}
