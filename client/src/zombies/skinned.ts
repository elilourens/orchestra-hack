import { AnimationMixer, Color, Group, LoopOnce, MeshLambertMaterial, Sphere, Vector3, type AnimationAction, type Frustum, type Material, type Mesh, type Object3D, type Scene, type SkinnedMesh } from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { ZOMBIE_CORPSE_MS, ZOMBIE_STATE_ATTACK } from '@oh/shared';
import { CLIP_NAMES, type ClipName, type ZombieAsset } from './asset.ts';
import type { Tracked } from './tracked.ts';
import { ZOMBIE_LOOK, kindScale, kindTint } from './look.ts';

interface Slot {
  root: Group;
  mixer: AnimationMixer;
  actions: Record<ClipName, AnimationAction>;
  hit: AnimationAction;
  mat: MeshLambertMaterial;
  body: SkinnedMesh | null;
  mid: SkinnedMesh | null;
  useMid: boolean;
  eyes: Object3D | null;
  owner: string;
  current: ClipName | null;
  acc: number;
  attached: boolean;
}

const WALK_REF = 1.35;
const RUN_REF = 3.3;
const RUN_SERVER_SPEED = 2.55;
const IDLE_SPEED = 0.3;
const FADE = 0.22;
const DEATH_FADE = 0.12;
const MID_DIST = 11;
const MID_HYSTERESIS = 1.5;
const FLASH_MIX = 0.45;

export class SkinnedPool {
  readonly capacity: number;
  private readonly slots: Slot[] = [];
  private readonly freeSlots: number[] = [];
  private readonly group = new Group();
  private readonly sphere = new Sphere();
  private readonly tint = new Color();
  private readonly flashColor = new Color(ZOMBIE_LOOK.flash);
  private readonly baseEmissive = new Color(ZOMBIE_LOOK.emissive);
  private readonly center = new Vector3();

  constructor(
    scene: Scene,
    asset: ZombieAsset,
    capacity: number,
    eyeMaterial: Material,
  ) {
    this.capacity = capacity;
    this.group.name = 'zombie-skinned';
    scene.add(this.group);
    for (let i = 0; i < capacity; i++) {
      const model = cloneSkinned(asset.template);
      const root = new Group();
      root.name = `zombie-slot-${i}`;
      root.add(model);
      const mat = new MeshLambertMaterial({ map: asset.atlas, color: 0xffffff, emissive: this.baseEmissive });
      let eyes: Object3D | null = null;
      let body: SkinnedMesh | null = null;
      let mid: SkinnedMesh | null = null;
      model.traverse(o => {
        if ((o.name === asset.bodyName || o.name === asset.midName) && (o as SkinnedMesh).isSkinnedMesh) {
          const m = o as SkinnedMesh;
          m.material = mat;
          m.frustumCulled = false;
          m.castShadow = false;
          m.receiveShadow = false;
          if (o.name === asset.bodyName) body = m;
          else mid = m;
        } else if (o.name === asset.eyesName && (o as Mesh).isMesh) {
          const m = o as Mesh;
          m.material = eyeMaterial;
          m.frustumCulled = false;
          m.renderOrder = 2;
          eyes = m;
        }
      });
      const mixer = new AnimationMixer(model);
      const actions = {} as Record<ClipName, AnimationAction>;
      for (const n of CLIP_NAMES) actions[n] = mixer.clipAction(asset.clips[n]);
      actions.death.setLoop(LoopOnce, 1);
      actions.death.clampWhenFinished = true;
      const hit = mixer.clipAction(asset.hitAdditive);
      hit.setLoop(LoopOnce, 1);
      hit.clampWhenFinished = false;
      const lodMid = mid as SkinnedMesh | null;
      if (lodMid) lodMid.visible = false;
      this.slots.push({ root, mixer, actions, hit, mat, body, mid: lodMid, useMid: false, eyes, owner: '', current: null, acc: 0, attached: false });
      this.freeSlots.push(capacity - 1 - i);
    }
  }

  get available(): number {
    return this.freeSlots.length;
  }

  acquire(): number {
    const i = this.freeSlots.pop();
    return i === undefined ? -1 : i;
  }

  release(i: number): void {
    const s = this.slots[i];
    if (!s) return;
    s.mixer.stopAllAction();
    s.current = null;
    s.owner = '';
    s.acc = 0;
    if (s.attached) {
      this.group.remove(s.root);
      s.attached = false;
    }
    this.freeSlots.push(i);
  }

