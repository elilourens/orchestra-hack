import {
  BoxGeometry,
  CanvasTexture,
  Color,
  FogExp2,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  RepeatWrapping,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  type Scene,
} from 'three';
import { SoupBuilder, BvhWorld } from '../map/collision.ts';

export const RANGE_LANES = [10, 25, 50] as const;
export const RANGE_HALF_WIDTH = 13;
export const RANGE_FAR_Z = -62;
export const RANGE_NEAR_Z = 9;
export const RANGE_RAILS_Z = [-18, -35] as const;
export const RAIL_X = 2;
export const RAIL_AMP = 3.5;
export const STATIC_X = -4.5;
export const ZOMBIE_SPAWN = { x: 8.5, z: -45 } as const;

function floorTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3a3532';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const v = 30 + Math.floor(Math.random() * 18);
    g.fillStyle = `rgb(${v + 6},${v + 2},${v})`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  g.strokeStyle = '#3b3532';
  g.lineWidth = 2;
  g.strokeRect(0, 0, 256, 256);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.repeat.set((RANGE_HALF_WIDTH * 2) / 2, (RANGE_NEAR_Z - RANGE_FAR_Z) / 2);
  return t;
}

export function textSprite(text: string, color = '#f4e7c8', bg = 'rgba(20,12,10,0.82)', scale = 1): Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(8, 16, 240, 96);
  g.strokeStyle = color;
  g.lineWidth = 4;
  g.strokeRect(8, 16, 240, 96);
  g.fillStyle = color;
  g.font = "bold 56px 'Schibsted Grotesk', system-ui, sans-serif";
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 66);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  const s = new Sprite(new SpriteMaterial({ map: t, fog: false, depthWrite: false }));
  s.scale.set(1.6 * scale, 0.8 * scale, 1);
  return s;
}

export interface RangeWorld {
  group: Group;
  world: BvhWorld;
  rack: Group;
  dispose(): void;
}

export function buildRangeWorld(scene: Scene): RangeWorld {
  const group = new Group();
  scene.background = new Color(0x07090c);
  scene.fog = new FogExp2(new Color(0x0b0d12), 0.009);
  group.add(new HemisphereLight(0xb4c4e0, 0x2a2018, 2.4));
  const lamps: [number, number][] = [
    [0, 2],
    [0, -18],
    [0, -36],
    [0, -54],
  ];
  for (const [x, z] of lamps) {
    const l = new PointLight(0xffc27a, 140, 40, 1.4);
    l.position.set(x, 6, z);
    group.add(l);
  }
  const depth = RANGE_NEAR_Z - RANGE_FAR_Z;
  const floor = new Mesh(new PlaneGeometry(RANGE_HALF_WIDTH * 2, depth), new MeshStandardMaterial({ map: floorTexture(), roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, (RANGE_NEAR_Z + RANGE_FAR_Z) / 2);
  group.add(floor);
  const wallMat = new MeshStandardMaterial({ color: 0x47424a, roughness: 0.9 });
  const berm = new MeshStandardMaterial({ color: 0x3a2e24, roughness: 1 });
  const solids: Mesh[] = [floor];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: MeshStandardMaterial) => {
    const m = new Mesh(new BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    group.add(m);
    solids.push(m);
    return m;
  };
  box(0.6, 5, depth, -RANGE_HALF_WIDTH - 0.3, 2.5, (RANGE_NEAR_Z + RANGE_FAR_Z) / 2, wallMat);
  box(0.6, 5, depth, RANGE_HALF_WIDTH + 0.3, 2.5, (RANGE_NEAR_Z + RANGE_FAR_Z) / 2, wallMat);
  box(RANGE_HALF_WIDTH * 2 + 1.2, 6, 1.2, 0, 3, RANGE_FAR_Z - 0.6, berm);
  box(RANGE_HALF_WIDTH * 2 + 1.2, 5, 0.6, 0, 2.5, RANGE_NEAR_Z + 0.3, wallMat);
  const stripe = new MeshStandardMaterial({ color: 0xd8c9a0, emissive: 0x221c10, roughness: 0.8 });
  for (const d of RANGE_LANES) {
    const line = new Mesh(new PlaneGeometry(RANGE_HALF_WIDTH * 2 - 0.4, 0.12), stripe);
    line.rotation.x = -Math.PI / 2;
    line.position.set(0, 0.006, -d);
    group.add(line);
    for (const x of [-RANGE_HALF_WIDTH + 1.2, RANGE_HALF_WIDTH - 1.2]) {
      const s = textSprite(`${d} m`);
      s.position.set(x, 2.3, -d);
      group.add(s);
      const post = box(0.12, 1.9, 0.12, x, 0.95, -d, wallMat);
      post.userData.decor = true;
    }
  }
  const railMat = new MeshStandardMaterial({ color: 0x5a5048, metalness: 0.4, roughness: 0.6 });
  for (const z of RANGE_RAILS_Z) {
    const rail = new Mesh(new BoxGeometry(RAIL_AMP * 2 + 1.2, 0.05, 0.16), railMat);
    rail.position.set(RAIL_X, 0.025, z);
    group.add(rail);
  }
  const rack = new Group();
  const rackMat = new MeshStandardMaterial({ color: 0x4a3426, roughness: 0.8 });
  const table = box(4.2, 0.9, 0.9, -7.5, 0.45, 5.6, rackMat);
  table.userData.decor = true;
  const board = new Mesh(new BoxGeometry(4.2, 1.4, 0.08), rackMat);
  board.position.set(-7.5, 1.6, 6.05);
  group.add(board);
  rack.position.set(-7.5, 0.95, 5.6);
  group.add(rack);
  const rackSign = textSprite('RACK', '#f0c070');
  rackSign.position.set(-7.5, 2.7, 6);
  group.add(rackSign);
  scene.add(group);
  group.updateMatrixWorld(true);
  const soup = new SoupBuilder();
  for (const m of solids) soup.addMesh(m);
  const bvh = soup.build()!;
  return {
    group,
    world: new BvhWorld(bvh),
    rack,
    dispose() {
      scene.remove(group);
      group.traverse(o => {
        const m = o as Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          const mat = m.material as MeshStandardMaterial;
          mat.map?.dispose();
          mat.dispose();
        }
      });
    },
  };
}
