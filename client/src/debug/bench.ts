import '../style.css';
import { ZOMBIE_CORPSE_MS, ZOMBIE_STATE_ATTACK, ZOMBIE_STATE_DEAD, ZOMBIE_STATE_WALK } from '@oh/shared';
import { Game } from '../game/game.ts';
import { InterpBuffer } from '../net/interp.ts';
import { Net, type ZombieView } from '../net/net.ts';

interface Walker {
  view: ZombieView;
  ax: number;
  az: number;
  radius: number;
  speed: number;
  angle: number;
  mode: 'walk' | 'attack' | 'idle' | 'dying';
  cycle: number;
}

interface BenchApi {
  game: Game;
  ready: boolean;
  error: string;
  lod: () => string;
  reset: () => void;
  stats: () => { avgMs: number; p5Ms: number; p95Ms: number; fps: number; samples: number; calls: number; triangles: number; visible: number };
}

declare global {
  interface Window {
    __bench?: BenchApi;
  }
}

const q = new URLSearchParams(location.search);
const count = Math.max(0, Math.min(96, Number.parseInt(q.get('n') ?? '28', 10) || 0));
const mapId = q.get('map') ?? 'corgi-horror';
const spawnIndex = Number.parseInt(q.get('spawn') ?? '0', 10) || 0;
const quality = q.get('quality') === 'low' ? 'low' : 'high';
const pose = q.get('pose') ?? 'mix';
const reach = Math.max(1, Number(q.get('reach') ?? '40') || 40);

const app = document.getElementById('app')!;
const canvas = document.createElement('canvas');
canvas.className = 'view';
app.appendChild(canvas);
const overlay = document.createElement('div');
overlay.className = 'overlay';
app.appendChild(overlay);

const net = new Net('ws://127.0.0.1:9', 'bench');
const game = new Game(canvas, net, overlay, quality);
game.fixedScale = 1;
game.setRenderScale(1);

let seed = 1234567;
function rand(): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}

const walkers: Walker[] = [];
const views: ZombieView[] = [];
net.matchZombies = () => views;

const api: BenchApi = {
  game,
  ready: false,
  error: '',
  lod: () => game.horde.lod,
  reset: () => game.resetFrameStats(),
  stats: () => {
    const s = game.frameStats();
    const info = game.renderer.info.render;
    return { ...s, calls: info.calls, triangles: info.triangles, visible: game.horde.visible };
  },
};
window.__bench = api;

function groundY(x: number, z: number, fallback: number): number {
  const w = game.map?.world;
  if (!w) return fallback;
  const hit = w.raycast(x, fallback + 3, z, 0, -1, 0, 10);
  return hit >= 0 ? fallback + 3 - hit : fallback;
}

function populate(px: number, py: number, pz: number, yaw: number): void {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  for (let i = 0; i < count; i++) {
    const k = count > 1 ? i / (count - 1) : 0;
    const d = 3 + Math.pow(k, 0.85) * reach;
    const side = (rand() * 2 - 1) * (0.25 + d * 0.38);
    const ax = px + fx * d + rx * side;
    const az = pz + fz * d + rz * side;
    const mixed: Walker['mode'] = i % 7 === 3 ? 'attack' : i % 11 === 5 ? 'dying' : i % 13 === 8 ? 'idle' : 'walk';
    const mode: Walker['mode'] = pose === 'attack' || pose === 'idle' || pose === 'walk' || pose === 'dying' ? pose : mixed;
    const view: ZombieView = {
      id: String(1000 + i),
      matchId: 1,
      hp: 100,
      maxHp: 100,
      speed: 1.9 + rand() * 2,
      state: mode === 'attack' ? ZOMBIE_STATE_ATTACK : ZOMBIE_STATE_WALK,
      kind: i % 4,
      buf: new InterpBuffer(),
      deadAtMs: 0,
      x: ax,
      y: groundY(ax, az, py),
      z: az,
    };
    walkers.push({ view, ax, az, radius: 0.8 + rand() * 1.6, speed: view.speed, angle: rand() * Math.PI * 2, mode, cycle: rand() * 6000 });
    views.push(view);
  }
}

function step(dt: number, now: number, px: number, pz: number): void {
  const server = net.clock.toServer(now);
  for (const w of walkers) {
    const v = w.view;
    let yaw: number;
    if (w.mode === 'walk') {
      w.angle += (w.speed / w.radius) * dt;
      v.x = w.ax + Math.cos(w.angle) * w.radius;
      v.z = w.az + Math.sin(w.angle) * w.radius;
      const dx = -Math.sin(w.angle);
      const dz = Math.cos(w.angle);
      yaw = Math.atan2(-dx, -dz);
    } else {
      yaw = Math.atan2(-(px - v.x), -(pz - v.z));
    }
    if (w.mode === 'dying') {
      const t = (now + w.cycle) % 6000;
      if (t < ZOMBIE_CORPSE_MS) {
        if (v.state !== ZOMBIE_STATE_DEAD) {
          v.state = ZOMBIE_STATE_DEAD;
          v.deadAtMs = now - t;
        }
      } else if (v.state === ZOMBIE_STATE_DEAD) {
        v.state = ZOMBIE_STATE_WALK;
        v.buf.clear();
      }
      if (v.state !== ZOMBIE_STATE_DEAD) {
        w.angle += (w.speed / w.radius) * dt;
        v.x = w.ax + Math.cos(w.angle) * w.radius;
        v.z = w.az + Math.sin(w.angle) * w.radius;
        yaw = Math.atan2(Math.sin(w.angle), -Math.cos(w.angle));
      }
    }
    v.buf.push(server, v.x, v.y, v.z, yaw, 0, 0);
  }
}

async function run(): Promise<void> {
  game.start();
  await game.loadMap(mapId);
  const map = game.map;
  if (!map) throw new Error('map did not load');
  const manifest = await game.fetchManifest(mapId);
  const sp = manifest.spawns[Math.min(manifest.spawns.length - 1, Math.max(0, spawnIndex))]!;
  const [px, py, pz] = sp.pos as [number, number, number];
  game.move.pos.x = px;
  game.move.pos.y = py;
  game.move.pos.z = pz;
  game.look(sp.yaw, -0.06);
  populate(px, py, pz, sp.yaw);
  let last = performance.now();
  const tickServer = () => {
    const now = performance.now();
    step((now - last) / 1000, now, px, pz);
    last = now;
  };
  tickServer();
  setInterval(tickServer, 50);
  let flashAt = 0;
  setInterval(() => {
    const w = walkers[flashAt++ % Math.max(1, walkers.length)];
    if (w) game.horde.flash(w.view.id);
  }, 180);
  const t0 = performance.now();
  while (game.horde.lod === 'loading' && performance.now() - t0 < 20000) await new Promise(r => setTimeout(r, 100));
  api.ready = true;
}

run().catch((e: unknown) => {
  api.error = e instanceof Error ? e.message : String(e);
  console.warn('bench failed', e);
});
