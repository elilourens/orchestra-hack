import { BoxGeometry, CircleGeometry, CylinderGeometry, Group, type Material, Mesh, MeshStandardMaterial, PlaneGeometry, PointLight, type ShaderMaterial } from 'three';
import { beamMaterial } from './materials.ts';

export const CRATE_GLOW = 0xff7a1a;
export const CRATE_HOLO = 0x66ffd9;

export interface CrateModel {
  root: Group;
  lid: Group;
  glow: MeshStandardMaterial;
  inner: MeshStandardMaterial;
  beams: Mesh[];
  beamMat: ShaderMaterial;
  light: PointLight;
  materials: Material[];
}

const W = 1.1;
const H = 0.6;
const D = 0.72;

export function buildCrate(): CrateModel {
  const root = new Group();
  root.name = 'forge-crate';
  const wood = new MeshStandardMaterial({ color: 0x2b1d15, roughness: 0.92, metalness: 0.05 });
  const iron = new MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.42, metalness: 0.85 });
  const glow = new MeshStandardMaterial({ color: 0x1a0d05, emissive: CRATE_GLOW, emissiveIntensity: 1.4, roughness: 0.6 });
  const inner = new MeshStandardMaterial({ color: 0x000000, emissive: CRATE_GLOW, emissiveIntensity: 0, roughness: 1 });
  const add = (geo: BoxGeometry | CircleGeometry | PlaneGeometry, mat: Material, x: number, y: number, z: number, parent: Group = root): Mesh => {
    const m = new Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = false;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  add(new BoxGeometry(W, H, D), wood, 0, H / 2, 0);
  for (const y of [0.06, H - 0.06]) add(new BoxGeometry(W + 0.04, 0.07, D + 0.04), iron, 0, y, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(new BoxGeometry(0.09, H + 0.02, 0.09), iron, sx * (W / 2 - 0.02), H / 2, sz * (D / 2 - 0.02));
  add(new BoxGeometry(W - 0.12, 0.035, 0.012), glow, 0, H - 0.13, D / 2 + 0.004);
  const paw = new Group();
  paw.position.set(0, 0.27, D / 2 + 0.012);
  root.add(paw);
  add(new CircleGeometry(0.085, 20), glow, 0, -0.02, 0, paw);
  for (const [x, y, r] of [
    [-0.095, 0.075, 0.034],
    [-0.035, 0.115, 0.036],
    [0.035, 0.115, 0.036],
    [0.095, 0.075, 0.034],
  ] as const)
    add(new CircleGeometry(r, 14), glow, x, y, 0, paw);
  const innerPlane = add(new PlaneGeometry(W - 0.1, D - 0.1), inner, 0, H - 0.02, 0);
  innerPlane.rotation.x = -Math.PI / 2;
  const lid = new Group();
  lid.position.set(0, H, -D / 2);
  root.add(lid);
  add(new BoxGeometry(W + 0.04, 0.13, D + 0.04), wood, 0, 0.065, D / 2, lid);
  add(new BoxGeometry(W + 0.08, 0.05, 0.08), iron, 0, 0.065, D + 0.02, lid);
  add(new BoxGeometry(0.08, 0.14, D + 0.06), iron, -W / 2 + 0.12, 0.07, D / 2, lid);
  add(new BoxGeometry(0.08, 0.14, D + 0.06), iron, W / 2 - 0.12, 0.07, D / 2, lid);
  add(new BoxGeometry(0.16, 0.06, 0.04), glow, 0, 0.04, D + 0.06, lid);
  const beamMat = beamMaterial(CRATE_GLOW);
  const beams: Mesh[] = [];
  for (const [r0, r1, h] of [
    [0.32, 0.62, 4.2],
    [0.18, 0.38, 5.4],
    [0.42, 0.9, 2.6],
  ] as const) {
    const geo = new CylinderGeometry(r1, r0, h, 28, 1, true);
    geo.translate(0, h / 2, 0);
    const b = new Mesh(geo, beamMat);
    b.position.y = H - 0.05;
    b.visible = false;
    b.frustumCulled = false;
    b.renderOrder = 5;
    root.add(b);
    beams.push(b);
  }
  const light = new PointLight(CRATE_GLOW, 0.6, 5.5, 2);
  light.position.set(0, H + 0.35, 0);
  root.add(light);
  return { root, lid, glow, inner, beams, beamMat, light, materials: [wood, iron, glow, inner, beamMat] };
}
