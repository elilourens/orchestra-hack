import {
  BoxGeometry,
  CanvasTexture,
  CapsuleGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Box3,
  Vector3,
  type Object3D,
  type Scene,
} from 'three';
import type { WeaponClass } from '@oh/shared';
import { loadWeaponGlb, proceduralWeapon } from '../weapons/viewmodel.ts';
import { BODY_RADIUS, POSE_FLAG_CROUCH, headCenterY, HEAD_RADIUS } from '@oh/shared';
import type { Snapshot } from '../net/interp.ts';

const bodyGeo = new CapsuleGeometry(BODY_RADIUS * 0.85, 0.8, 4, 10);
const headGeo = new SphereGeometry(HEAD_RADIUS, 12, 10);
const gunGeo = new BoxGeometry(0.07, 0.08, 0.5);
const gunMat = new MeshStandardMaterial({ color: 0x222228, roughness: 0.5, metalness: 0.4 });

function colorFor(id: string): Color {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return new Color().setHSL((h % 360) / 360, 0.75, 0.55);
}

function nameTexture(name: string): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = 'rgba(10,12,16,0.75)';
  g.fillRect(0, 8, 256, 48);
  g.fillStyle = '#ffe9b0';
  g.font = 'bold 30px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(name.slice(0, 16), 128, 33);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

export class Avatar {
  readonly group = new Group();
  private readonly body: Mesh;
  private readonly head: Mesh;
  private readonly gun: Mesh;
  private readonly mat: MeshStandardMaterial;
  private tag: Sprite | null = null;
  private tagName = '';
  private readonly hand = new Group();
  private weaponObj: Object3D | null = null;
  private weaponWant = '';
  private weaponToken = 0;
  weaponUrl = '';
  private charObj: Object3D | null = null;
  private charWant = '';
  private charToken = 0;
  characterUrl = '';

  constructor(id: string) {
    const c = colorFor(id);
    this.mat = new MeshStandardMaterial({ color: c, emissive: c.clone().multiplyScalar(0.35), roughness: 0.6 });
    this.body = new Mesh(bodyGeo, this.mat);
    this.head = new Mesh(headGeo, this.mat);
    this.gun = new Mesh(gunGeo, gunMat);
    this.hand.add(this.gun);
    this.group.add(this.body, this.head, this.hand);
  }

  private static fit(obj: Object3D, longest: number): void {
    const box = new Box3().setFromObject(obj);
    const size = new Vector3();
    box.getSize(size);
    const l = Math.max(size.x, size.y, size.z, 1e-3);
    obj.scale.multiplyScalar(longest / l);
  }

  setWeapon(url: string, cls: WeaponClass | null): void {
    const key = url || `proc:${cls ?? 'none'}`;
    if (key === this.weaponWant) return;
    this.weaponWant = key;
    const my = ++this.weaponToken;
    const mount = (obj: Object3D | null, loadedUrl: string) => {
      if (my !== this.weaponToken) return;
      if (this.weaponObj) this.hand.remove(this.weaponObj);
      this.weaponObj = obj;
      this.gun.visible = !obj;
      if (obj) this.hand.add(obj);
      this.weaponUrl = loadedUrl;
    };
    if (!url) {
      mount(cls ? Avatar.procedural(cls) : null, '');
      return;
    }
    loadWeaponGlb(url)
      .then(src => {
        const obj = src.clone(true);
        Avatar.fit(obj, 0.6);
        mount(obj, url);
      })
      .catch(() => mount(cls ? Avatar.procedural(cls) : null, ''));
  }

  private static procedural(cls: WeaponClass): Object3D {
    const g = proceduralWeapon(cls);
    Avatar.fit(g, cls === 'pistol' ? 0.28 : 0.6);
    return g;
  }

  setCharacter(url: string): void {
    if (url === this.charWant) return;
    this.charWant = url;
    const my = ++this.charToken;
    const mount = (obj: Object3D | null) => {
      if (my !== this.charToken) return;
      if (this.charObj) this.group.remove(this.charObj);
      this.charObj = obj;
      this.body.visible = !obj;
      this.head.visible = !obj;
      if (obj) this.group.add(obj);
      this.characterUrl = obj ? url : '';
    };
    if (!url) {
      mount(null);
      return;
    }
    loadWeaponGlb(url)
      .then(src => {
        const obj = src.clone(true);
        const box = new Box3().setFromObject(obj);
        const h = box.max.y - box.min.y;
        if (h > 0.5 && (h < 1.4 || h > 2.2)) obj.scale.multiplyScalar(1.77 / h);
        mount(obj);
      })
      .catch(() => mount(null));
  }

  setName(name: string): void {
    if (name === this.tagName) return;
    this.tagName = name;
    if (this.tag) {
      this.group.remove(this.tag);
      (this.tag.material as SpriteMaterial).map?.dispose();
      this.tag.material.dispose();
      this.tag = null;
    }
    const t = nameTexture(name);
    if (!t) return;
    this.tag = new Sprite(new SpriteMaterial({ map: t, depthTest: true, transparent: true, fog: false }));
    this.tag.scale.set(1.0, 0.25, 1);
    this.group.add(this.tag);
  }

  apply(s: Snapshot, alive: boolean): void {
    this.group.visible = alive;
    if (!alive) return;
    const crouch = (s.flags & POSE_FLAG_CROUCH) !== 0;
    const hy = headCenterY(crouch);
    this.group.position.set(s.x, s.y, s.z);
    this.group.rotation.set(0, s.yaw, 0);
    const bodyTop = hy - HEAD_RADIUS - 0.05;
    const bodyH = Math.max(0.4, bodyTop);
    this.body.scale.set(1, bodyH / 1.4, 1);
    this.body.position.set(0, bodyH / 2, 0);
    this.head.position.set(0, hy, 0);
    this.hand.position.set(0.22, hy - 0.35, -0.3);
    this.hand.rotation.set(s.pitch, 0, 0);
    if (this.charObj) this.charObj.scale.y = Math.abs(this.charObj.scale.x) * (crouch ? 0.68 : 1);
    if (this.tag) this.tag.position.set(0, hy + 0.45, 0);
  }

  dispose(scene: Scene): void {
    scene.remove(this.group);
    this.mat.dispose();
    if (this.tag) {
      (this.tag.material as SpriteMaterial).map?.dispose();
      this.tag.material.dispose();
    }
  }
}
