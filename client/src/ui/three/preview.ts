import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { BODY_RADIUS, STAND_HEIGHT, type WeaponClass } from '@oh/shared';
import { h } from '../core/h.ts';
import type { CharacterLook } from '../bridge/types.ts';

export interface PreviewOptions {
  label: string;
  testid: string;
  defaultYaw: number;
  defaultPitch: number;
  turntable: boolean;
}

const DEFAULT_DIST = 3.4;
const TURN_SPEED = 0.45;

function disposeObject(obj: THREE.Object3D): void {
  obj.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
      m.dispose();
    }
  });
}

export class Preview {
  readonly el: HTMLElement;
  private readonly opts: PreviewOptions;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1.6, 0.05, 50);
  private readonly pivot = new THREE.Group();
  private readonly floor: THREE.Mesh;
  private renderer: THREE.WebGLRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private readonly fallback: HTMLElement;
  private content: THREE.Object3D | null = null;
  private yaw: number;
  private pitch: number;
  private dist = DEFAULT_DIST;
  private fitDist = DEFAULT_DIST;
  private fitSize = new THREE.Vector3(2, 1, 1);
  private spin: boolean;
  private running = false;
  private raf = 0;
  private lastT = 0;
  private dragging: { x: number; y: number; id: number } | null = null;
  private idleUntil = 0;
  private resize: ResizeObserver | null = null;
  private failed = false;

  constructor(opts: PreviewOptions) {
    this.opts = opts;
    this.yaw = opts.defaultYaw;
    this.pitch = opts.defaultPitch;
    this.spin = opts.turntable;
    this.fallback = h('p', { class: 'ui-preview-fallback', hidden: true }, '3D preview is not available on this device. The stats below are what counts.');
    this.el = h('div', { class: 'ui-preview', testid: opts.testid }, this.fallback);
    this.scene.add(new THREE.HemisphereLight(0xe8d6bc, 0x1a0d0b, 1.4));
    const key = new THREE.DirectionalLight(0xffe2c0, 2.4);
    key.position.set(2.5, 3, 2);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xc23a2c, 2.2);
    rim.position.set(-2.5, 1.2, -2.5);
    this.scene.add(rim);
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(1.25, 48), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
    this.floor.rotation.x = -Math.PI / 2;
    this.scene.add(this.floor);
    this.scene.add(this.pivot);
  }

  isSupported(): boolean {
    return !this.failed;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    if (!this.renderer && !this.failed) this.createRenderer();
    this.loop();
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.resize?.disconnect();
    this.resize = null;
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.forceContextLoss();
      this.renderer = null;
    }
    this.canvas?.remove();
    this.canvas = null;
  }

  dispose(): void {
    this.stop();
    this.setObject(null);
    disposeObject(this.floor);
  }

  private createRenderer(): void {
    const canvas = h('canvas', { class: 'ui-preview-canvas', tabindex: '0', role: 'img', 'aria-label': `${this.opts.label}. Drag or use the arrow keys to rotate, scroll or plus and minus to zoom.` });
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    } catch {
      this.failed = true;
      this.fallback.hidden = false;
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setClearColor(0x000000, 0);
    this.renderer = renderer;
    this.canvas = canvas;
    this.el.prepend(canvas);
    canvas.addEventListener('webglcontextlost', e => e.preventDefault());
    this.bindInput(canvas);
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(this.el);
    this.fit();
  }

  private fit(): void {
    if (!this.renderer) return;
    const r = this.el.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const hh = Math.max(1, Math.round(r.height));
    this.renderer.setSize(w, hh, false);
    this.camera.aspect = w / hh;
    this.camera.updateProjectionMatrix();
    this.refit(false);
    this.requestRender();
  }

  private bindInput(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('pointerdown', e => {
      this.dragging = { x: e.clientX, y: e.clientY, id: e.pointerId };
      canvas.setPointerCapture(e.pointerId);
      canvas.dataset.dragging = '';
    });
    canvas.addEventListener('pointermove', e => {
      if (!this.dragging || this.dragging.id !== e.pointerId) return;
      const dx = e.clientX - this.dragging.x;
      const dy = e.clientY - this.dragging.y;
      this.dragging = { x: e.clientX, y: e.clientY, id: e.pointerId };
      this.orbit(dx * 0.01, dy * 0.008);
    });
    const end = (e: PointerEvent) => {
      if (!this.dragging || this.dragging.id !== e.pointerId) return;
      this.dragging = null;
      delete canvas.dataset.dragging;
      this.idleUntil = performance.now() + 2500;
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener(
      'wheel',
      e => {
        e.preventDefault();
        this.zoom(e.deltaY > 0 ? 1.1 : 1 / 1.1);
      },
      { passive: false },
    );
    canvas.addEventListener('keydown', e => {
      const step = 0.15;
      if (e.key === 'ArrowLeft') this.orbit(-step, 0);
      else if (e.key === 'ArrowRight') this.orbit(step, 0);
      else if (e.key === 'ArrowUp') this.orbit(0, -step);
      else if (e.key === 'ArrowDown') this.orbit(0, step);
      else if (e.key === '+' || e.key === '=') this.zoom(1 / 1.1);
      else if (e.key === '-' || e.key === '_') this.zoom(1.1);
      else return;
      e.preventDefault();
    });
  }

  private orbit(dYaw: number, dPitch: number): void {
    this.yaw -= dYaw;
    this.pitch = Math.max(-0.35, Math.min(1.2, this.pitch + dPitch));
    this.idleUntil = performance.now() + 2500;
    this.requestRender();
  }

  private refit(reset: boolean): void {
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const aspect = Math.max(1, Math.min(2, this.camera.aspect));
    const rH = Math.hypot(this.fitSize.x / 2, this.fitSize.z / 2);
    const next = Math.max(this.fitSize.y / 2 / tanV, rH / (tanV * aspect)) * 1.2 + rH * 0.5;
    const ratio = this.dist / this.fitDist;
    this.fitDist = next;
    this.dist = reset ? next : next * ratio;
  }

  private zoom(f: number): void {
    this.dist = Math.max(this.fitDist * 0.55, Math.min(this.fitDist * 1.8, this.dist * f));
    this.requestRender();
  }

  setTurntable(on: boolean): void {
    this.spin = on;
    this.lastT = 0;
    this.loop();
  }

  turntable(): boolean {
    return this.spin;
  }

  resetView(): void {
    this.yaw = this.opts.defaultYaw;
    this.pitch = this.opts.defaultPitch;
    this.dist = this.fitDist;
    this.idleUntil = 0;
    this.requestRender();
  }

  setObject(obj: THREE.Object3D | null): void {
    if (this.content) {
      this.pivot.remove(this.content);
      disposeObject(this.content);
    }
    this.content = null;
    this.floor.visible = false;
    if (obj) {
      const wrap = new THREE.Group();
      wrap.add(obj);
      const box = new THREE.Box3().setFromObject(obj);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      const s = 2 / maxDim;
      obj.position.sub(center);
      wrap.scale.setScalar(s);
      this.pivot.add(wrap);
      this.content = wrap;
      this.floor.position.y = (-size.y / 2) * s - 0.02;
      this.floor.visible = true;
      this.fitSize = size.clone().multiplyScalar(s);
      this.refit(true);
    }
    this.requestRender();
  }

  async loadGlb(url: string): Promise<THREE.Object3D> {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync(url);
    return gltf.scene;
  }

  requestRender(): void {
    if (!this.running || this.raf) return;
    this.raf = requestAnimationFrame(t => this.frame(t));
  }

  private loop(): void {
    this.requestRender();
  }

  private frame(t: number): void {
    this.raf = 0;
    if (!this.running || !this.renderer) return;
    const dt = this.lastT ? Math.min(0.1, (t - this.lastT) / 1000) : 0;
    this.lastT = t;
    const spinning = this.spin && !this.dragging && t > this.idleUntil && this.content !== null && document.visibilityState === 'visible';
    if (spinning) this.yaw += dt * TURN_SPEED;
    const cp = Math.cos(this.pitch);
    this.camera.position.set(Math.sin(this.yaw) * cp * this.dist, Math.sin(this.pitch) * this.dist, Math.cos(this.yaw) * cp * this.dist);
    this.camera.lookAt(0, 0, 0);
    this.renderer.render(this.scene, this.camera);
    if (spinning || (this.spin && this.content && t <= this.idleUntil)) this.raf = requestAnimationFrame(n => this.frame(n));
    else this.lastT = 0;
  }
}

