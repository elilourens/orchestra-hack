import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export async function threeLoad(bytes) {
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.register(parser => {
    parser.loadTexture = async () => new THREE.Texture();
    parser.loadTextureImage = async () => new THREE.Texture();
    return { name: 'forge_stub_textures' };
  });
  const gltf = await loader.parseAsync(ab, '');
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  let meshes = 0;
  let tris = 0;
  const materials = new Set();
  root.traverse(o => {
    if (!o.isMesh) return;
    meshes++;
    const g = o.geometry;
    tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m.uuid);
  });
  const box = new THREE.Box3().setFromObject(root);
  return { meshes, tris, materials: materials.size, min: box.min.toArray(), max: box.max.toArray() };
}
