import { STAMINA_MAX, eyeHeight, type GameMode, type GeneratorId } from '@oh/shared';
import { newRayHit } from '../map/collision.ts';
import type { Game } from '../game/game.ts';
import type { VfxOptions } from '../vfx/settings.ts';

export interface TestHook {
  ready: boolean;
  errors: string[];
  state(): unknown;
  join(mapId: string, spawnHint: number, mode?: GameMode): Promise<boolean>;
  redeploy(spawnHint: number): Promise<{ ok: boolean; reason: string }>;
  corrections(): number;
  netDebug(): unknown;
  registerRaw(name: string, statsJson: string, glbUrl: string, generator: string, receipt: string): Promise<string>;
  aimAtZombie(zombieId: string, zone: 'head' | 'body'): boolean;
  zombies(): unknown[];
  resetMaxSpeed(): void;
  setKey(code: string, down: boolean): void;
  look(yaw: number, pitch: number): void;
  aimAt(playerId: string, zone: 'head' | 'body'): boolean;
  fire(): Promise<{ ok: boolean; reason: string }>;
  reload(): void;
  showScoreboard(v: boolean): void;
  forge(prompt: string, generator?: GeneratorId): Promise<unknown>;
  forgeCharacter(prompt: string, generator?: GeneratorId): Promise<unknown>;
  equip(weaponId: string): Promise<boolean>;
  weapons(): unknown[];
  frameStats(): unknown;
  resetFrameStats(): void;
  vfx(): unknown;
  setVfx(o: Partial<VfxOptions>): unknown;
  vfxTimeScale(s: number): void;
  vfxStep(dt: number): void;
  probe(yaw: number, pitch: number, far?: number): { dist: number; surface: number; x: number; y: number; z: number } | null;
  wetZones(): unknown[];
}

