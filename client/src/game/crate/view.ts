import {
  Box3,
  Color,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  type PerspectiveCamera,
  Plane,
  PlaneGeometry,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector3,
} from 'three';
import {
  CRATE_MIN_ANIM_MS,
  CRATE_PHASE_FAILED,
  CRATE_PHASE_FORGING,
  CRATE_PHASE_READY,
  CRATE_PHASE_SUNK,
  CRATE_PHASE_TAKEN,
  CRATE_STAGE_LABEL,
  CRATE_TAKE_WINDOW_MS,
  type CrateSpot,
  WEAPON_CLASSES,
  type WeaponClass,
  isCrateStage,
} from '@oh/shared';
import { ForgeProgress } from '../../ui/components/forge-progress.ts';
import { disposeObject, loadWeaponGlb, proceduralWeapon } from '../../weapons/viewmodel.ts';
import { holoMaterial, ringMaterial } from './materials.ts';
import { CRATE_GLOW, CRATE_HOLO, type CrateModel, buildCrate } from './model.ts';
import { CRATE_STEP } from './overlay.ts';
import { TextSprite } from './text.ts';

export interface CrateRowView {
  id: bigint;
  matchId: number;
  crateIdx: number;
  opener: string;
  seed: number;
  phase: number;
  stage: string;
  etaMs: number;
  stageAtMs: number;
  prompt: string;
  conceptUrl: string;
  source: string;
  weaponId: bigint;
  cost: number;
  startedAtMs: number;
  readyAtMs: number;
  expiresAtMs: number;
  endedAtMs: number;
}

export type CrateMode = 'idle' | 'forging' | 'materializing' | 'ready' | 'taken' | 'sunk' | 'failed';

export interface CrateFrame {
  now: number;
  perf: number;
  dt: number;
  camera: PerspectiveCamera;
  localId: string;
  base: string;
  weapon(id: bigint): { glbUrl: string; name: string; weaponClass: WeaponClass } | undefined;
}

const HOLO_Y = 1.55;
const END_LINGER_MS = 2600;
const REVEAL_MS = 900;
const FIT = 0.95;
const READY_COLOR = new Color(0x66ffd9);
const LATE_COLOR = new Color(0xff5a3c);
const FAIL_COLOR = new Color(0xff2a1a);
const GLOW_COLOR = new Color(CRATE_GLOW);

function fitInto(obj: Object3D, size: number): Group {
  const pivot = new Group();
  obj.updateMatrixWorld(true);
  const box = new Box3().setFromObject(obj);
  const dim = box.getSize(new Vector3());
  const l = Math.max(dim.x, dim.y, dim.z, 1e-3);
  obj.scale.multiplyScalar(size / l);
  obj.updateMatrixWorld(true);
  const c = new Box3().setFromObject(obj).getCenter(new Vector3());
  obj.position.sub(c);
  pivot.add(obj);
  return pivot;
}

function holoize(obj: Object3D, mat: Material): Material[] {
  const old: Material[] = [];
  obj.traverse(o => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    old.push(...mats);
    m.material = mat;
    m.castShadow = false;
  });
  return old;
}

function clipMaterials(obj: Object3D, plane: Plane): Material[] {
  const made: Material[] = [];
  obj.traverse(o => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const swap = (src: Material): Material => {
      const c = src.clone();
      c.clippingPlanes = [plane];
      made.push(c);
      return c;
    };
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
  });
  return made;
}

function easeOut(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 1 - (1 - x) * (1 - x) * (1 - x);
}