  private desired(t: Tracked): ClipName {
    if (t.dead) return 'death';
    if (t.state === ZOMBIE_STATE_ATTACK) return 'attack';
    if (t.speed < IDLE_SPEED) return 'idle';
    return t.serverSpeed >= RUN_SERVER_SPEED || t.speed > RUN_REF * 0.85 ? 'run' : 'walk';
  }

  private timeScale(clip: ClipName, t: Tracked): number {
    if (clip === 'walk') return Math.min(1.8, Math.max(0.7, t.speed / WALK_REF));
    if (clip === 'run') return Math.min(1.45, Math.max(0.75, t.speed / RUN_REF));
    if (clip === 'attack') return 0.85;
    return 1;
  }

  drive(t: Tracked, dt: number, now: number, frame: number, frustum: Frustum | null): boolean {
    const s = this.slots[t.slot];
    if (!s) return false;
    if (!s.attached) {
      this.group.add(s.root);
      s.attached = true;
    }
    const sink = t.dead ? Math.max(0, (now - t.deadAtMs - ZOMBIE_CORPSE_MS * 0.55) / (ZOMBIE_CORPSE_MS * 0.45)) * 0.5 : 0;
    s.root.position.set(t.x, t.y - sink, t.z);
    s.root.rotation.set(0, t.yaw, 0);
    s.root.scale.setScalar(kindScale(t.kind));
    const want = this.desired(t);
    if (s.owner !== t.id) {
      s.mixer.stopAllAction();
      s.owner = t.id;
      s.acc = 0;
      const a = s.actions[want];
      a.reset();
      a.setEffectiveWeight(1);
      a.setEffectiveTimeScale(this.timeScale(want, t));
      if (want === 'death') a.time = Math.min(a.getClip().duration, Math.max(0, (now - t.deadAtMs) / 1000));
      else a.time = ((t.phase * 0.31) % 1) * a.getClip().duration;
      a.play();
      s.current = want;
      s.mixer.update(0);
    } else if (want !== s.current) {
      const next = s.actions[want];
      const prev = s.current ? s.actions[s.current] : null;
      next.reset();
      next.setEffectiveTimeScale(this.timeScale(want, t));
      next.setEffectiveWeight(1);
      next.play();
      if (prev) prev.crossFadeTo(next, want === 'death' ? DEATH_FADE : FADE, false);
      s.current = want;
    } else if (s.current) {
      s.actions[s.current].setEffectiveTimeScale(this.timeScale(s.current, t));
    }
    if (t.hitPending && !t.dead) {
      s.hit.reset();
      s.hit.setEffectiveWeight(0.9);
      s.hit.play();
    }
    this.tint.copy(kindTint(t.kind));
    if (t.dead) this.tint.multiplyScalar(ZOMBIE_LOOK.deadDim);
    s.mat.color.copy(this.tint);
    if (t.flash > 0) s.mat.emissive.copy(this.baseEmissive).lerp(this.flashColor, FLASH_MIX * Math.min(1, t.flash / 0.12));
    else s.mat.emissive.copy(this.baseEmissive);
    if (s.mid && s.body) {
      const useMid = s.useMid ? t.dist > MID_DIST - MID_HYSTERESIS : t.dist > MID_DIST + MID_HYSTERESIS;
      if (useMid !== s.useMid) {
        s.useMid = useMid;
        s.mid.visible = useMid;
        s.body.visible = !useMid;
      }
    }
    if (s.eyes) s.eyes.visible = !t.dead || now - t.deadAtMs < 260;
    let inView = true;
    if (frustum) {
      this.center.set(t.x, t.y + 0.95, t.z);
      this.sphere.set(this.center, 1.45);
      inView = frustum.intersectsSphere(this.sphere);
    }
    s.root.visible = inView;
    const every = !inView ? 4 : t.dist < 10 ? 1 : t.dist < 18 ? 2 : 3;
    s.acc += dt;
    if ((frame + t.slot) % every === 0) {
      s.mixer.update(s.acc);
      s.acc = 0;
    }
    return inView;
  }

  dispose(scene: Scene): void {
    for (const s of this.slots) {
      s.mixer.stopAllAction();
      s.mixer.uncacheRoot(s.root.children[0]!);
      s.mat.dispose();
    }
    this.slots.length = 0;
    this.freeSlots.length = 0;
    scene.remove(this.group);
  }
}
