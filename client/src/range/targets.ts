import { BoxGeometry, CapsuleGeometry, Color, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, type Camera } from 'three';
import { BODY_RADIUS, HEAD_RADIUS, ZOMBIE_TIERS, headCenterY } from '@oh/shared';
import type { TargetPose } from './ballistics.ts';

export type TargetKind = 'static' | 'rail' | 'zombie';
export type ZombieTier = (typeof ZOMBIE_TIERS)[number]['id'];

export interface TargetSpec {
  id: string;
  kind: TargetKind;
  label: string;
  x: number;
  z: number;
  hp: number;
  railAmp?: number;
  railSpeed?: number;
}

export interface KillRecord {
  ttk: number;
  shots: number;
  damage: number;
  dist: number;
  at: number;
}

const ZOMBIE_SPEED: Record<ZombieTier, number> = { walker: 1.3, brute: 1.05, tank: 0.8 };
const RESPAWN_S = 1.2;
const REACH = 1.6;

const bodyTop = headCenterY(false) - HEAD_RADIUS - BODY_RADIUS * 0.5;

function material(color: number, emissive = 0x000000): MeshStandardMaterial {
  return new MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05, emissive });
}

export class Target {
  readonly id: string;
  readonly kind: TargetKind;
  readonly label: string;
  readonly group = new Group();
  readonly pose: TargetPose;
  maxHp: number;
  hp: number;
  alive = true;
  enabled = true;
  tier: ZombieTier = 'brute';
  private respawnIn = 0;
  private readonly baseX: number;
  private readonly baseZ: number;
  private readonly railAmp: number;
  private readonly railSpeed: number;
  private phase = 0;
  private flashT = 0;
  private walk = 0;
  private readonly bodyMat: MeshStandardMaterial;
  private readonly headMat: MeshStandardMaterial;
  private readonly hpFill: Mesh;
  private readonly hpBar = new Group();
  private readonly figure = new Group();
  private readonly baseBody: Color;
  private readonly baseHead: Color;
  reached = 0;
  engageStart: number | null = null;
  engageShots = 0;
  engageDamage = 0;
  lastHitAt = 0;
  lastKill: KillRecord | null = null;
  kills = 0;

