import { chunkMesh } from './chunk.ts';
import type {
  Mesh,
  MeshStandardMaterial,
  Object3D} from 'three';
import {
  BackSide,
  Box3,
  Color,
  CubeCamera,
  DoubleSide,
  HalfFloatType,
  HemisphereLight,
  NoColorSpace,
  PMREMGenerator,
  ShaderChunk,
  ShaderMaterial,
  WebGLCubeRenderTarget,
  type Material,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { MapManifest } from '@oh/shared';
import { BvhWorld, SoupBuilder } from './collision.ts';
import { SURF_WET, classifySurface, surfaceNames, type WetZone } from '../vfx/surface.ts';
import { collisionRole, compileExclude, hiddenByPrefix, lightmapKey, matKeyOf } from './rules.ts';

export interface LoadedMap {
  manifest: MapManifest;
  root: Object3D;
  world: BvhWorld;
  sky: Mesh | null;
  ambient: HemisphereLight;
  stats: { meshes: number; tris: number; collisionTris: number; lightmapped: number; chunks: number };
  dispose(): void;
}

const LM_LINE = 'vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );';

function decodeExpr(v: string, k: number): string {
  return `{ vec3 e_ = min( pow( ${v}.rgb, vec3( 2.2 ) ), vec3( 0.995 ) ); ${v}.rgb = ${k.toFixed(3)} * e_ / ( 1.0 - e_ ); }`;
}

function patchMaterial(m: MeshStandardMaterial, decodeK: number, vertexLit: boolean, vlGain: number): void {
  const lm = !!m.lightMap && decodeK > 0;
  if (!lm && !vertexLit) return;
  m.onBeforeCompile = sh => {
    if (vertexLit) {
      sh.uniforms.uVLGain = { value: vlGain };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 color;\nvarying vec3 vVL;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvVL = color.rgb;');
    }
    let maps = ShaderChunk.lights_fragment_maps;
    if (lm) maps = maps.replace(LM_LINE, `${LM_LINE}\n${decodeExpr('lightMapTexel', decodeK)}`);
    if (vertexLit) {
      maps += `\n#if defined( RE_IndirectDiffuse )\n{ vec4 l_ = vec4( vVL, 1.0 ); ${decodeExpr('l_', decodeK > 0 ? decodeK : 2)}\nirradiance += l_.rgb * uVLGain; }\n#endif`;
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vVL;\nuniform float uVLGain;');
    }
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_maps>', maps);
  };
  m.customProgramCacheKey = () => `oh-lm${lm ? 1 : 0}-vl${vertexLit ? 1 : 0}-${decodeK}`;
}

const SKY_VERT = 'varying vec2 vUv; void main(){ vUv = uv; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }';

function skyFrag(k: number): string {
  return `uniform sampler2D map; uniform float gain; varying vec2 vUv;
void main(){ vec3 e = min(pow(texture2D(map, vUv).rgb, vec3(2.2)), vec3(0.995)); gl_FragColor = vec4(${k.toFixed(3)} * e / (1.0 - e) * gain, 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;
}

export async function loadMap(manifest: MapManifest, renderer: WebGLRenderer, scene: Scene, onProgress?: (f: number) => void): Promise<LoadedMap> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const url = `/maps/${manifest.id}/${manifest.glb}`;
  const gltf = await loader.loadAsync(url, e => {
    if (onProgress && e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
  });
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const lmSpec = manifest.lighting.lightmap;
  const holders = new Map<string, Texture>();
  const meshes: Mesh[] = [];
  const toRemove: Object3D[] = [];
  let sky: Mesh | null = null;
  root.traverse(o => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    if (lmSpec && o.name.startsWith(lmSpec.holderPrefix)) {
      const mat = mesh.material as MeshStandardMaterial;
      if (mat && mat.map) holders.set(o.name.slice(lmSpec.holderPrefix.length), mat.map);
      toRemove.push(o);
      return;
    }
    if (o.name === 'SkyDome') {
      sky = mesh;
      return;
    }
    if (hiddenByPrefix(o.name, manifest.hidePrefixes) || o.name.startsWith('FLHOLD_')) {
      toRemove.push(o);
      return;
    }
    meshes.push(mesh);
  });
  for (const [key, t] of holders) {
    t.colorSpace = NoColorSpace;
    t.channel = key === 'SKY' ? 0 : 1;
    t.flipY = false;
    t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    t.needsUpdate = true;
  }
  const decodeK = lmSpec?.decodeK ?? 0;
  const lmIntensity = Math.PI * (lmSpec?.intensity ?? 1);
  const vlGain = Math.PI * (lmSpec?.intensity ?? 1);
  const pattern = compileExclude(manifest.collision);
  const soup = new SoupBuilder();
  const wetBox = new Box3();
  const wetZones: WetZone[] = [];
  const materials = new Set<Material>();
  const matCache = new Map<string, MeshStandardMaterial>();
  let tris = 0;
  let lightmapped = 0;
  for (const mesh of meshes) {
    const ud = (mesh.userData ?? {}) as Record<string, unknown>;
    const role = collisionRole(mesh.name, ud, manifest.collision, pattern);
    if (role !== 'skip') soup.addMesh(mesh);
    const srcName = (mesh.material as Material | undefined)?.name;
    if (classifySurface(...surfaceNames(mesh.name, srcName)) === SURF_WET) {
      wetBox.setFromObject(mesh);
      if (!wetBox.isEmpty() && wetBox.max.y - wetBox.min.y < 0.6) wetZones.push({ minX: wetBox.min.x, minZ: wetBox.min.z, maxX: wetBox.max.x, maxZ: wetBox.max.z, y: wetBox.max.y });
    }
    if (role === 'collider' && manifest.collision.hideColliders) {
      mesh.visible = false;
      continue;
    }
    const g = mesh.geometry;
    const idx = g.getIndex();
    tris += (idx ? idx.count : (g.getAttribute('position')?.count ?? 0)) / 3;
    const src = mesh.material as MeshStandardMaterial;
    if (!src || Array.isArray(src) || !(src as MeshStandardMaterial).isMeshStandardMaterial) continue;
    const hasUv1 = !!g.getAttribute('uv1');
    const key = lmSpec && hasUv1 ? lightmapKey(mesh.name, ud, lmSpec) : null;
    const lmTex = key ? (holders.get(key) ?? null) : null;
    const vertexLit = !!ud.vl && !!g.getAttribute('color');
    const ck = `${src.uuid}|${lmTex ? key : '-'}|${vertexLit ? 'v' : '-'}`;
    let m = matCache.get(ck);
    if (!m) {
      m = src.clone();
      if (lmTex) {
        m.lightMap = lmTex;
        m.lightMapIntensity = lmIntensity;
        if (m.metalness > 0.5) {
          m.metalness = 0.55;
          m.roughness = Math.max(m.roughness, 0.18);
        }
      }
      if (vertexLit) {
        m.vertexColors = false;
        m.color.multiply(new Color().setRGB(0.8, 0.82, 0.7));
        m.roughness = Math.max(m.roughness, 0.5);
      }
      const mk = matKeyOf(mesh.name);
      if (mk === 'glass' || m.transparent) {
        m.depthWrite = false;
        if (mk === 'glass') m.side = DoubleSide;
      }
      m.envMapIntensity = manifest.lighting.envIntensity;
      patchMaterial(m, decodeK, vertexLit, vlGain);
      matCache.set(ck, m);
      materials.add(m);
    }
    if (lmTex) lightmapped++;
    mesh.material = m;
    mesh.matrixAutoUpdate = false;
  }
  for (const o of toRemove) o.removeFromParent();
  let chunked = 0;
  for (const mesh of meshes) {
    if (!mesh.visible || !mesh.parent) continue;
    const parts = chunkMesh(mesh, 16, 4000);
    if (!parts) continue;
    const parent = mesh.parent;
    for (const p of parts) parent.add(p);
    parent.remove(mesh);
    chunked += parts.length;
  }
  const skyMesh = sky as Mesh | null;
  if (skyMesh) {
    const skyTex = holders.get('SKY') ?? ((skyMesh.material as MeshStandardMaterial).map ?? null);
    if (skyTex) {
      skyTex.colorSpace = NoColorSpace;
      skyTex.channel = 0;
      const mat = new ShaderMaterial({
        uniforms: { map: { value: skyTex }, gain: { value: 1 } },
        vertexShader: SKY_VERT,
        fragmentShader: skyFrag(decodeK > 0 ? decodeK : 2),
        side: BackSide,
        depthWrite: false,
        fog: false,
      });
      materials.add(mat);
      skyMesh.material = mat;
      skyMesh.scale.setScalar(600);
      skyMesh.renderOrder = -1000;
      skyMesh.frustumCulled = false;
      skyMesh.matrixAutoUpdate = true;
    } else {
      skyMesh.removeFromParent();
    }
  }
  const bvh = soup.build();
  if (!bvh) throw new Error(`map ${manifest.id} has no collision geometry`);
  const world = new BvhWorld(bvh);
  world.wetZones.push(...wetZones);
  const amb = manifest.lighting.ambient;
  const hasLm = lightmapped > 0;
  const ambient = new HemisphereLight(new Color(amb.sky), new Color(amb.ground), hasLm ? amb.intensity * 0.12 : amb.intensity);
  scene.add(root);
  scene.add(ambient);
  let envTarget: { dispose(): void } | null = null;
  if (manifest.lighting.envIntensity > 0) {
    try {
      const pmrem = new PMREMGenerator(renderer);
      const crt = new WebGLCubeRenderTarget(128, { type: HalfFloatType });
      const cube = new CubeCamera(0.05, 200, crt);
      const s0 = manifest.spawns[0];
      cube.position.set(s0 ? s0.pos[0] : 0, (s0 ? s0.pos[1] : 0) + 1.6, s0 ? s0.pos[2] : 0);
      const prevTm = renderer.toneMapping;
      const fog = scene.fog;
      scene.fog = null;
      cube.update(renderer, scene);
      scene.fog = fog;
      renderer.toneMapping = prevTm;
      const rt = pmrem.fromCubemap(crt.texture);
      for (const m of materials) {
        const sm = m as MeshStandardMaterial;
        if (sm.isMeshStandardMaterial) {
          sm.envMap = rt.texture;
          sm.needsUpdate = true;
        }
      }
      crt.dispose();
      pmrem.dispose();
      envTarget = rt;
    } catch {
      envTarget = null;
    }
  }
  return {
    manifest,
    root,
    world,
    sky: skyMesh,
    ambient,
    stats: { meshes: meshes.length, tris: Math.round(tris), collisionTris: Math.round(soup.triangles), lightmapped, chunks: chunked },
    dispose() {
      scene.remove(root);
      scene.remove(ambient);
      const geos = new Set<{ dispose(): void }>();
      const texs = new Set<Texture>();
      root.traverse(o => {
        const mesh = o as Mesh;
        if (mesh.isMesh) geos.add(mesh.geometry);
      });
      for (const m of materials) {
        const sm = m as MeshStandardMaterial;
        for (const t of [sm.map, sm.lightMap, sm.normalMap, sm.roughnessMap, sm.metalnessMap, sm.emissiveMap, sm.aoMap]) if (t) texs.add(t);
        m.dispose();
      }
      for (const g of geos) g.dispose();
      for (const t of texs) t.dispose();
      for (const t of holders.values()) t.dispose();
      envTarget?.dispose();
      bvh.geometry.dispose();
    },
  };
}