function mat(color: THREE.ColorRepresentation, opts: { metal?: number; rough?: number; emissive?: THREE.ColorRepresentation } = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, metalness: opts.metal ?? 0.3, roughness: opts.rough ?? 0.6, emissive: opts.emissive ?? 0x000000 });
}

function box(w: number, hh: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), m);
  mesh.position.set(x, y, z);
  return mesh;
}

function tube(r: number, len: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 20), m);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set(x, y, z);
  return mesh;
}

export function buildPlaceholderWeapon(cls: WeaponClass, silhouette = false): THREE.Group {
  const g = new THREE.Group();
  const metal = silhouette ? mat(0x1c1716, { metal: 0.1, rough: 0.9 }) : mat(0x3b3532, { metal: 0.7, rough: 0.45 });
  const wood = silhouette ? metal : mat(0x5a3522, { metal: 0.05, rough: 0.8 });
  const accent = silhouette ? metal : mat(0x9e2219, { metal: 0.4, rough: 0.5 });
  const dims: Record<WeaponClass, { body: number; barrel: number; r: number }> = {
    pistol: { body: 0.22, barrel: 0.12, r: 0.018 },
    smg: { body: 0.34, barrel: 0.14, r: 0.018 },
    rifle: { body: 0.5, barrel: 0.3, r: 0.02 },
    shotgun: { body: 0.48, barrel: 0.36, r: 0.028 },
    sniper: { body: 0.62, barrel: 0.5, r: 0.018 },
    launcher: { body: 0.7, barrel: 0.1, r: 0.07 },
  };
  const d = dims[cls];
  if (cls === 'launcher') {
    g.add(tube(d.r, d.body, metal, 0, 0.06, -d.body / 2 + 0.1));
    g.add(tube(d.r * 1.2, 0.08, accent, 0, 0.06, -d.body + 0.12));
    g.add(box(0.05, 0.14, 0.06, wood, 0, -0.05, 0.02));
    g.add(box(0.06, 0.06, 0.12, metal, 0, 0.15, -0.2));
    return g;
  }
  g.add(box(0.06, 0.09, d.body, metal, 0, 0.04, -d.body / 2 + 0.06));
  if (cls === 'shotgun') {
    g.add(tube(d.r, d.barrel, metal, -0.017, 0.07, -d.body - d.barrel / 2 + 0.08));
    g.add(tube(d.r, d.barrel, metal, 0.017, 0.07, -d.body - d.barrel / 2 + 0.08));
    g.add(box(0.07, 0.05, 0.18, wood, 0, 0.0, -d.body + 0.05));
  } else {
    g.add(tube(d.r, d.barrel, metal, 0, 0.06, -d.body - d.barrel / 2 + 0.07));
  }
  g.add(box(0.045, 0.13, 0.06, wood, 0, -0.07, 0.03).rotateX(-0.25));
  if (cls !== 'pistol') {
    g.add(box(0.05, 0.08, 0.22, wood, 0, 0.0, 0.18));
    g.add(box(0.04, cls === 'smg' ? 0.16 : 0.12, 0.05, accent, 0, -0.08, -0.12).rotateX(0.15));
  }
  if (cls === 'sniper' || cls === 'rifle') g.add(tube(0.025, cls === 'sniper' ? 0.24 : 0.12, metal, 0, 0.13, -0.08));
  return g;
}

