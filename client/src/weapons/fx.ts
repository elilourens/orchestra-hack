import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  MeshBasicMaterial,
  SphereGeometry,
  type Scene,
} from 'three';

const MAX_TRACERS = 48;
const MAX_IMPACTS = 64;
const MAX_PROJECTILES = 64;

export class Fx {
  private readonly tracerPos = new Float32Array(MAX_TRACERS * 6);
  private readonly tracerCol = new Float32Array(MAX_TRACERS * 6);
  private readonly tracerLife = new Float32Array(MAX_TRACERS);
  private readonly tracerGeo = new BufferGeometry();
  private readonly tracers: LineSegments;
  private tracerNext = 0;
  private readonly impacts: InstancedMesh;
  private readonly impactLife = new Float32Array(MAX_IMPACTS);
  private readonly impactPos = new Float32Array(MAX_IMPACTS * 3);
  private impactNext = 0;
  readonly projectiles: InstancedMesh;
  private readonly m = new Matrix4();

  constructor(scene: Scene) {
    this.tracerGeo.setAttribute('position', new BufferAttribute(this.tracerPos, 3).setUsage(DynamicDrawUsage));
    this.tracerGeo.setAttribute('color', new BufferAttribute(this.tracerCol, 3).setUsage(DynamicDrawUsage));
    this.tracers = new LineSegments(this.tracerGeo, new LineBasicMaterial({ vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, fog: false }));
    this.tracers.frustumCulled = false;
    scene.add(this.tracers);
    const impactMat = new MeshBasicMaterial({ color: new Color(1, 0.85, 0.5), transparent: true, opacity: 0.9, blending: AdditiveBlending, depthWrite: false });
    this.impacts = new InstancedMesh(new SphereGeometry(0.05, 6, 4), impactMat, MAX_IMPACTS);
    this.impacts.instanceMatrix.setUsage(DynamicDrawUsage);
    this.impacts.frustumCulled = false;
    this.impacts.count = MAX_IMPACTS;
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < MAX_IMPACTS; i++) this.impacts.setMatrixAt(i, this.m);
    scene.add(this.impacts);
    this.projectiles = new InstancedMesh(new SphereGeometry(0.12, 10, 8), new MeshBasicMaterial({ color: new Color(0.5, 0.85, 1.4) }), MAX_PROJECTILES);
    this.projectiles.instanceMatrix.setUsage(DynamicDrawUsage);
    this.projectiles.frustumCulled = false;
    this.projectiles.count = 0;
    scene.add(this.projectiles);
  }

  tracer(ox: number, oy: number, oz: number, ex: number, ey: number, ez: number, local: boolean): void {
    const i = this.tracerNext;
    this.tracerNext = (this.tracerNext + 1) % MAX_TRACERS;
    const p = i * 6;
    this.tracerPos[p] = ox;
    this.tracerPos[p + 1] = oy;
    this.tracerPos[p + 2] = oz;
    this.tracerPos[p + 3] = ex;
    this.tracerPos[p + 4] = ey;
    this.tracerPos[p + 5] = ez;
    this.tracerLife[i] = local ? 0.07 : 0.12;
  }

  impact(x: number, y: number, z: number): void {
    const i = this.impactNext;
    this.impactNext = (this.impactNext + 1) % MAX_IMPACTS;
    this.impactPos[i * 3] = x;
    this.impactPos[i * 3 + 1] = y;
    this.impactPos[i * 3 + 2] = z;
    this.impactLife[i] = 0.25;
  }

  setProjectile(i: number, x: number, y: number, z: number): void {
    this.m.makeTranslation(x, y, z);
    this.projectiles.setMatrixAt(i, this.m);
  }

  finishProjectiles(n: number): void {
    this.projectiles.count = Math.min(n, MAX_PROJECTILES);
    this.projectiles.instanceMatrix.needsUpdate = true;
  }

  get maxProjectiles(): number {
    return MAX_PROJECTILES;
  }

  update(dt: number): void {
    for (let i = 0; i < MAX_TRACERS; i++) {
      const l = Math.max(0, this.tracerLife[i]! - dt);
      this.tracerLife[i] = l;
      const k = Math.min(1, l * 10);
      const p = i * 6;
      this.tracerCol[p] = 1.0 * k;
      this.tracerCol[p + 1] = 0.85 * k;
      this.tracerCol[p + 2] = 0.5 * k;
      this.tracerCol[p + 3] = 0.6 * k;
      this.tracerCol[p + 4] = 0.4 * k;
      this.tracerCol[p + 5] = 0.2 * k;
    }
    (this.tracerGeo.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (this.tracerGeo.getAttribute('color') as BufferAttribute).needsUpdate = true;
    let any = false;
    for (let i = 0; i < MAX_IMPACTS; i++) {
      const l = this.impactLife[i]!;
      if (l <= 0) continue;
      const nl = Math.max(0, l - dt);
      this.impactLife[i] = nl;
      const s = nl > 0 ? 0.5 + nl * 4 : 0;
      this.m.makeScale(s, s, s);
      this.m.setPosition(this.impactPos[i * 3]!, this.impactPos[i * 3 + 1]!, this.impactPos[i * 3 + 2]!);
      this.impacts.setMatrixAt(i, this.m);
      any = true;
    }
    if (any) this.impacts.instanceMatrix.needsUpdate = true;
  }
}
