import {
  AdditiveBlending,
  Box3,
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { WeaponClass } from '@oh/shared';

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const glbCache = new Map<string, Promise<Object3D>>();
export const GLB_CACHE_MAX = 32;

export function disposeObject(obj: Object3D): void {
  obj.traverse(o => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    const mats = (Array.isArray(m.material) ? m.material : [m.material]) as Material[];
    for (const mat of mats) {
      for (const v of Object.values(mat)) if (v && typeof v === 'object' && (v as { isTexture?: boolean }).isTexture) (v as { dispose(): void }).dispose();
      mat.dispose();
    }
  });
}

export function loadWeaponGlb(url: string): Promise<Object3D> {
  let p = glbCache.get(url);
  if (p) {
    glbCache.delete(url);
    glbCache.set(url, p);
    return p;
  }
  p = loader.loadAsync(url).then(g => g.scene);
  glbCache.set(url, p);
  p.catch(() => glbCache.delete(url));
  while (glbCache.size > GLB_CACHE_MAX) {
    const oldest = glbCache.keys().next().value as string;
    const evicted = glbCache.get(oldest);
    glbCache.delete(oldest);
    evicted?.then(disposeObject, () => undefined);
  }
  return p;
}

const CLASS_COLORS: Record<WeaponClass, number> = {
  pistol: 0x3a3f4a,
  smg: 0x2f4a3a,
  rifle: 0x4a3a2a,
  shotgun: 0x5a3020,
  sniper: 0x2a3550,
  launcher: 0x50502a,
};

export function proceduralWeapon(cls: WeaponClass): Group {
  const g = new Group();
  const body = new MeshStandardMaterial({ color: CLASS_COLORS[cls], roughness: 0.55, metalness: 0.3 });
  const dark = new MeshStandardMaterial({ color: 0x1a1a1e, roughness: 0.5, metalness: 0.5 });
  const accent = new MeshStandardMaterial({ color: 0xffb347, roughness: 0.4, emissive: 0x442200 });
  const len = cls === 'pistol' ? 0.22 : cls === 'sniper' ? 0.95 : cls === 'smg' ? 0.42 : cls === 'launcher' ? 0.8 : 0.62;
  const thick = cls === 'launcher' ? 0.12 : cls === 'shotgun' ? 0.07 : 0.055;
  const grip = new Mesh(new BoxGeometry(0.035, 0.11, 0.05), dark);
  grip.position.set(0, -0.05, 0.01);
  grip.rotation.x = 0.25;
  g.add(grip);
  const recv = new Mesh(new BoxGeometry(0.05, 0.07, len * 0.55), body);
  recv.position.set(0, 0.02, -len * 0.2);
  g.add(recv);
  const barrel = new Mesh(new CylinderGeometry(thick * 0.45, thick * 0.45, len * 0.6, 10), dark);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.035, -len * 0.55);
  g.add(barrel);
  const stripe = new Mesh(new BoxGeometry(0.052, 0.012, len * 0.3), accent);
  stripe.position.set(0, 0.06, -len * 0.25);
  g.add(stripe);
  if (cls === 'sniper' || cls === 'rifle') {
    const scope = new Mesh(new CylinderGeometry(0.018, 0.018, 0.18, 10), dark);
    scope.rotation.x = Math.PI / 2;
    scope.position.set(0, 0.085, -len * 0.25);
    g.add(scope);
  }
  if (cls !== 'pistol') {
    const stock = new Mesh(new BoxGeometry(0.04, 0.08, 0.2), body);
    stock.position.set(0, 0.0, 0.14);
    g.add(stock);
  }
  g.userData.muzzle = new Vector3(0, 0.035, -len * 0.85);
  return g;
}

export class Viewmodel {
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly holder = new Group();
  private current: Object3D | null = null;
  private readonly flash: Mesh;
  private flashT = 0;
  private kick = 0;
  private bob = 0;
  readonly muzzle = new Vector3(0, 0.03, -0.5);
  currentUrl: string | null = null;
  private token = 0;

  constructor(aspect: number) {
    this.camera = new PerspectiveCamera(68, aspect, 0.01, 10);
    this.scene.add(new HemisphereLight(0xfff4e0, 0x403028, 2.2));
    const key = new DirectionalLight(0xffffff, 2.0);
    key.position.set(1, 2, 1);
    this.scene.add(key);
    this.holder.position.set(0.2, -0.2, -0.38);
    this.scene.add(this.holder);
    this.flash = new Mesh(new SphereGeometry(0.05, 8, 6), new MeshBasicMaterial({ color: new Color(1, 0.8, 0.4), transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false }));
    this.holder.add(this.flash);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  private mount(obj: Object3D, muzzle: Vector3 | null): void {
    if (this.current) {
      this.holder.remove(this.current);
      if (this.current.userData.owned) disposeObject(this.current);
    }
    const box = new Box3().setFromObject(obj);
    const size = new Vector3();
    box.getSize(size);
    const longest = Math.max(size.x, size.y, size.z, 1e-3);
    const s = longest > 0.75 ? 0.75 / longest : 1;
    obj.scale.multiplyScalar(s);
    obj.traverse(o => {
      const m = o as Mesh;
      if (m.isMesh) {
        m.frustumCulled = false;
        const mats = (Array.isArray(m.material) ? m.material : [m.material]) as Material[];
        for (const mat of mats) mat.depthWrite = true;
      }
    });
    this.current = obj;
    this.holder.add(obj);
    if (muzzle) this.muzzle.copy(muzzle).multiplyScalar(s);
    else this.muzzle.set(0, (box.min.y + box.max.y) * 0.5 * s, box.min.z * s);
    this.flash.position.copy(this.muzzle);
  }

  setProcedural(cls: WeaponClass): void {
    this.token++;
    const g = proceduralWeapon(cls);
    g.userData.owned = true;
    this.mount(g, g.userData.muzzle as Vector3);
    this.currentUrl = null;
  }

  async setGlb(url: string, cls: WeaponClass, muzzle: [number, number, number] | null): Promise<boolean> {
    const my = ++this.token;
    try {
      const src = await loadWeaponGlb(url);
      if (my !== this.token) return false;
      const obj = src.clone(true);
      this.mount(obj, muzzle ? new Vector3(muzzle[0], muzzle[1], muzzle[2]) : null);
      this.currentUrl = url;
      return true;
    } catch {
      if (my === this.token) this.setProcedural(cls);
      return false;
    }
  }

  dispose(): void {
    this.token++;
    if (this.current) {
      this.holder.remove(this.current);
      if (this.current.userData.owned) disposeObject(this.current);
      this.current = null;
    }
  }

  fired(): void {
    this.flashT = 0.06;
    this.kick = 1;
  }

  update(dt: number, moving: number): void {
    this.flashT = Math.max(0, this.flashT - dt);
    const fm = this.flash.material as MeshBasicMaterial;
    fm.opacity = this.flashT > 0 ? 0.9 : 0;
    this.kick = Math.max(0, this.kick - dt * 9);
    this.bob += dt * (4 + moving * 6);
    const b = moving * 0.012;
    this.holder.position.set(0.2 + Math.sin(this.bob) * b, -0.2 + Math.abs(Math.cos(this.bob)) * b, -0.38 + this.kick * 0.05);
    this.holder.rotation.x = this.kick * 0.12;
  }
}
