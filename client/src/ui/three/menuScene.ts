import type { MapManifest } from '@oh/shared';
import type { LoadedMap } from '../../map/loader.ts';
import type * as THREE from 'three';

type Three = typeof THREE;

export interface MenuScene {
  readonly el: HTMLElement;
  setMap(id: string): void;
  setActive(on: boolean): void;
  setReduced(on: boolean): void;
  release(): void;
  dispose(): void;
}

const FPS = 30;
const SCALE = 0.6;
const SHOT_SECONDS = 26;
const FADE_MS = 260;

interface Shot {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

function shotsOf(m: MapManifest): Shot[] {
  const out: Shot[] = [];
  for (const s of m.spawns.slice(0, 6)) out.push({ x: s.pos[0], y: s.pos[1] + 1.65, z: s.pos[2], yaw: s.yaw });
  return out.length ? out : [{ x: 0, y: 1.65, z: 0, yaw: 0 }];
}

export function createMenuScene(): MenuScene {
  const canvas = document.createElement('canvas');
  canvas.className = 'ui-menu-scene-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const el = document.createElement('div');
  el.className = 'ui-menu-scene';
  el.setAttribute('aria-hidden', 'true');
  el.dataset.state = 'idle';
  el.append(canvas);

  let three: Three | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.PerspectiveCamera | null = null;
  let lamp: THREE.SpotLight | null = null;
  let map: LoadedMap | null = null;
  let manifest: MapManifest | null = null;
  let shots: Shot[] = [];
  let wanted = '';
  let loadingId = '';
  let active = false;
  let reduced = false;
  let disposed = false;
  let raf = 0;
  let last = 0;
  let t0 = performance.now();
  let baseExposure = 1;
  let baseLamp = 0;
  let shotIdx = 0;
  let shotAt = 0;
  let flick = 1;
  let flickUntil = 0;
  let nextFlick = 0;
  const dir = { x: 0, y: 0, z: -1 };

  const resize = () => {
    if (!renderer || !camera) return;
    const w = Math.max(1, el.clientWidth);
    const hgt = Math.max(1, el.clientHeight);
    renderer.setPixelRatio(Math.min(1, window.devicePixelRatio || 1) * SCALE);
    renderer.setSize(w, hgt, false);
    camera.aspect = w / hgt;
    camera.updateProjectionMatrix();
    if (!raf) frame(performance.now(), true);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(el);

  const ensure = async (): Promise<boolean> => {
    if (renderer) return true;
    try {
      three = await import('three');
      if (disposed) return false;
      const T = three;
      renderer = new T.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power' });
      renderer.outputColorSpace = T.SRGBColorSpace;
      scene = new T.Scene();
      camera = new T.PerspectiveCamera(58, 16 / 9, 0.05, 90);
      scene.add(camera);
      resize();
      return true;
    } catch {
      el.dataset.state = 'off';
      return false;
    }
  };

  const toneOf = (T: Three, s: string) => (s === 'aces' ? T.ACESFilmicToneMapping : s === 'neutral' ? T.NeutralToneMapping : s === 'none' ? T.NoToneMapping : T.AgXToneMapping);

  const load = async (id: string) => {
    if (!(await ensure()) || !three || !renderer || !scene || !camera) return;
    if (loadingId === id || (manifest?.id === id && map)) return;
    loadingId = id;
    el.dataset.state = 'loading';
    try {
      const { validateMapManifest } = await import('@oh/shared');
      const r = await fetch(`/maps/${id}/map.json`);
      if (!r.ok) throw new Error(`map ${id}`);
      const v = validateMapManifest(await r.json());
      if (!v.ok) throw new Error(`map ${id} invalid`);
      const next = v.manifest;
      const { loadMap } = await import('../../map/loader.ts');
      if (disposed || wanted !== id) return;
      map?.dispose();
      map = null;
      if (lamp) {
        camera.remove(lamp, lamp.target);
        lamp.dispose();
        lamp = null;
      }
      const T = three;
      const L = next.lighting;
      scene.background = new T.Color(L.background);
      const f = next.fog;
      scene.fog = f.type === 'exp2' ? new T.FogExp2(new T.Color(f.color), f.density * 1.15) : f.type === 'linear' ? new T.Fog(new T.Color(f.color), f.near, f.far) : null;
      camera.near = next.camera.near;
      const reach = f.type === 'exp2' && f.density > 0 ? 2.4 / f.density : f.type === 'linear' ? f.far : 90;
      camera.far = Math.max(20, Math.min(next.camera.far, reach));
      camera.updateProjectionMatrix();
      renderer.toneMapping = toneOf(T, L.toneMapping);
      baseExposure = L.exposure * 0.86;
      renderer.toneMappingExposure = baseExposure;
      const loaded = await loadMap(next, renderer, scene);
      if (disposed || wanted !== id) {
        loaded.dispose();
        return;
      }
      map = loaded;
      manifest = next;
      if (L.flashlight) {
        lamp = new T.SpotLight(new T.Color(L.flashlight.color), L.flashlight.intensity * 0.7, L.flashlight.distance, L.flashlight.angle * 1.4, 0.7, 1.6);
        lamp.position.set(0.2, -0.15, 0);
        lamp.target.position.set(0, -0.1, -1);
        camera.add(lamp, lamp.target);
        baseLamp = lamp.intensity;
      } else baseLamp = 0;
      shots = shotsOf(next);
      shotIdx = 0;
      shotAt = performance.now();
      el.dataset.state = 'ready';
      el.dataset.map = id;
      frame(performance.now(), true);
      start();
    } catch {
      el.dataset.state = 'off';
    } finally {
      if (loadingId === id) loadingId = '';
      if (!disposed && wanted && wanted !== manifest?.id && !loadingId) void load(wanted);
    }
  };

  const place = (now: number) => {
    if (!camera || !three || !shots.length) return;
    const t = reduced ? 0 : (now - t0) / 1000;
    if (!reduced && now - shotAt > SHOT_SECONDS * 1000) {
      shotAt = now;
      el.dataset.cut = '';
      setTimeout(() => {
        shotIdx = (shotIdx + 1) % shots.length;
        delete el.dataset.cut;
      }, FADE_MS);
    }
    const s = shots[shotIdx]!;
    const local = reduced ? 0 : (now - shotAt) / 1000;
    const yaw = s.yaw + 0.22 * Math.sin(t * 0.07 + shotIdx) + local * 0.006;
    const pitch = -0.05 + 0.025 * Math.sin(t * 0.05);
    const cp = Math.cos(pitch);
    dir.x = -Math.sin(yaw) * cp;
    dir.y = Math.sin(pitch);
    dir.z = -Math.cos(yaw) * cp;
    const push = reduced ? 0 : -0.8 + local * 0.06;
    const sway = 0.25 * Math.sin(t * 0.045);
    camera.position.set(s.x + dir.x * push + Math.cos(yaw) * sway, s.y + 0.04 * Math.sin(t * 0.6), s.z + dir.z * push - Math.sin(yaw) * sway);
    camera.lookAt(camera.position.x + dir.x, camera.position.y + dir.y, camera.position.z + dir.z);
  };

  const flicker = (now: number) => {
    if (!renderer) return;
    if (reduced) {
      flick = 1;
    } else if (now > nextFlick) {
      flickUntil = now + 60 + Math.random() * 220;
      nextFlick = now + 1800 + Math.random() * 5200;
    }
    if (!reduced) flick = now < flickUntil ? 0.35 + Math.random() * 0.4 : 0.94 + 0.06 * Math.sin(now * 0.013) * Math.sin(now * 0.0071);
    renderer.toneMappingExposure = baseExposure * (manifest?.lighting.flashlight ? flick : 0.97 + 0.03 * flick);
    if (lamp) lamp.intensity = baseLamp * flick;
  };

  function frame(now: number, force = false) {
    if (!renderer || !scene || !camera || !map) return;
    if (!force && now - last < 1000 / FPS - 2) return;
    last = now;
    place(now);
    flicker(now);
    renderer.render(scene, camera);
  }

  const loop = (now: number) => {
    raf = 0;
    if (!active || disposed || document.hidden || reduced) return;
    frame(now);
    raf = requestAnimationFrame(loop);
  };

  function start() {
    if (raf || !active || disposed || document.hidden || reduced || !map) return;
    raf = requestAnimationFrame(loop);
  }

  const onVis = () => {
    if (!document.hidden) start();
  };
  document.addEventListener('visibilitychange', onVis);

  const unload = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    map?.dispose();
    map = null;
    manifest = null;
    if (lamp && camera) {
      camera.remove(lamp, lamp.target);
      lamp.dispose();
    }
    lamp = null;
    renderer?.dispose();
    renderer?.forceContextLoss();
    renderer = null;
    scene = null;
    camera = null;
    el.dataset.state = 'idle';
  };

  return {
    el,
    setMap(id) {
      wanted = id;
      if (active && manifest?.id !== id) void load(id);
    },
    setActive(on) {
      if (active === on) return;
      active = on;
      el.dataset.active = on ? 'true' : 'false';
      if (on) {
        t0 = performance.now();
        if (wanted && manifest?.id !== wanted) void load(wanted);
        else {
          frame(performance.now(), true);
          start();
        }
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    },
    setReduced(on) {
      reduced = on;
      if (on) frame(performance.now(), true);
      else start();
    },
    release() {
      active = false;
      el.dataset.active = 'false';
      unload();
    },
    dispose() {
      disposed = true;
      document.removeEventListener('visibilitychange', onVis);
      ro.disconnect();
      unload();
      el.remove();
    },
  };
}