function shade(hex: string, f: number): THREE.Color {
  const c = new THREE.Color(hex);
  return f >= 0 ? c.lerp(new THREE.Color(0xffffff), f) : c.lerp(new THREE.Color(0x000000), -f);
}

export function buildCorgi(look: CharacterLook): THREE.Group {
  const g = new THREE.Group();
  const fur = mat(look.fur, { metal: 0, rough: 0.9 });
  const furLight = mat(shade(look.fur, 0.55), { metal: 0, rough: 0.9 });
  const outfit = mat(look.outfit, { metal: 0.05, rough: 0.75 });
  const accent = mat(look.accent, { metal: 0.3, rough: 0.5 });
  const eyes = new THREE.MeshBasicMaterial({ color: look.eyes });
  const dark = mat(0x120c0b, { metal: 0.1, rough: 0.4 });
  for (const x of [-0.13, 0.13]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.36, 12), fur);
    leg.position.set(x, 0.18, 0);
    g.add(leg);
    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), furLight);
    paw.scale.set(1, 0.5, 1.3);
    paw.position.set(x, 0.03, 0.03);
    g.add(paw);
  }
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.34, 6, 16), outfit);
  torso.position.set(0, 0.8, 0);
  g.add(torso);
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12), furLight);
  belly.scale.set(1, 1.2, 0.5);
  belly.position.set(0, 0.85, 0.17);
  g.add(belly);
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.3, 4, 10), fur);
    arm.position.set(s * 0.37, 0.82, 0.02);
    arm.rotation.z = s * 0.25;
    g.add(arm);
  }
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.25, 24, 18), fur);
  head.position.set(0, 1.32, 0);
  g.add(head);
  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), furLight);
  muzzle.scale.set(1, 0.75, 1.25);
  muzzle.position.set(0, 1.25, 0.2);
  g.add(muzzle);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), dark);
  nose.position.set(0, 1.28, 0.36);
  g.add(nose);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), eyes);
    eye.position.set(s * 0.1, 1.37, 0.21);
    g.add(eye);
  }
  if (look.hat !== 'hood') {
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.26, 12), fur);
      ear.position.set(s * 0.15, 1.58, -0.02);
      ear.rotation.z = -s * 0.3;
      g.add(ear);
    }
  }
  if (look.hat === 'hood') {
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.29, 24, 12, 0, Math.PI * 2, 0, Math.PI / 1.7), outfit);
    hood.position.set(0, 1.33, -0.03);
    hood.rotation.x = -0.25;
    g.add(hood);
  } else if (look.hat === 'cap') {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 0.12, 20), accent);
    cap.position.set(0, 1.55, 0);
    g.add(cap);
    g.add(box(0.3, 0.02, 0.18, accent, 0, 1.5, 0.22));
  } else if (look.hat === 'crown') {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.03, 8, 24), accent);
    band.position.set(0, 1.55, 0);
    band.rotation.x = Math.PI / 2;
    g.add(band);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.12, 8), accent);
      spike.position.set(Math.sin(a) * 0.19, 1.62, Math.cos(a) * 0.19);
      g.add(spike);
    }
  } else if (look.hat === 'horns') {
    for (const s of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 10), accent);
      horn.position.set(s * 0.2, 1.55, 0.06);
      horn.rotation.z = -s * 0.5;
      g.add(horn);
    }
  }
  if (look.extra === 'scarf') {
    const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.06, 10, 24), accent);
    scarf.position.set(0, 1.1, 0);
    scarf.rotation.x = Math.PI / 2;
    g.add(scarf);
    g.add(box(0.1, 0.3, 0.04, accent, 0.1, 0.95, 0.2));
  } else if (look.extra === 'cape') {
    const cape = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.95), new THREE.MeshStandardMaterial({ color: look.accent, roughness: 0.8, side: THREE.DoubleSide }));
    cape.position.set(0, 0.7, -0.3);
    cape.rotation.x = 0.12;
    g.add(cape);
  } else if (look.extra === 'backpack') {
    g.add(box(0.36, 0.4, 0.18, mat(shade(look.outfit, -0.3), { metal: 0, rough: 0.9 }), 0, 0.85, -0.33));
  }
  const tail = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), fur);
  tail.position.set(0, 0.55, -0.3);
  g.add(tail);
  return g;
}

export function buildHitbox(): THREE.LineSegments {
  const capsule = new THREE.CapsuleGeometry(BODY_RADIUS, STAND_HEIGHT - 2 * BODY_RADIUS, 4, 12);
  const lines = new THREE.LineSegments(new THREE.WireframeGeometry(capsule), new THREE.LineBasicMaterial({ color: 0xddb054, transparent: true, opacity: 0.55 }));
  capsule.dispose();
  lines.position.set(0, STAND_HEIGHT / 2, 0);
  lines.name = 'hitbox';
  return lines;
}
