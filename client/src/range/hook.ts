import { ZOMBIE_TIERS } from '@oh/shared';
import type { RangeApp, ShotReport } from './app.ts';
import type { ZombieTier } from './targets.ts';
import type { VfxOptions } from '../vfx/settings.ts';

export interface RangeHook {
  readonly ready: boolean;
  state(): unknown;
  weapons(): unknown[];
  equip(key: string): Promise<boolean>;
  stand(x: number, z: number, yaw?: number): void;
  aimAt(targetId: string, zone: 'head' | 'body'): boolean;
  fire(aim?: { target: string; zone: 'head' | 'body' }): Promise<ShotReport>;
  refill(): void;
  setKey(code: string, down: boolean): void;
  setZombieTier(tier: ZombieTier): boolean;
  zombie(on: boolean): void;
  resetTargets(): void;
  numbers(): { text: string; zone: string; targetId: string; value: number }[];
  clearNumbers(): void;
  frameStats(): unknown;
  resetFrameStats(): void;
  vfx(): unknown;
  setVfx(o: Partial<VfxOptions>): unknown;
  vfxTimeScale(s: number): void;
  vfxStep(dt: number): void;
  look(yaw: number, pitch: number): void;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export function installRangeHook(app: RangeApp): RangeHook {
  const hook: RangeHook = {
    get ready() {
      return app.ready;
    },
    state() {
      const r = app.renderer.info;
      return {
        weaponKey: app.weapon.key,
        weaponName: app.weapon.name,
        source: app.weapon.source,
        stats: app.stats,
        handling: app.handling,
        ammo: app.ammo,
        reloading: app.reloading,
        glbLoaded: app.glbLoaded,
        pos: { ...app.move.pos },
        yaw: app.move.yaw,
        pitch: app.move.pitch,
        fps: app.fps,
        shotsFired: app.shotsFired,
        shotsHit: app.shotsHit,
        weaponCount: app.weapons.length,
        render: { calls: r.render.calls, triangles: r.render.triangles, programs: r.programs?.length ?? 0, geometries: r.memory.geometries, textures: r.memory.textures },
        targets: app.targets.map(t => ({ id: t.id, kind: t.kind, label: t.label, hp: t.hp, maxHp: t.maxHp, alive: t.alive, tier: t.tier, x: t.pose.x, z: t.pose.z, dist: app.distTo(t), kills: t.kills, reached: t.reached, lastKill: t.lastKill })),
        statsPanel: document.querySelector('[data-testid="range-stats"]')?.textContent ?? '',
        measuredPanel: document.querySelector('[data-testid="range-measured"]')?.textContent ?? '',
      };
    },
    weapons() {
      return app.weapons.map(w => ({ key: w.key, name: w.name, source: w.source, stats: w.stats, glbUrl: w.glbUrl }));
    },
    equip(key) {
      return app.equip(key);
    },
    stand(x, z, yaw = 0) {
      app.stand(x, z, yaw);
    },
    aimAt(id, zone) {
      return app.aimAt(id, zone);
    },
    async fire(aim) {
      const wait = app.fireCooldownMs();
      if (wait > 0) await sleep(wait + 2);
      if (app.reloading) await sleep(Math.max(0, app.reloadUntil - performance.now() + 5));
      if (aim) app.aimAt(aim.target, aim.zone);
      return app.fireOnce();
    },
    refill() {
      app.ammo = app.stats.magSize;
      app.reloadUntil = 0;
    },
    setKey(code, down) {
      app.setKey(code, down);
    },
    setZombieTier(tier) {
      if (!ZOMBIE_TIERS.some(z => z.id === tier)) return false;
      app.setZombieTier(tier);
      return true;
    },
    resetTargets() {
      app.resetTargets();
    },
    zombie(on) {
      app.toggleZombie(on);
    },
    numbers() {
      return [...app.overlay.history];
    },
    clearNumbers() {
      app.overlay.history.length = 0;
    },
    frameStats() {
      return app.frameStats();
    },
    vfx() {
      return app.vfx.stats();
    },
    vfxTimeScale(s) {
      app.vfx.timeScale = Math.max(0, Math.min(4, s));
    },
    vfxStep(dt) {
      app.vfx.step(dt);
    },
    setVfx(o) {
      app.vfx.setOptions(o);
      return app.vfx.stats();
    },
    look(yaw, pitch) {
      app.look(yaw, pitch);
    },
    resetFrameStats() {
      app.resetFrameStats();
    },
  };
  (window as unknown as { __range: RangeHook }).__range = hook;
  return hook;
}
