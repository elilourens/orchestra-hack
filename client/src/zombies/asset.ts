import { AnimationMixer, AnimationUtils, Box3, BufferAttribute, BufferGeometry, Group, Vector3, type AnimationClip, type Mesh, type Object3D, type SkinnedMesh, type Texture } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export const ZOMBIE_GLB_URL = `${import.meta.env.BASE_URL}zombies/zombie.glb`;
export const ZOMBIE_HEIGHT = 1.85;
export const CLIP_NAMES = ['idle', 'walk', 'run', 'attack', 'hit', 'death'] as const;
export type ClipName = (typeof CLIP_NAMES)[number];

export interface ZombieAsset {
  template: Group;
  clips: Record<ClipName, AnimationClip>;
  hitAdditive: AnimationClip;
  atlas: Texture | null;
  farBody: BufferGeometry;
  farEyes: BufferGeometry;
  bodyName: string;
  midName: string;
  eyesName: string;
}

let pending: Promise<ZombieAsset> | null = null;

export function loadZombieAsset(url = ZOMBIE_GLB_URL): Promise<ZombieAsset> {
  if (!pending) {
    pending = build(url);
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}

function findMesh<T extends Mesh>(root: Object3D, name: string, skinned: boolean): T {
  let out: T | null = null;
  root.traverse(o => {
    if (out || o.name !== name) return;
    if (skinned ? (o as SkinnedMesh).isSkinnedMesh : (o as Mesh).isMesh) out = o as T;
  });
  if (!out) throw new Error(`zombie asset: missing mesh ${name}`);
  return out;
}

function bake(mesh: Mesh, root: Object3D): BufferGeometry {
  const src = mesh.geometry;
  const pos = src.getAttribute('position');
  const out = new Float32Array(pos.count * 3);
  const v = new Vector3();
  root.updateMatrixWorld(true);
  for (let i = 0; i < pos.count; i++) {
    mesh.getVertexPosition(i, v);
    v.applyMatrix4(mesh.matrixWorld);
    out[i * 3] = v.x;
    out[i * 3 + 1] = v.y;
    out[i * 3 + 2] = v.z;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(out, 3));
  const uv = src.getAttribute('uv');
  if (uv) g.setAttribute('uv', uv);
  if (src.index) g.setIndex(src.index);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

async function build(url: string): Promise<ZombieAsset> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  const byName = new Map(gltf.animations.map(a => [a.name, a]));
  const clips = {} as Record<ClipName, AnimationClip>;
  for (const n of CLIP_NAMES) {
    const c = byName.get(n);
    if (!c) throw new Error(`zombie asset: missing clip ${n}`);
    clips[n] = c;
  }
  const hitAdditive = AnimationUtils.makeClipAdditive(clips.hit.clone());
  hitAdditive.name = 'hit-additive';

  const scene = gltf.scene;
  const body = findMesh<SkinnedMesh>(scene, 'ZombieBody', true);
  const far = findMesh<SkinnedMesh>(scene, 'ZombieFar', true);
  const eyes = findMesh<Mesh>(scene, 'ZombieEyes', false);
  const mat = Array.isArray(body.material) ? body.material[0] : body.material;
  const atlas = ((mat as { map?: Texture | null } | undefined)?.map ?? null) as Texture | null;

  const template = new Group();
  template.name = 'zombie';
  template.add(scene);
  scene.rotation.y = Math.PI;
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clips.idle).play();
  mixer.update(0);
  template.updateMatrixWorld(true);
  const box = new Box3().setFromObject(body, true);
  const height = Math.max(1e-6, box.max.y - box.min.y);
  const k = ZOMBIE_HEIGHT / height;
  scene.scale.setScalar(k);
  scene.position.y = -box.min.y * k;
  mixer.stopAllAction();
  mixer.clipAction(clips.walk).play();
  mixer.update(clips.walk.duration * 0.3);
  template.updateMatrixWorld(true);
  const farBody = bake(far, template);
  const farEyes = bake(eyes, template);
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  mixer.clipAction(clips.idle).play();
  mixer.update(0);
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  template.updateMatrixWorld(true);
  return { template, clips, hitAdditive, atlas, farBody, farEyes, bodyName: body.name, midName: far.name, eyesName: eyes.name };
}
