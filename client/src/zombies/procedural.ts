import { BoxGeometry, Color, DynamicDrawUsage, Euler, InstancedMesh, Matrix4, MeshBasicMaterial, MeshLambertMaterial, Quaternion, Vector3, type BufferGeometry, type Material, type Scene } from 'three';
import { ZOMBIE_CORPSE_MS, ZOMBIE_STATE_ATTACK } from '@oh/shared';
import type { Tracked } from './tracked.ts';

interface Part {
  mesh: InstancedMesh;
  pivot: Vector3;
  offset: Vector3;
  kind: 'torso' | 'head' | 'armL' | 'armR' | 'legL' | 'legR' | 'eyes';
}

const SKIN = [0x6f7d5c, 0x7d8466, 0x5e6b58, 0x8a8a70].map(c => new Color(c));
const CLOTH = [0x3b2f2a, 0x2c3340, 0x4a2426, 0x34382c].map(c => new Color(c));
const FLASH = new Color(0xffe0d0);

export class ProceduralHorde {
  readonly capacity: number;
  private readonly parts: Part[] = [];
  private readonly base = new Matrix4();
  private readonly local = new Matrix4();
  private readonly tmp = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly one = new Vector3(1, 1, 1);
  private readonly v = new Vector3();
  private readonly color = new Color();
  private n = 0;

  constructor(
    scene: Scene,
    capacity: number,
  ) {
    this.capacity = capacity;
    const skin = new MeshLambertMaterial({ color: 0xffffff, emissive: 0x2b3a24 });
    const cloth = new MeshLambertMaterial({ color: 0xffffff, emissive: 0x1c1814 });
    const eyes = new MeshBasicMaterial({ color: 0xff3a1a, fog: false });
    const add = (geo: BufferGeometry, mat: Material, kind: Part['kind'], pivot: [number, number, number], offset: [number, number, number]) => {
      const mesh = new InstancedMesh(geo, mat, capacity);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.name = `zombie-${kind}`;
      if (kind !== 'eyes') {
        for (let i = 0; i < capacity; i++) mesh.setColorAt(i, (mat === skin ? SKIN : CLOTH)[i % 4]!);
      }
      scene.add(mesh);
      this.parts.push({ mesh, pivot: new Vector3(...pivot), offset: new Vector3(...offset), kind });
    };
    add(new BoxGeometry(0.46, 0.62, 0.26), cloth, 'torso', [0, 0.92, 0], [0, 0.31, 0]);
    add(new BoxGeometry(0.26, 0.28, 0.26), skin, 'head', [0, 1.54, 0], [0, 0.13, 0]);
    add(new BoxGeometry(0.12, 0.6, 0.12), skin, 'armL', [-0.31, 1.46, 0], [0, -0.28, 0]);
    add(new BoxGeometry(0.12, 0.6, 0.12), skin, 'armR', [0.31, 1.46, 0], [0, -0.28, 0]);
    add(new BoxGeometry(0.16, 0.9, 0.16), cloth, 'legL', [-0.12, 0.92, 0], [0, -0.45, 0]);
    add(new BoxGeometry(0.16, 0.9, 0.16), cloth, 'legR', [0.12, 0.92, 0], [0, -0.45, 0]);
    add(new BoxGeometry(0.17, 0.04, 0.02), eyes, 'eyes', [0, 1.69, -0.135], [0, 0, 0]);
  }

  begin(): void {
    this.n = 0;
  }

  add(t: Tracked, now: number): void {
    if (this.n >= this.capacity) return;
    const n = this.n++;
    const dead = t.dead;
    const attacking = !dead && t.state === ZOMBIE_STATE_ATTACK;
    const deadK = dead ? Math.min(1, (now - t.deadAtMs) / 450) : 0;
    const sink = dead ? Math.max(0, (now - t.deadAtMs - ZOMBIE_CORPSE_MS * 0.55) / (ZOMBIE_CORPSE_MS * 0.45)) * 0.5 : 0;
    this.e.set(-deadK * Math.PI * 0.48, t.yaw, Math.sin(t.phase * 0.5) * 0.06, 'YXZ');
    this.q.setFromEuler(this.e);
    this.base.compose(this.v.set(t.x, t.y - sink, t.z), this.q, this.one);
    const swing = Math.sin(t.phase) * 0.55 * (dead ? 0 : 1);
    const reach = attacking ? 1.1 + Math.max(0, Math.sin(t.attack)) * 0.9 : 1.35 + Math.sin(t.phase * 0.5 + 1) * 0.12;
    for (const p of this.parts) {
      let rx = 0;
      let rz = 0;
      if (p.kind === 'legL') rx = swing;
      else if (p.kind === 'legR') rx = -swing;
      else if (p.kind === 'armL') {
        rx = reach + swing * 0.2;
        rz = 0.08;
      } else if (p.kind === 'armR') {
        rx = reach - swing * 0.2 - (t.kind === 1 ? 0.9 : 0);
        rz = -0.08;
      } else if (p.kind === 'torso') rx = -0.18 - (attacking ? Math.max(0, Math.sin(t.attack)) * 0.15 : 0);
      else if (p.kind === 'head') rz = Math.sin(t.phase * 0.7) * 0.18 + (t.kind === 2 ? 0.35 : 0);
      this.e.set(rx, 0, rz, 'XYZ');
      this.q.setFromEuler(this.e);
      this.local.compose(p.pivot, this.q, this.one);
      this.tmp.makeTranslation(p.offset.x, p.offset.y, p.offset.z);
      this.local.multiply(this.tmp);
      this.tmp.multiplyMatrices(this.base, this.local);
      p.mesh.setMatrixAt(n, this.tmp);
      if (p.kind !== 'eyes') {
        const pal = p.kind === 'head' || p.kind === 'armL' || p.kind === 'armR' ? SKIN : CLOTH;
        this.color.copy(pal[t.kind % 4]!);
        if (t.flash > 0) this.color.lerp(FLASH, 0.7);
        else if (dead) this.color.multiplyScalar(0.55);
        p.mesh.setColorAt(n, this.color);
      }
    }
  }

  end(): number {
    for (const p of this.parts) {
      p.mesh.count = this.n;
      p.mesh.instanceMatrix.needsUpdate = true;
      if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true;
    }
    return this.n;
  }

  dispose(scene: Scene): void {
    const mats = new Set<Material>();
    for (const p of this.parts) {
      scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      mats.add(p.mesh.material as Material);
      p.mesh.dispose();
    }
    for (const m of mats) m.dispose();
    this.parts.length = 0;
  }
}