export class CrateView {
  readonly idx: number;
  readonly spot: CrateSpot;
  readonly model: CrateModel;
  readonly group: Group;
  readonly progress: ForgeProgress;
  readonly stageText: TextSprite;
  readonly promptText: TextSprite;
  readonly stagesSeen = new Map<string, string[]>();
  row: CrateRowView | null = null;
  mode: CrateMode = 'idle';
  onReveal: ((row: CrateRowView) => void) | null = null;
  private readonly holoRoot = new Group();
  private readonly spin = new Group();
  private readonly placeholders: Group[] = [];
  private readonly holoMat = holoMaterial(CRATE_HOLO);
  private readonly revealMat = holoMaterial(CRATE_HOLO);
  private readonly ring: Mesh;
  private readonly ringMat = ringMaterial(CRATE_GLOW);
  private readonly panel: Group;
  private readonly panelMat: MeshBasicMaterial;
  private readonly frameMat: MeshBasicMaterial;
  private readonly clip = new Plane(new Vector3(0, -1, 0), 1e4);
  private readonly tmp = new Vector3();
  private readonly textures = new TextureLoader();
  private real: { key: string; pivot: Group; holo: Group; made: Material[] } | null = null;
  private realWant = '';
  private conceptWant = '';
  private conceptTex: Texture | null = null;
  private lid = 0;
  private beam = 0;
  private ringA = 0;
  private panelA = 0;
  private cycle = 0;
  private shown = -1;
  private time = 0;
  private progressUse = -1n;
  private lastStage = '';
  private revealUse = -1n;
  private revealStart = -1;
  private exitUse = -1n;
  private exitStart = -1;