export function installTestHook(game: Game, forgeBase: string, isReady: () => boolean): TestHook {
  const hook: TestHook = {
    ready: false,
    errors: [],
    state() {
      const me = game.net.me;
      return {
        id: game.net.localId,
        mapId: game.manifest?.id ?? null,
        matchMapId: me?.mapId ?? null,
        connected: game.net.connected,
        alive: me?.alive ?? false,
        hp: me?.hp ?? 0,
        kills: me?.kills ?? 0,
        deaths: me?.deaths ?? 0,
        pos: { x: game.move.pos.x, y: game.move.pos.y, z: game.move.pos.z },
        yaw: game.move.yaw,
        pitch: game.move.pitch,
        weaponId: me ? me.weaponId.toString() : null,
        weaponName: game.stats.name,
        stats: game.stats,
        ammo: game.ammo,
        reloading: game.reloading,
        glbLoaded: game.glbUrl,
        players: game.remoteStates(),
        scoreboardRows: [...game.hud.rows],
        scoreboardVisible: game.hud.boardShown,
        killFeed: game.hud.feedTexts,
        hits: game.hits,
        mode: game.net.mode,
        score: me?.score ?? 0,
        zombieKills: me?.zombieKills ?? 0,
        zombieHits: game.zombieHits,
        predictedZombieHits: game.predictedZombieHits,
        lastKiller: me?.lastKiller ?? '',
        stamina: game.stamina.value / STAMINA_MAX,
        exhausted: game.stamina.exhausted,
        sprinting: game.sprinting,
        grounded: game.move.grounded,
        crouch: game.move.crouch,
        maxSpeedSeen: game.maxSpeedSeen,
        wave: game.net.wave ?? null,
        waveText: game.hud.waveText,
        zombieCount: game.horde.visible,
        characterUrl: me?.characterUrl ?? '',
        fps: game.fps,
        renderScale: game.renderScale,
        rtt: game.net.rtt,
        rejected: game.net.rejected,
        lastFire: game.lastFireResult,
        map: game.map ? game.map.stats : null,
        render: { calls: game.renderer.info.render.calls, triangles: game.renderer.info.render.triangles, programs: game.renderer.info.programs?.length ?? 0, geometries: game.renderer.info.memory.geometries, textures: game.renderer.info.memory.textures },
      };
    },
    async join(mapId, spawnHint, mode) {
      await game.enter(mapId, spawnHint, undefined, mode ?? game.mode);
      return !!game.net.me?.alive;
    },
    setKey(code, down) {
      game.setKey(code, down);
    },
    look(yaw, pitch) {
      game.look(yaw, pitch);
    },
    aimAt(id, zone) {
      return game.aimAt(id, zone);
    },
    async redeploy(spawnHint) {
      const before = game.net.localPose?.spawnSeq ?? -1;
      try {
        await game.net.redeploy(spawnHint);
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
      const deadline = performance.now() + 5000;
      while (performance.now() < deadline) {
        if ((game.net.localPose?.spawnSeq ?? -1) !== before) return { ok: true, reason: '' };
        await new Promise(r => setTimeout(r, 30));
      }
      return { ok: false, reason: 'no respawn pose' };
    },
    corrections() {
      return game.corrections;
    },
    async registerRaw(name, statsJson, glbUrl, generator, receipt) {
      try {
        await game.net.conn?.reducers.registerWeapon({ name, statsJson, glbUrl, generator, prompt: 'raw', receipt });
        return 'accepted';
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    },
    netDebug() {
      const now = game.net.clock.toServer(performance.now());
      return [...game.net.remotes.entries()].map(([id, b]) => ({ id: id.slice(0, 8), size: b.size, latest: b.latest(), now }));
    },
    aimAtZombie(id, zone) {
      return game.aimAtZombie(id, zone);
    },
    zombies() {
      return game.zombieStates();
    },
    resetMaxSpeed() {
      game.maxSpeedSeen = 0;
    },
    fire() {
      return game.fireOnce();
    },
    reload() {
      game.reload();
    },
    showScoreboard(v) {
      game.hud.showBoard(v);
    },
    async forge(prompt, generator) {
      const { forgeAndEquip } = await import('../forge/forgeClient.ts');
      return forgeAndEquip(game, forgeBase, prompt, generator);
    },
    async forgeCharacter(prompt, generator) {
      const { forgeAndWearCharacter } = await import('../forge/forgeClient.ts');
      return forgeAndWearCharacter(game, forgeBase, prompt, generator);
    },
    async equip(weaponId) {
      await game.net.equipWeapon(BigInt(weaponId));
      const deadline = performance.now() + 5000;
      while (performance.now() < deadline) {
        if (game.net.me?.weaponId.toString() === weaponId) return true;
        await new Promise(r => setTimeout(r, 30));
      }
      return false;
    },
    weapons() {
      return [...game.net.weapons.values()].map(w => ({ id: w.id.toString(), name: w.name, isPreset: w.isPreset, glbUrl: w.glbUrl, generator: w.generator, stats: w.stats, owner: w.owner }));
    },
    frameStats() {
      return game.frameStats();
    },
    vfx() {
      return game.vfx.stats();
    },
    probe(yaw, pitch, far = 30) {
      const w = game.map?.world;
      if (!w) return null;
      const s = this.state() as { pos: { x: number; y: number; z: number }; crouch: boolean };
      const ey = s.pos.y + eyeHeight(s.crouch);
      const dx = -Math.sin(yaw) * Math.cos(pitch);
      const dy = Math.sin(pitch);
      const dz = -Math.cos(yaw) * Math.cos(pitch);
      const h = newRayHit();
      if (!w.raycastHit(s.pos.x, ey, s.pos.z, dx, dy, dz, far, h)) return null;
      return { dist: h.dist, surface: h.surface, x: h.x, y: h.y, z: h.z };
    },
    wetZones() {
      return game.map ? [...game.map.world.wetZones] : [];
    },
    vfxTimeScale(s) {
      game.vfx.timeScale = Math.max(0, Math.min(4, s));
    },
    vfxStep(dt) {
      game.vfx.step(dt);
    },
    setVfx(o) {
      game.setVfxOptions(o);
      return game.vfx.stats();
    },
    resetFrameStats() {
      game.resetFrameStats();
    },
  };
  Object.defineProperty(hook, 'ready', { get: isReady, enumerable: true });
  (window as unknown as { __pw: TestHook }).__pw = hook;
  return hook;
}
