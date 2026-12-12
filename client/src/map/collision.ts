import { Box3, BufferGeometry, DoubleSide, Float32BufferAttribute, Line3, Matrix4, Ray, Vector3, type InstancedMesh, type Mesh } from 'three';
import { MeshBVH, type ExtendedTriangle } from 'three-mesh-bvh';
import type { CollisionWorld, MutV3 } from '../game/controller.ts';
import { SURF_METAL, SURF_STONE, classifySurface, surfaceNames, type SurfaceId, type WetZone } from '../vfx/surface.ts';

export interface RayHit {
  dist: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  surface: SurfaceId;
}

export function newRayHit(): RayHit {
  return { dist: -1, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, surface: SURF_STONE };
}

function surfaceOfMesh(mesh: Mesh): SurfaceId {
  const mat = mesh.material as { name?: string; metalness?: number } | { name?: string; metalness?: number }[] | undefined;
  const m = Array.isArray(mat) ? mat[0] : mat;
  const s = classifySurface(...surfaceNames(mesh.name, m?.name));
  if (s === SURF_STONE && m && (m.metalness ?? 0) > 0.35) return SURF_METAL;
  return s;
}

export class SoupBuilder {
  private chunks: Float32Array[] = [];
  private surfChunks: Uint8Array[] = [];
  private total = 0;
  surfaces: Uint8Array = new Uint8Array(0);
  private readonly v = new Vector3();
  private readonly m = new Matrix4();
  private readonly im = new Matrix4();

  addMesh(mesh: Mesh, surface: SurfaceId = surfaceOfMesh(mesh)): void {
    const g = mesh.geometry as BufferGeometry;
    const pos = g.getAttribute('position');
    if (!pos) return;
    const idx = g.getIndex();
    const cnt = idx ? idx.count : pos.count;
    const inst = (mesh as InstancedMesh).isInstancedMesh ? (mesh as InstancedMesh) : null;
    const copies = inst ? inst.count : 1;
    const out = new Float32Array(cnt * 3 * copies);
    let o = 0;
    for (let c = 0; c < copies; c++) {
      if (inst) {
        inst.getMatrixAt(c, this.im);
        this.m.multiplyMatrices(mesh.matrixWorld, this.im);
      } else {
        this.m.copy(mesh.matrixWorld);
      }
      for (let i = 0; i < cnt; i++) {
        this.v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(this.m);
        out[o++] = this.v.x;
        out[o++] = this.v.y;
        out[o++] = this.v.z;
      }
    }
    this.chunks.push(out);
    this.surfChunks.push(new Uint8Array(out.length / 9).fill(surface));
    this.total += out.length;
  }

  get triangles(): number {
    return this.total / 9;
  }

  build(): MeshBVH | null {
    if (this.total < 9) return null;
    const all = new Float32Array(this.total);
    let o = 0;
    for (const c of this.chunks) {
      all.set(c, o);
      o += c.length;
    }
    this.chunks = [];
    this.surfaces = new Uint8Array(this.total / 9);
    let so = 0;
    for (const c of this.surfChunks) {
      this.surfaces.set(c, so);
      so += c.length;
    }
    this.surfChunks = [];
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(all, 3));
    g.userData.surfaces = this.surfaces;
    return new MeshBVH(g);
  }
}

export class BvhWorld implements CollisionWorld {
  readonly bvh: MeshBVH;
  surfaces: Uint8Array | null = null;
  readonly wetZones: WetZone[] = [];
  private readonly seg = new Line3();
  private readonly box = new Box3();
  private readonly tp = new Vector3();
  private readonly cp = new Vector3();
  private readonly dir = new Vector3();
  private readonly ray = new Ray();

  constructor(bvh: MeshBVH, surfaces: Uint8Array | null = (bvh.geometry.userData.surfaces as Uint8Array | undefined) ?? null) {
    this.bvh = bvh;
    this.surfaces = surfaces;
  }

  raycastHit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number, out: RayHit): boolean {
    this.ray.origin.set(ox, oy, oz);
    this.ray.direction.set(dx, dy, dz);
    const hit = this.bvh.raycastFirst(this.ray, DoubleSide, 0, far);
    if (!hit) {
      out.dist = -1;
      return false;
    }
    out.dist = hit.distance;
    out.x = hit.point.x;
    out.y = hit.point.y;
    out.z = hit.point.z;
    const n = hit.face?.normal;
    if (n) {
      const flip = n.x * dx + n.y * dy + n.z * dz > 0 ? -1 : 1;
      out.nx = n.x * flip;
      out.ny = n.y * flip;
      out.nz = n.z * flip;
    } else {
      out.nx = -dx;
      out.ny = -dy;
      out.nz = -dz;
    }
    let surf: SurfaceId = SURF_STONE;
    const idx = this.bvh.geometry.index;
    if (this.surfaces && idx && hit.faceIndex !== undefined && hit.faceIndex !== null) {
      const tri = Math.floor(idx.getX(hit.faceIndex * 3) / 3);
      surf = (this.surfaces[tri] ?? SURF_STONE) as SurfaceId;
    }
    out.surface = surf;
    return true;
  }

  pushOut(p: MutV3, radius: number, bottom: number, top: number): void {
    const seg = this.seg;
    const box = this.box;
    for (let it = 0; it < 4; it++) {
      seg.start.set(p.x, p.y + bottom + radius, p.z);
      seg.end.set(p.x, p.y + Math.max(bottom + radius, top - radius), p.z);
      box.makeEmpty();
      box.expandByPoint(seg.start);
      box.expandByPoint(seg.end);
      box.min.addScalar(-radius);
      box.max.addScalar(radius);
      let moved = false;
      this.bvh.shapecast({
        intersectsBounds: b => b.intersectsBox(box),
        intersectsTriangle: (tri: ExtendedTriangle) => {
          const d = tri.closestPointToSegment(seg, this.tp, this.cp);
          if (d < radius) {
            this.dir.subVectors(this.cp, this.tp);
            this.dir.y = 0;
            const l = this.dir.length();
            if (l < 1e-5) return false;
            this.dir.multiplyScalar((radius - d) / l);
            seg.start.add(this.dir);
            seg.end.add(this.dir);
            moved = true;
          }
          return false;
        },
      });
      p.x = seg.start.x;
      p.z = seg.start.z;
      if (!moved) break;
    }
  }

  groundAt(x: number, y: number, z: number, probeUp: number): number | null {
    this.ray.origin.set(x, y + probeUp + 0.05, z);
    this.ray.direction.set(0, -1, 0);
    const hit = this.bvh.raycastFirst(this.ray, DoubleSide);
    return hit ? hit.point.y : null;
  }

  ceilingHit(x: number, y: number, z: number, height: number): boolean {
    this.ray.origin.set(x, y + 0.5, z);
    this.ray.direction.set(0, 1, 0);
    const hit = this.bvh.raycastFirst(this.ray, DoubleSide, 0, Math.max(0.01, height - 0.5 + 0.05));
    return !!hit;
  }

  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number): number {
    this.ray.origin.set(ox, oy, oz);
    this.ray.direction.set(dx, dy, dz);
    const hit = this.bvh.raycastFirst(this.ray, DoubleSide, 0, far);
    return hit ? hit.distance : -1;
  }
}

export class FlatWorld implements CollisionWorld {
  pushOut(): void {}

  groundAt(_x: number, y: number, _z: number, probeUp: number): number | null {
    return y + probeUp >= 0 ? 0 : null;
  }

  ceilingHit(): boolean {
    return false;
  }
}