  constructor(idx: number, spot: CrateSpot) {
    this.idx = idx;
    this.spot = spot;
    this.model = buildCrate();
    this.group = this.model.root;
    this.group.position.set(spot.pos[0], spot.pos[1], spot.pos[2]);
    this.group.rotation.y = spot.yaw;
    this.group.name = `forge-crate-${idx}`;
    this.progress = new ForgeProgress({ testid: `crate-ring-${idx}`, compact: true });
    this.holoRoot.position.set(0, HOLO_Y, 0);
    this.holoRoot.add(this.spin);
    this.group.add(this.holoRoot);
    for (const cls of WEAPON_CLASSES) {
      const g = proceduralWeapon(cls);
      for (const m of holoize(g, this.holoMat)) m.dispose();
      const p = fitInto(g, FIT);
      p.visible = false;
      this.placeholders.push(p);
      this.spin.add(p);
    }
    this.ring = new Mesh(new PlaneGeometry(1.5, 1.5), this.ringMat);
    this.ring.renderOrder = 6;
    this.ring.visible = false;
    this.ring.position.set(spot.pos[0], spot.pos[1] + HOLO_Y, spot.pos[2]);
    this.stageText = new TextSprite({ color: '#ffd8b0', glow: '#ff7a1a', size: 54, maxLines: 1, worldHeight: 0.24 });
    this.stageText.sprite.position.set(spot.pos[0], spot.pos[1] + 2.42, spot.pos[2]);
    this.promptText = new TextSprite({ color: '#dffdf6', glow: '#2fffd0', size: 46, maxLines: 3, worldHeight: 0.58 }, 1280);
    this.promptText.sprite.position.set(spot.pos[0], spot.pos[1] + 2.9, spot.pos[2]);
    this.panel = new Group();
    this.panelMat = new MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, toneMapped: false, fog: false });
    this.frameMat = new MeshBasicMaterial({ color: CRATE_HOLO, transparent: true, opacity: 0, depthWrite: false, toneMapped: false, fog: false });
    const frame = new Mesh(new PlaneGeometry(0.98, 0.98), this.frameMat);
    frame.position.z = -0.005;
    this.panel.add(frame, new Mesh(new PlaneGeometry(0.9, 0.9), this.panelMat));
    this.panel.visible = false;
    const side = new Vector3(1.25, 0, 0).applyAxisAngle(new Vector3(0, 1, 0), spot.yaw);
    this.panel.position.set(spot.pos[0] + side.x, spot.pos[1] + 1.65, spot.pos[2] + side.z);
  }

  get scene(): Object3D[] {
    return [this.group, this.ring, this.stageText.sprite, this.promptText.sprite, this.panel];
  }

  get ringFraction(): number {
    return this.ringMat.uniforms.uProgress!.value as number;
  }

  private modeOf(r: CrateRowView | null, now: number): CrateMode {
    if (!r) return 'idle';
    if (r.phase === CRATE_PHASE_FORGING) return 'forging';
    if (r.phase === CRATE_PHASE_READY) return now < r.readyAtMs || !this.real || this.real.key !== this.keyOf(r) ? 'materializing' : 'ready';
    if (now - r.endedAtMs > END_LINGER_MS) return 'idle';
    if (r.phase === CRATE_PHASE_TAKEN) return 'taken';
    if (r.phase === CRATE_PHASE_SUNK) return 'sunk';
    if (r.phase === CRATE_PHASE_FAILED) return 'failed';
    return 'idle';
  }

  private keyOf(r: CrateRowView): string {
    return `${r.id}:${r.weaponId}`;
  }

  private trackStage(r: CrateRowView | null, now: number): void {
    if (!r) return;
    if (r.id !== this.progressUse) {
      this.progressUse = r.id;
      this.lastStage = '';
      this.progress.reset();
      if (r.phase === CRATE_PHASE_FORGING || r.phase === CRATE_PHASE_READY) this.progress.start();
    }
    if (r.stage !== this.lastStage && isCrateStage(r.stage)) {
      this.lastStage = r.stage;
      this.noteStage(r.id, r.stage);
      const step = CRATE_STEP[r.stage];
      if (step && step !== 'done') this.progress.setStep(step);
    }
    if (r.phase === CRATE_PHASE_READY && now >= r.readyAtMs && this.progress.status === 'running') this.progress.finish();
    if (r.phase === CRATE_PHASE_FAILED && this.progress.status === 'running') this.progress.fail();
  }

  noteStage(id: bigint, stage: string): void {
    const k = id.toString();
    const list = this.stagesSeen.get(k) ?? [];
    if (!list.includes(stage)) list.push(stage);
    this.stagesSeen.set(k, list);
    if (this.stagesSeen.size > 8) this.stagesSeen.delete(this.stagesSeen.keys().next().value as string);
  }

  private ensureReal(r: CrateRowView, f: CrateFrame): void {
    if (r.weaponId === 0n) return;
    const key = this.keyOf(r);
    if (this.real?.key === key || this.realWant === key) return;
    const w = f.weapon(r.weaponId);
    if (!w) return;
    this.realWant = key;
    const mount = (src: Object3D | null) => {
      if (this.realWant !== key) return;
      this.dropReal();
      const obj = src ? src.clone(true) : proceduralWeapon(w.weaponClass);
      const pivot = fitInto(obj, FIT);
      const made = clipMaterials(pivot, this.clip);
      const holo = pivot.clone(true);
      holoize(holo, this.revealMat);
      pivot.visible = false;
      holo.visible = false;
      this.spin.add(pivot, holo);
      this.real = { key, pivot, holo, made };
    };
    if (!w.glbUrl) {
      mount(null);
      return;
    }
    const url = /^https?:/.test(w.glbUrl) ? w.glbUrl : `${f.base}${w.glbUrl}`;
    loadWeaponGlb(url).then(mount, () => mount(null));
  }

  private dropReal(): void {
    if (!this.real) return;
    this.spin.remove(this.real.pivot, this.real.holo);
    for (const m of this.real.made) m.dispose();
    this.real = null;
  }

  private ensureConcept(url: string, base: string): void {
    if (url === this.conceptWant) return;
    this.conceptWant = url;
    if (!url) return;
    this.textures.load(
      `${base}${url}`,
      tex => {
        if (this.conceptWant !== url) {
          tex.dispose();
          return;
        }
        tex.colorSpace = SRGBColorSpace;
        this.conceptTex?.dispose();
        this.conceptTex = tex;
        this.panelMat.map = tex;
        this.panelMat.needsUpdate = true;
      },
      undefined,
      () => undefined,
    );
  }

  update(r: CrateRowView | null, f: CrateFrame): void {
    this.row = r;
    const dt = f.dt;
    this.time += dt;
    this.trackStage(r, f.now);
    if (r && r.weaponId !== 0n && r.phase !== CRATE_PHASE_FORGING && r.phase !== CRATE_PHASE_FAILED) this.ensureReal(r, f);
    const mode = this.modeOf(r, f.now);
    this.mode = mode;
    const active = mode === 'forging' || mode === 'materializing' || mode === 'ready';
    const k = Math.min(1, dt * 6);
    this.lid += ((active ? 1 : 0) - this.lid) * k;
    this.model.lid.rotation.x = -1.95 * easeOut(this.lid);
    const beamTarget = mode === 'forging' ? 1 : mode === 'materializing' ? 1.5 : mode === 'ready' ? 0.75 : 0;
    this.beam += (beamTarget - this.beam) * Math.min(1, dt * 3);
    const bu = this.model.beamMat.uniforms;
    bu.uTime!.value = this.time;
    bu.uIntensity!.value = this.beam * 0.55;
    this.model.beams.forEach((b, i) => {
      b.visible = this.beam > 0.01;
      b.rotation.y += dt * (0.25 + i * 0.18) * (i % 2 ? -1 : 1);
    });
    const failing = mode === 'failed';
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 2.2 + this.idx);
    const flick = 0.85 + 0.15 * Math.sin(this.time * 23) * Math.sin(this.time * 7.3);
    this.model.glow.emissive.copy(failing ? FAIL_COLOR : GLOW_COLOR);
    this.model.glow.emissiveIntensity = active ? 2.6 * flick : failing ? 3 * (0.5 + 0.5 * Math.sin(this.time * 30)) : 1 + 0.6 * pulse;
    this.model.inner.emissiveIntensity = this.lid * (1.5 + this.beam * 2.5) * flick;
    this.model.light.color.copy(failing ? FAIL_COLOR : GLOW_COLOR);
    this.model.light.intensity = active || failing ? (2.5 + this.beam * 4) * flick : 0.5 + 0.35 * pulse;
    this.holoMat.uniforms.uTime!.value = this.time;
    this.revealMat.uniforms.uTime!.value = this.time;
    this.spin.rotation.y += dt * (mode === 'materializing' ? 3.2 : 1.4);
    this.holoRoot.position.y = HOLO_Y + Math.sin(this.time * 1.7) * 0.05;
    const holoOn = mode === 'forging' || mode === 'materializing';
    this.cycle += dt;
    if (holoOn && this.cycle > (mode === 'materializing' ? 0.16 : 0.32)) {
      this.cycle = 0;
      this.shown = (this.shown + 1) % this.placeholders.length;
    }
    this.placeholders.forEach((p, i) => (p.visible = holoOn && i === this.shown));
    this.holoMat.uniforms.uOpacity!.value = 0.75 + 0.25 * Math.sin(this.time * 9);
    this.updateReal(r, mode, f);
    this.updateRing(r, mode, f);
    this.updateTexts(r, mode, f);
    this.updatePanel(r, active, f);
  }

  private updateReal(r: CrateRowView | null, mode: CrateMode, f: CrateFrame): void {
    const real = this.real;
    if (!real || !r || real.key !== this.keyOf(r)) {
      if (real) {
        real.pivot.visible = false;
        real.holo.visible = false;
      }
      this.spin.position.y = 0;
      this.spin.scale.setScalar(1);
      return;
    }
    if (mode === 'ready' && this.revealUse !== r.id) {
      this.revealUse = r.id;
      this.revealStart = f.perf;
      this.onReveal?.(r);
    }
    const show = mode === 'ready' || mode === 'taken' || mode === 'sunk';
    real.pivot.visible = show;
    this.holoRoot.getWorldPosition(this.tmp);
    const rv = this.revealStart >= 0 && this.revealUse === r.id ? (f.perf - this.revealStart) / REVEAL_MS : 1;
    const y = this.tmp.y - 0.55 + 1.1 * easeOut(rv);
    this.clip.constant = rv >= 1 ? 1e4 : y;
    const ru = this.revealMat.uniforms;
    ru.uClipY!.value = y;
    ru.uClipDir!.value = 1;
    ru.uOpacity!.value = 1;
    real.holo.visible = show && rv < 1;
    if (mode === 'taken' || mode === 'sunk') {
      if (this.exitUse !== r.id) {
        this.exitUse = r.id;
        this.exitStart = f.perf;
      }
      const t = (f.perf - this.exitStart) / (mode === 'taken' ? 450 : 1300);
      const e = easeOut(t);
      if (mode === 'taken') {
        this.spin.position.y = 0.6 * e;
        this.spin.scale.setScalar(Math.max(0.001, 1 - e));
      } else {
        this.spin.position.y = -1.05 * e;
        this.spin.scale.setScalar(Math.max(0.001, 1 - 0.7 * e));
        real.holo.visible = t < 1;
        ru.uClipY!.value = this.tmp.y + 0.55 - 1.1 * e;
        ru.uClipDir!.value = -1;
        this.clip.constant = t < 1 ? this.tmp.y + 0.55 - 1.1 * e : -1e4;
      }
      real.pivot.visible = t < 1;
    } else {
      this.spin.position.y = 0;
      this.spin.scale.setScalar(1);
    }
  }

  private updateRing(r: CrateRowView | null, mode: CrateMode, f: CrateFrame): void {
    const u = this.ringMat.uniforms;
    u.uTime!.value = this.time;
    const on = mode === 'forging' || mode === 'materializing' || mode === 'ready';
    this.ringA += ((on ? 1 : 0) - this.ringA) * Math.min(1, f.dt * 5);
    this.ring.visible = this.ringA > 0.01;
    u.uOpacity!.value = this.ringA;
    this.ring.quaternion.copy(f.camera.quaternion);
    const col = u.uColor!.value as Color;
    if (mode === 'ready' && r) {
      const left = Math.max(0, Math.min(1, (r.expiresAtMs - f.now) / CRATE_TAKE_WINDOW_MS));
      u.uProgress!.value = left;
      col.copy(LATE_COLOR).lerp(READY_COLOR, left);
    } else {
      this.progress.tick();
      let frac = this.progress.fraction;
      if (mode === 'materializing' && r && r.phase === CRATE_PHASE_READY) frac = Math.max(frac, 1 - Math.max(0, r.readyAtMs - f.now) / CRATE_MIN_ANIM_MS);
      u.uProgress!.value = Math.min(1, frac);
      col.copy(GLOW_COLOR);
    }
  }

  private updateTexts(r: CrateRowView | null, mode: CrateMode, f: CrateFrame): void {
    let stage = 'FORGE CRATE';
    if (r && mode === 'forging') {
      const label = isCrateStage(r.stage) ? CRATE_STAGE_LABEL[r.stage] : 'Forging';
      const pct = Math.round(Math.min(0.99, this.ringFraction) * 100);
      stage = `${label} · ${pct}%`;
      if (r.stage === 'in_progress' && r.etaMs > 0) {
        const left = Math.max(0, Math.ceil((r.etaMs - (f.now - r.stageAtMs)) / 1000));
        stage = `${label} · ~${left}s`;
      }
    } else if (r && mode === 'materializing') stage = 'Materializing';
    else if (r && mode === 'ready') {
      const secs = Math.max(0, Math.ceil((r.expiresAtMs - f.now) / 1000));
      stage = r.opener === f.localId ? `Press E to take it · ${secs}s` : `Forged · ${secs}s`;
    } else if (mode === 'taken') stage = 'Taken';
    else if (mode === 'sunk') stage = 'Sank back into the crate';
    else if (mode === 'failed') stage = 'The forge fizzled · refunded';
    this.stageText.set(stage);
    const showPrompt = !!r && !!r.prompt && (mode === 'ready' || mode === 'taken' || mode === 'sunk');
    this.promptText.set(showPrompt ? r!.prompt : '');
  }

  private updatePanel(r: CrateRowView | null, active: boolean, f: CrateFrame): void {
    const url = r && active ? r.conceptUrl : '';
    if (url) this.ensureConcept(url, f.base);
    const want = url && this.conceptTex && this.conceptWant === url ? 1 : 0;
    this.panelA += (want - this.panelA) * Math.min(1, f.dt * 4);
    this.panel.visible = this.panelA > 0.01;
    const flick = 0.9 + 0.1 * Math.sin(this.time * 31) * Math.sin(this.time * 5.1);
    this.panelMat.opacity = this.panelA * 0.92 * flick;
    this.frameMat.opacity = this.panelA * 0.35;
    this.panel.position.y = this.spot.pos[1] + 1.65 + Math.sin(this.time * 1.3 + 1) * 0.04;
    const cam = f.camera.position;
    this.panel.lookAt(cam.x, this.panel.position.y, cam.z);
  }

  dispose(): void {
    this.dropReal();
    for (const p of this.placeholders) disposeObject(p);
    this.group.traverse(o => {
      const m = o as Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    for (const m of this.model.materials) m.dispose();
    this.holoMat.dispose();
    this.revealMat.dispose();
    this.ring.geometry.dispose();
    this.ringMat.dispose();
    this.panel.traverse(o => {
      const m = o as Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.panelMat.dispose();
    this.frameMat.dispose();
    this.conceptTex?.dispose();
    this.stageText.dispose();
    this.promptText.dispose();
    this.progress.destroy();
  }
}
