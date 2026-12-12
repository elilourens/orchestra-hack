import { Color, Mesh, MeshStandardMaterial, Shape, ShapeGeometry, type Scene } from 'three';
import type { BvhWorld } from '../map/collision.ts';

export interface Puddle {
  mesh: Mesh;
  dispose(): void;
}

export function addPuddle(scene: Scene, world: BvhWorld, x: number, z: number, rx: number, rz: number, seed = 1): Puddle {
  const shape = new Shape();
  const n = 28;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + 0.16 * Math.sin(a * 3 + seed) + 0.09 * Math.sin(a * 5 + seed * 2.3) + 0.05 * Math.sin(a * 9 + seed * 0.7);
    const px = Math.cos(a) * rx * k;
    const py = Math.sin(a) * rz * k;
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  }
  const geo = new ShapeGeometry(shape, 2);
  const mat = new MeshStandardMaterial({
    color: new Color(0x0d1418),
    roughness: 0.04,
    metalness: 0.55,
    transparent: true,
    opacity: 0.88,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const mesh = new Mesh(geo, mat);
  mesh.name = 'range_puddle';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, 0.006, z);
  mesh.renderOrder = 1;
  scene.add(mesh);
  const zone = { minX: x - rx * 1.25, minZ: z - rz * 1.25, maxX: x + rx * 1.25, maxZ: z + rz * 1.25, y: 0 };
  world.wetZones.push(zone);
  return {
    mesh,
    dispose() {
      scene.remove(mesh);
      geo.dispose();
      mat.dispose();
      const i = world.wetZones.indexOf(zone);
      if (i >= 0) world.wetZones.splice(i, 1);
    },
  };
}
