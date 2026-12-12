import { Color, DynamicDrawUsage, Euler, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3, type Material, type Scene } from 'three';
import { ZOMBIE_CORPSE_MS } from '@oh/shared';
import type { ZombieAsset } from './asset.ts';
import type { Tracked } from './tracked.ts';
import { ZOMBIE_LOOK, kindScale, kindTint } from './look.ts';

export class FarHorde {
  readonly capacity: number;
  private readonly body: InstancedMesh;
  private readonly eyes: InstancedMesh;
  private readonly mat: MeshLambertMaterial;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly p = new Vector3();
  private readonly s = new Vector3();
  private readonly c = new Color();
  private readonly flash = new Color(ZOMBIE_LOOK.flash);
  private n = 0;
  private ne = 0;

  constructor(
    scene: Scene,
    asset: ZombieAsset,
    capacity: number,
    eyeMaterial: Material,
  ) {
    this.capacity = capacity;
    this.mat = new MeshLambertMaterial({ map: asset.atlas, color: 0xffffff, emissive: ZOMBIE_LOOK.emissive });
    this.body = new InstancedMesh(asset.farBody, this.mat, capacity);
    this.eyes = new InstancedMesh(asset.farEyes, eyeMaterial, capacity);
    for (const mesh of [this.body, this.eyes]) {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      scene.add(mesh);
    }
    this.body.name = 'zombie-far';
    this.eyes.name = 'zombie-far-eyes';
    for (let i = 0; i < capacity; i++) this.body.setColorAt(i, this.c.setRGB(1, 1, 1));
  }

  begin(): void {
    this.n = 0;
    this.ne = 0;
  }

  add(t: Tracked, now: number): void {
    if (this.n >= this.capacity) return;
    const dead = t.dead;
    const deadK = dead ? Math.min(1, (now - t.deadAtMs) / 450) : 0;
    const sink = dead ? Math.max(0, (now - t.deadAtMs - ZOMBIE_CORPSE_MS * 0.55) / (ZOMBIE_CORPSE_MS * 0.45)) * 0.5 : 0;
    const moving = !dead && t.speed > 0.3;
    const bob = moving ? Math.abs(Math.sin(t.phase)) * 0.045 : 0;
    this.e.set(-deadK * Math.PI * 0.47 + (moving ? 0.06 : 0), t.yaw + Math.sin(t.phase * 0.5) * 0.08, Math.sin(t.phase * 0.5) * 0.05, 'YXZ');
    this.q.setFromEuler(this.e);
    this.m.compose(this.p.set(t.x, t.y - sink + bob, t.z), this.q, this.s.setScalar(kindScale(t.kind)));
    this.body.setMatrixAt(this.n, this.m);
    this.c.copy(kindTint(t.kind));
    if (t.flash > 0) this.c.lerp(this.flash, 0.7);
    else if (dead) this.c.multiplyScalar(ZOMBIE_LOOK.deadDim);
    this.body.setColorAt(this.n, this.c);
    this.n++;
    if (!dead || now - t.deadAtMs < 260) this.eyes.setMatrixAt(this.ne++, this.m);
  }

  end(): number {
    this.body.count = this.n;
    this.eyes.count = this.ne;
    this.body.instanceMatrix.needsUpdate = true;
    this.eyes.instanceMatrix.needsUpdate = true;
    if (this.body.instanceColor) this.body.instanceColor.needsUpdate = true;
    return this.n;
  }

  dispose(scene: Scene): void {
    scene.remove(this.body);
    scene.remove(this.eyes);
    this.body.dispose();
    this.eyes.dispose();
    this.mat.dispose();
  }
}
