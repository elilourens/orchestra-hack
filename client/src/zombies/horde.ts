import {
  BoxGeometry,
  Color,
  DynamicDrawUsage,
  Euler,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
  type Scene,
} from 'three';
import { INTERP_DELAY_MS, ZOMBIE_CORPSE_MS, ZOMBIE_STATE_ATTACK, ZOMBIE_STATE_DEAD } from '@oh/shared';
import type { Snapshot } from '../net/interp.ts';
import type { ZombieView } from '../net/net.ts';

export const HORDE_CAPACITY = 96;
export const ZOMBIE_INTERP_MS = INTERP_DELAY_MS;

interface Part {
  mesh: InstancedMesh;
  pivot: Vector3;
  offset: Vector3;
  kind: 'torso' | 'head' | 'armL' | 'armR' | 'legL' | 'legR' | 'eyes';
}

const SKIN = [0x6f7d5c, 0x7d8466, 0x5e6b58, 0x8a8a70].map(c => new Color(c));
const CLOTH = [0x3b2f2a, 0x2c3340, 0x4a2426, 0x34382c].map(c => new Color(c));
const FLASH = new Color(0xffe0d0);

interface Anim {
  phase: number;
  flash: number;
  lastX: number;
  lastZ: number;
  attack: number;
}

export class Horde {
  private readonly parts: Part[] = [];
  private readonly anim = new Map<string, Anim>();
  private readonly snap: Snapshot = { t: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, flags: 0 };
  private readonly base = new Matrix4();
  private readonly local = new Matrix4();
  private readonly tmp = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly one = new Vector3(1, 1, 1);
  private readonly v = new Vector3();
  private readonly color = new Color();
  visible = 0;
  readonly positions: { id: string; x: number; y: number; z: number; dead: boolean }[] = [];

  constructor(scene: Scene) {
    const skin = new MeshLambertMaterial({ color: 0xffffff, emissive: 0x2b3a24 });
    const cloth = new MeshLambertMaterial({ color: 0xffffff, emissive: 0x1c1814 });
    const eyes = new MeshBasicMaterial({ color: 0xff3a1a, fog: false });
    const add = (geo: BufferGeometry, mat: Material, kind: Part['kind'], pivot: [number, number, number], offset: [number, number, number]) => {
      const mesh = new InstancedMesh(geo, mat, HORDE_CAPACITY);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.name = `zombie-${kind}`;
      if (kind !== 'eyes') {
        for (let i = 0; i < HORDE_CAPACITY; i++) mesh.setColorAt(i, (mat === skin ? SKIN : CLOTH)[i % 4]!);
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

  flash(id: string): void {
    const a = this.anim.get(id);
    if (a) a.flash = 0.12;
  }

  update(zombies: readonly ZombieView[], serverNow: number, dt: number): void {
    const tRender = serverNow - ZOMBIE_INTERP_MS;
    const now = performance.now();
    let n = 0;
    this.positions.length = 0;
    const seen = new Set<string>();
    for (const z of zombies) {
      if (n >= HORDE_CAPACITY) break;
      const dead = z.state === ZOMBIE_STATE_DEAD;
      const s = this.snap;
      if (!z.buf.sample(tRender, s, 150)) {
        s.x = z.x;
        s.y = z.y;
        s.z = z.z;
        s.yaw = 0;
      }
      seen.add(z.id);
      let a = this.anim.get(z.id);
      if (!a) {
        a = { phase: (Number(z.id) % 17) * 0.37, flash: 0, lastX: s.x, lastZ: s.z, attack: 0 };
        this.anim.set(z.id, a);
      }
      const moved = Math.hypot(s.x - a.lastX, s.z - a.lastZ);
      a.lastX = s.x;
      a.lastZ = s.z;
      a.phase += Math.min(moved, 0.5) * 3.2 + dt * 0.6;
      const attacking = !dead && z.state === ZOMBIE_STATE_ATTACK;
      a.attack = attacking ? (a.attack + dt * 6.5) % (Math.PI * 2) : 0;
      a.flash = Math.max(0, a.flash - dt);
      const deadK = dead ? Math.min(1, (now - z.deadAtMs) / 450) : 0;
      const sink = dead ? Math.max(0, (now - z.deadAtMs - ZOMBIE_CORPSE_MS * 0.55) / (ZOMBIE_CORPSE_MS * 0.45)) * 0.5 : 0;
      this.positions.push({ id: z.id, x: s.x, y: s.y, z: s.z, dead });
      this.e.set(-deadK * Math.PI * 0.48, s.yaw, Math.sin(a.phase * 0.5) * 0.06, 'YXZ');
      this.q.setFromEuler(this.e);
      this.base.compose(this.v.set(s.x, s.y - sink, s.z), this.q, this.one);
      const swing = Math.sin(a.phase) * 0.55 * (dead ? 0 : 1);
      const reach = attacking ? 1.1 + Math.max(0, Math.sin(a.attack)) * 0.9 : 1.35 + Math.sin(a.phase * 0.5 + 1) * 0.12;
      for (const p of this.parts) {
        let rx = 0;
        let rz = 0;
        if (p.kind === 'legL') rx = swing;
        else if (p.kind === 'legR') rx = -swing;
        else if (p.kind === 'armL') {
          rx = reach + swing * 0.2;
          rz = 0.08;
        } else if (p.kind === 'armR') {
          rx = reach - swing * 0.2 - (z.kind === 1 ? 0.9 : 0);
          rz = -0.08;
        } else if (p.kind === 'torso') rx = -0.18 - (attacking ? Math.max(0, Math.sin(a.attack)) * 0.15 : 0);
        else if (p.kind === 'head') rz = Math.sin(a.phase * 0.7) * 0.18 + (z.kind === 2 ? 0.35 : 0);
        this.e.set(rx, 0, rz, 'XYZ');
        this.q.setFromEuler(this.e);
        this.local.compose(p.pivot, this.q, this.one);
        this.tmp.makeTranslation(p.offset.x, p.offset.y, p.offset.z);
        this.local.multiply(this.tmp);
        this.tmp.multiplyMatrices(this.base, this.local);
        p.mesh.setMatrixAt(n, this.tmp);
        if (p.kind !== 'eyes') {
          const pal = p.kind === 'head' || p.kind === 'armL' || p.kind === 'armR' ? SKIN : CLOTH;
          this.color.copy(pal[z.kind % 4]!);
          if (a.flash > 0) this.color.lerp(FLASH, 0.7);
          else if (dead) this.color.multiplyScalar(0.55);
          p.mesh.setColorAt(n, this.color);
        }
      }
      n++;
    }
    for (const id of this.anim.keys()) if (!seen.has(id)) this.anim.delete(id);
    for (const p of this.parts) {
      p.mesh.count = n;
      p.mesh.instanceMatrix.needsUpdate = true;
      if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true;
    }
    this.visible = n;
  }

  dispose(scene: Scene): void {
    for (const p of this.parts) {
      scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mesh.dispose();
    }
    this.parts.length = 0;
  }
}
