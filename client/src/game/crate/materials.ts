import { AdditiveBlending, Color, DoubleSide, ShaderMaterial } from 'three';

const HOLO_VERT = `
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const HOLO_FRAG = `
uniform float uTime;
uniform vec3 uColor;
uniform float uOpacity;
uniform float uClipY;
uniform float uClipDir;
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  if (uClipDir != 0.0 && (vWorld.y - uClipY) * uClipDir < 0.0) discard;
  vec3 v = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - abs(dot(normalize(vNormalW), v)), 2.0);
  float scan = 0.55 + 0.45 * sin(vWorld.y * 95.0 - uTime * 14.0);
  float f = fract(vWorld.y * 1.7 - uTime * 0.7);
  float band = smoothstep(0.0, 0.03, f) * (1.0 - smoothstep(0.03, 0.09, f));
  float flick = 0.86 + 0.14 * sin(uTime * 41.0) * sin(uTime * 17.0);
  float edge = uClipDir != 0.0 ? 1.0 - smoothstep(0.0, 0.05, abs(vWorld.y - uClipY)) : 0.0;
  float a = (0.16 + fres * 0.95) * scan * flick + band * 0.55 + edge * 1.5;
  gl_FragColor = vec4(uColor * (0.55 + fres + band + edge * 2.0), clamp(a, 0.0, 1.0) * uOpacity);
}
`;

export function holoMaterial(color: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uColor: { value: new Color(color) }, uOpacity: { value: 1 }, uClipY: { value: 0 }, uClipDir: { value: 0 } },
    vertexShader: HOLO_VERT,
    fragmentShader: HOLO_FRAG,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });
}

const BEAM_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const BEAM_FRAG = `
uniform float uTime;
uniform float uIntensity;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float fall = pow(1.0 - vUv.y, 1.6);
  float streak = 0.55 + 0.45 * sin(vUv.x * 50.2 + uTime * 2.6) * sin(vUv.x * 13.0 - uTime * 1.3);
  float drift = 0.75 + 0.25 * sin(vUv.y * 18.0 - uTime * 5.0);
  gl_FragColor = vec4(uColor, fall * streak * drift * uIntensity);
}
`;

export function beamMaterial(color: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uIntensity: { value: 0 }, uColor: { value: new Color(color) } },
    vertexShader: BEAM_VERT,
    fragmentShader: BEAM_FRAG,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });
}

const RING_FRAG = `
uniform float uProgress;
uniform float uOpacity;
uniform float uTime;
uniform vec3 uColor;
uniform vec3 uTrack;
varying vec2 vUv;
void main() {
  vec2 p = vUv - 0.5;
  float r = length(p);
  float band = smoothstep(0.405, 0.415, r) * (1.0 - smoothstep(0.475, 0.485, r));
  if (band <= 0.001) discard;
  float t = atan(p.x, p.y) / 6.2831853 + 0.5;
  float seg = step(0.12, fract(t * 48.0));
  float on = step(t, uProgress);
  float head = on * (1.0 - smoothstep(0.0, 0.035, uProgress - t)) * (0.6 + 0.4 * sin(uTime * 9.0));
  vec3 c = mix(uTrack, uColor * (1.0 + head * 1.5), on);
  float a = band * seg * mix(0.35, 1.0, on) * uOpacity;
  gl_FragColor = vec4(c, a);
}
`;

export function ringMaterial(color: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uProgress: { value: 0 }, uOpacity: { value: 0 }, uTime: { value: 0 }, uColor: { value: new Color(color) }, uTrack: { value: new Color(0x2a1a12) } },
    vertexShader: BEAM_VERT,
    fragmentShader: RING_FRAG,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });
}
