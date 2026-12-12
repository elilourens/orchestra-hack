import { Vector2, type Camera, type Scene, type WebGLRenderer } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { LightingSpec, PostSpec } from '@oh/shared';

const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

const FS = `
#include <tonemapping_pars_fragment>
uniform sampler2D tDiffuse;
uniform float exposure, sat, con, vig, grain, time, mode, flash;
uniform vec3 flashColor;
uniform vec2 res;
varying vec2 vUv;
float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 oetf(vec3 c){ return mix(pow(c, vec3(0.41666)) * 1.055 - vec3(0.055), c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }
float sCurve(float x, float k){ x = clamp(x, 0.0, 1.0); return x < 0.5 ? 0.5 * pow(2.0 * x, k) : 1.0 - 0.5 * pow(2.0 * (1.0 - x), k); }
void main(){
  vec2 d = vUv - 0.5;
  float r2 = dot(d, d);
  vec2 o = d * 0.004 * (0.4 + r2 * 3.0);
  vec3 c = vec3(texture2D(tDiffuse, vUv + o).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - o).b);
  c *= exposure;
  if (mode > 0.5 && mode < 1.5) c = max(c * vec3(1.02, 1.0, 0.97), 0.0);
  c = AgXToneMapping(c);
  c = oetf(clamp(c, 0.0, 1.0));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  if (mode > 1.5) {
    vec3 tint = mix(vec3(0.80, 1.00, 0.82), vec3(1.06, 1.00, 0.80), smoothstep(0.08, 0.7, l));
    c = mix(vec3(l), c, sat) * tint;
    c = clamp(c, 0.0, 1.0);
    c = mix(c, c * c * (3.0 - 2.0 * c), con - 1.0);
    c = max(c, vec3(0.012, 0.016, 0.012));
  } else if (mode > 0.5) {
    c = mix(vec3(l), c, sat);
    c = vec3(sCurve(c.r, con), sCurve(c.g, con), sCurve(c.b, con));
  }
  float vr = length((vUv - 0.5) * vec2(res.x / max(res.y, 1.0), 1.0) * 1.15);
  c *= 1.0 - vig * smoothstep(0.35, 1.05, vr);
  float g = h12(vUv * res + floor(time * 24.0) * 17.13) - 0.5;
  c += g * grain;
  c = mix(c, flashColor, flash * (0.25 + 0.75 * smoothstep(0.2, 0.9, vr)));
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

export class PostChain {
  readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass | null;
  private readonly grade: ShaderPass;

  constructor(renderer: WebGLRenderer, scene: Scene, camera: Camera, post: PostSpec, lighting: LightingSpec, width: number, height: number) {
    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = post.bloom ? new UnrealBloomPass(new Vector2(Math.max(1, width >> 1), Math.max(1, height >> 1)), post.bloomStrength, post.bloomRadius, post.bloomThreshold) : null;
    if (this.bloom) this.composer.addPass(this.bloom);
    const mode = post.grade === 'horror' ? 2 : post.grade === 'warm' ? 1 : 0;
    this.grade = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        toneMappingExposure: { value: 1 },
        exposure: { value: lighting.exposure },
        sat: { value: post.saturation },
        con: { value: post.contrast },
        vig: { value: post.vignette },
        grain: { value: post.grain },
        time: { value: 0 },
        mode: { value: mode },
        res: { value: new Vector2(width, height) },
        flash: { value: 0 },
        flashColor: { value: [0.9, 0.05, 0.05] },
      },
      vertexShader: VS,
      fragmentShader: FS,
    });
    this.composer.addPass(this.grade);
    this.setSize(width, height);
  }

  setPixelRatio(pr: number): void {
    this.composer.setPixelRatio(pr);
  }

  setSize(w: number, h: number): void {
    this.composer.setSize(w, h);
    this.bloom?.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    const res = this.grade.uniforms.res!.value as Vector2;
    res.set(w, h);
  }

  render(time: number, flash: number): void {
    this.grade.uniforms.time!.value = time;
    this.grade.uniforms.flash!.value = flash;
    this.composer.render();
  }

  dispose(): void {
    this.bloom?.dispose();
    this.grade.dispose();
    this.composer.dispose();
  }
}