  constructor(spec: TargetSpec) {
    this.id = spec.id;
    this.kind = spec.kind;
    this.label = spec.label;
    this.maxHp = spec.hp;
    this.hp = spec.hp;
    this.baseX = spec.x;
    this.baseZ = spec.z;
    this.railAmp = spec.railAmp ?? 0;
    this.railSpeed = spec.railSpeed ?? 0;
    this.pose = { id: spec.id, x: spec.x, y: 0, z: spec.z, crouch: false };
    const zombie = spec.kind === 'zombie';
    this.bodyMat = material(zombie ? 0x55634a : 0xa88c62);
    this.headMat = material(zombie ? 0x7d8a63 : 0xb8402e, zombie ? 0x101a08 : 0x2a0805);
    this.baseBody = this.bodyMat.color.clone();
    this.baseHead = this.headMat.color.clone();
    const body = new Mesh(new CapsuleGeometry(BODY_RADIUS, bodyTop - BODY_RADIUS, 4, 12), this.bodyMat);
    body.position.y = (BODY_RADIUS + bodyTop) / 2;
    const head = new Mesh(new SphereGeometry(HEAD_RADIUS, 16, 12), this.headMat);
    head.position.y = headCenterY(false);
    this.figure.add(body, head);
    if (zombie) {
      const armMat = material(0x4a5640);
      for (const side of [-1, 1]) {
        const arm = new Mesh(new BoxGeometry(0.1, 0.1, 0.62), armMat);
        arm.position.set(side * 0.27, 1.22, -0.3);
        this.figure.add(arm);
      }
    } else {
      const ring = new Mesh(new CylinderGeometry(HEAD_RADIUS * 0.55, HEAD_RADIUS * 0.55, 0.01, 16), material(0xf2e6c8, 0x403020));
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, headCenterY(false), HEAD_RADIUS * 0.98);
      this.figure.add(ring);
      const pole = new Mesh(new CylinderGeometry(0.035, 0.035, 0.34, 8), material(0x3a3a40));
      pole.position.y = 0.17;
      this.group.add(pole);
    }
    this.group.add(this.figure);
    const bg = new Mesh(new BoxGeometry(0.62, 0.06, 0.01), new MeshStandardMaterial({ color: 0x1a1414, emissive: 0x050303 }));
    this.hpFill = new Mesh(new BoxGeometry(0.6, 0.045, 0.012), new MeshStandardMaterial({ color: 0x40c060, emissive: 0x206030 }));
    this.hpBar.add(bg, this.hpFill);
    this.hpBar.position.y = headCenterY(false) + 0.38;
    this.group.add(this.hpBar);
    this.group.position.set(spec.x, 0, spec.z);
    this.group.traverse(o => {
      o.userData.targetId = spec.id;
    });
  }

  setTier(tier: ZombieTier): void {
    this.tier = tier;
    const t = ZOMBIE_TIERS.find(z => z.id === tier) ?? ZOMBIE_TIERS[1];
    this.maxHp = t.hp;
    this.reset();
  }

  reset(): void {
    this.hp = this.maxHp;
    this.alive = true;
    this.respawnIn = 0;
    this.figure.rotation.set(0, 0, 0);
    this.figure.position.set(0, 0, 0);
    this.engageStart = null;
    this.engageShots = 0;
    this.engageDamage = 0;
    if (this.kind === 'zombie') {
      this.pose.x = this.baseX;
      this.pose.z = this.baseZ;
    }
    if (this.kind === 'rail') this.phase = 0;
  }

  hit(damage: number, head: boolean, shotTime: number, now: number, dist: number): boolean {
    if (!this.alive) return false;
    if (this.engageStart === null) {
      this.engageStart = shotTime;
      this.engageShots = 1;
      this.engageDamage = 0;
    }
    this.engageDamage += damage;
    this.lastHitAt = now;
    this.hp = Math.max(0, Math.round((this.hp - damage) * 10) / 10);
    this.flashT = 0.12;
    this.headMat.emissive.setHex(head ? 0xff6040 : 0x2a0805);
    if (this.hp <= 0) {
      this.alive = false;
      this.kills++;
      this.lastKill = { ttk: Math.max(0, now - this.engageStart) / 1000, shots: this.engageShots, damage: this.engageDamage, dist, at: now };
      this.engageStart = null;
      this.respawnIn = RESPAWN_S;
      return true;
    }
    return false;
  }

  countShot(): void {
    if (this.engageStart !== null) this.engageShots++;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.group.visible = on;
    this.reset();
  }

  update(dt: number, camera: Camera, player: { x: number; z: number }): void {
    if (!this.enabled) return;
    if (!this.alive) {
      this.figure.rotation.x = Math.max(-Math.PI / 2, this.figure.rotation.x - dt * 6);
      this.respawnIn -= dt;
      if (this.respawnIn <= 0) this.reset();
    } else if (this.kind === 'rail' && this.railAmp > 0) {
      this.phase += (this.railSpeed / this.railAmp) * dt;
      this.pose.x = this.baseX + Math.sin(this.phase) * this.railAmp;
    } else if (this.kind === 'zombie') {
      const dx = player.x - this.pose.x;
      const dz = player.z - this.pose.z;
      const d = Math.hypot(dx, dz);
      if (d < REACH) {
        this.reached++;
        this.reset();
      } else {
        const v = ZOMBIE_SPEED[this.tier] * dt;
        this.pose.x += (dx / d) * v;
        this.pose.z += (dz / d) * v;
        this.group.rotation.y = Math.atan2(-dx, -dz);
        this.walk += dt * 5;
        this.figure.rotation.z = Math.sin(this.walk) * 0.06;
        this.figure.position.y = Math.abs(Math.sin(this.walk)) * 0.03;
      }
    }
    this.group.position.set(this.pose.x, this.pose.y, this.pose.z);
    if (this.flashT > 0) {
      this.flashT -= dt;
      const k = Math.max(0, this.flashT / 0.12);
      this.bodyMat.color.copy(this.baseBody).lerp(new Color(1, 1, 1), k * 0.6);
      this.headMat.color.copy(this.baseHead).lerp(new Color(1, 1, 1), k * 0.6);
    }
    const f = this.maxHp > 0 ? this.hp / this.maxHp : 0;
    this.hpFill.scale.x = Math.max(0.001, f);
    this.hpFill.position.x = -0.3 * (1 - f);
    this.hpBar.visible = this.alive;
    this.hpBar.quaternion.copy(this.group.quaternion).invert().multiply(camera.quaternion);
  }

  dispose(): void {
    this.group.traverse(o => {
      const m = o as Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (m.material as MeshStandardMaterial).dispose();
      }
    });
  }
}
