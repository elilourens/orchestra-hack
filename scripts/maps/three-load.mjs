import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export async function loadWithThree(bytes) {
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.register(parser => {
    parser.loadTexture = async () => new THREE.Texture();
    parser.loadTextureImage = async () => new THREE.Texture();
    return { name: 'node_stub_textures' };
  });
  const gltf = await loader.parseAsync(ab, '');
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse(o => {
    if (o.isMesh) meshes.push(o);
  });
  let tris = 0;
  const holders = [];
  const userDataKeys = {};
  let uv1 = 0;
  for (const m of meshes) {
    const g = m.geometry;
    tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    if (/^(LM|FL)HOLD_/.test(m.name)) holders.push(m.name);
    if (g.attributes.uv1) uv1++;
    for (const k of Object.keys(m.userData ?? {})) userDataKeys[k] = (userDataKeys[k] ?? 0) + 1;
  }
  const sceneExtras = gltf.parser.json.scenes?.[0]?.extras ?? {};
  return { gltf, meshes, tris, holders, uv1, userDataKeys, sceneExtrasKeys: Object.keys(sceneExtras) };
}
