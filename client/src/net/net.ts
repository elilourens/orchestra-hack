import { DEFAULT_MODE, ZOMBIE_STATE_DEAD, clampWeapon, presetWeapon, type GameMode, type WeaponStats } from '@oh/shared';
import type { Identity } from 'spacetimedb';
import { DbConnection, tables } from '../bindings/index.ts';
import { ClockSync, InterpBuffer } from './interp.ts';

export interface PlayerView {
  id: string;
  name: string;
  online: boolean;
  matchId: number;
  mapId: string;
  hp: number;
  alive: boolean;
  kills: number;
  deaths: number;
  weaponId: bigint;
  respawnAtMs: number;
  spawnSeq: number;
  zombieKills: number;
  score: number;
  characterUrl: string;
  lastKiller: string;
}

export interface ZombieView {
  id: string;
  matchId: number;
  hp: number;
  maxHp: number;
  speed: number;
  state: number;
  kind: number;
  buf: InterpBuffer;
  deadAtMs: number;
  x: number;
  y: number;
  z: number;
}

export interface WaveView {
  matchId: number;
  wave: number;
  phase: number;
  phaseEndsAtMs: number;
  toSpawn: number;
  alive: number;
  killed: number;
}

export interface ZombieHitView {
  attacker: string;
  zombieId: string;
  weaponId: bigint;
  damage: number;
  zone: number;
  killed: boolean;
  x: number;
  y: number;
  z: number;
}

export interface CharacterView {
  id: bigint;
  owner: string;
  name: string;
  glbUrl: string;
  generator: string;
  prompt: string;
}

export interface MatchView {
  id: number;
  mapId: string;
  mode: string;
}

export interface WeaponView {
  id: bigint;
  name: string;
  stats: WeaponStats;
  glbUrl: string;
  generator: string;
  isPreset: boolean;
  owner: string;
  prompt: string;
}

export interface LocalPoseView {
  x: number;
  y: number;
  z: number;
  yaw: number;
  seq: number;
  correction: number;
  spawnSeq: number;
  flags: number;
}

export interface HitView {
  attacker: string;
  victim: string;
  weaponId: bigint;
  zombieId: bigint;
  damage: number;
  zone: number;
  killed: boolean;
  hpAfter: number;
  x: number;
  y: number;
  z: number;
}

export interface ShotView {
  shooter: string;
  weaponId: bigint;
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
  dist: number;
}

export interface ProjectileView {
  id: bigint;
  owner: string;
  weaponId: bigint;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  sx: number;
  sy: number;
  sz: number;
  recvMs: number;
}

export interface FireArgs {
  seq: number;
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
  maxDist: number;
  viewDelayMs: number;
}

type Listener<T> = (v: T) => void;

function hex(id: Identity): string {
  return id.toHexString();
}

function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

export class Net {
  readonly url: string;
  readonly db: string;
  conn: DbConnection | null = null;
  localId = '';
  connected = false;
  readonly players = new Map<string, PlayerView>();
  readonly weapons = new Map<string, WeaponView>();
  readonly remotes = new Map<string, InterpBuffer>();
  readonly remoteFlags = new Map<string, number>();
  readonly projectiles = new Map<string, ProjectileView>();
  readonly zombies = new Map<string, ZombieView>();
  readonly waves = new Map<number, WaveView>();
  readonly matches = new Map<number, MatchView>();
  readonly characters = new Map<string, CharacterView>();
  readonly clock = new ClockSync();
  localPose: LocalPoseView | null = null;
  localMatchId = 0;
  rtt = 80;
  rejected = 0;
  private readonly hitL: Listener<HitView>[] = [];
  private readonly shotL: Listener<ShotView>[] = [];
  private readonly localPoseL: Listener<LocalPoseView>[] = [];
  private readonly weaponL: Listener<WeaponView>[] = [];
  private readonly playerL: Listener<PlayerView>[] = [];
  private readonly zombieHitL: Listener<ZombieHitView>[] = [];
  private readonly projectileGoneL: Listener<ProjectileView>[] = [];
  private readonly disconnectL: (() => void)[] = [];
  private readonly teleportSeqs = new Map<string, number>();
  private scopeHandle: { unsubscribe(): void } | null = null;
  private scopedMatch = 0;

  constructor(url: string, db: string) {
    this.url = url;
    this.db = db;
  }

  onHit(cb: Listener<HitView>): void {
    this.hitL.push(cb);
  }

  onShot(cb: Listener<ShotView>): void {
    this.shotL.push(cb);
  }

  onLocalPose(cb: Listener<LocalPoseView>): void {
    this.localPoseL.push(cb);
  }

  onProjectileGone(cb: Listener<ProjectileView>): void {
    this.projectileGoneL.push(cb);
  }

  onWeapon(cb: Listener<WeaponView>): void {
    this.weaponL.push(cb);
  }

  onPlayer(cb: Listener<PlayerView>): void {
    this.playerL.push(cb);
  }

  onDisconnect(cb: () => void): void {
    this.disconnectL.push(cb);
  }

  private scopeTo(matchId: number): void {
    if (!this.conn || matchId === this.scopedMatch) return;
    this.scopedMatch = matchId;
    const prev = this.scopeHandle;
    this.scopeHandle = null;
    if (prev) {
      try {
        prev.unsubscribe();
      } catch {
        this.rejected++;
      }
    }
    this.remotes.clear();
    this.remoteFlags.clear();
    this.teleportSeqs.clear();
    this.projectiles.clear();
    this.zombies.clear();
    if (matchId === 0) return;
    const conn = this.conn;
    const scoped = ['pose', 'projectile', 'zombie', 'hit_event', 'shot_event', 'zombie_hit'].map(t => `SELECT * FROM ${t} WHERE match_id = ${matchId}`);
    this.scopeHandle = conn
      .subscriptionBuilder()
      .onApplied(() => {
        if (this.scopedMatch !== matchId) return;
        for (const p of conn.db.pose.iter()) this.upsertPose(p);
        for (const p of conn.db.projectile.iter()) this.upsertProjectile(p);
        for (const z of conn.db.zombie.iter()) this.upsertZombie(z);
      })
      .subscribe(scoped);
  }

  onZombieHit(cb: Listener<ZombieHitView>): void {
    this.zombieHitL.push(cb);
  }

  get wave(): WaveView | undefined {
    return this.waves.get(this.localMatchId);
  }

  get mode(): string {
    return this.matches.get(this.localMatchId)?.mode ?? DEFAULT_MODE;
  }

  matchZombies(): ZombieView[] {
    const out: ZombieView[] = [];
    if (this.localMatchId === 0) return out;
    for (const z of this.zombies.values()) if (z.matchId === this.localMatchId) out.push(z);
    return out;
  }

  get me(): PlayerView | undefined {
    return this.players.get(this.localId);
  }

  connect(token: string | undefined, onToken: (t: string) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (err?: unknown) => {
        if (settled) return;
        settled = true;
        if (err) reject(err instanceof Error ? err : new Error(errText(err)));
        else resolve();
      };
      const builder = DbConnection.builder()
        .withUri(this.url)
        .withDatabaseName(this.db)
        .withConfirmedReads(false)
        .onConnect((conn, identity, newToken) => {
          this.localId = hex(identity);
          onToken(newToken);
          this.register(conn);
          conn
            .subscriptionBuilder()
            .onApplied(() => {
              this.connected = true;
              for (const r of conn.db.player.iter()) this.upsertPlayer(r);
              for (const w of conn.db.weapon.iter()) this.upsertWeapon(w);
              for (const c of conn.db.character.iter()) this.upsertCharacter(c);
              for (const m of conn.db.match.iter()) this.matches.set(m.id, { id: m.id, mapId: m.mapId, mode: m.mode });
              for (const w of conn.db.wave.iter()) this.upsertWave(w);
              done();
            })
            .onError(() => done(new Error('subscription failed')))
            .subscribe([tables.player, tables.weapon, tables.match, tables.wave, tables.character]);
        })
        .onConnectError((_c, e) => done(e))
        .onDisconnect(() => {
          const was = this.connected;
          this.connected = false;
          if (was) for (const l of this.disconnectL) l();
        });
      const b = token ? builder.withToken(token) : builder;
      this.conn = b.build();
      setTimeout(() => done(new Error('connect timeout')), 20000);
    });
  }

  private register(conn: DbConnection): void {
    const db = conn.db;
    db.player.onInsert((_c, r) => this.upsertPlayer(r));
    db.player.onUpdate((_c, _o, r) => this.upsertPlayer(r));
    db.player.onDelete((_c, r) => {
      this.players.delete(hex(r.identity));
    });
    db.weapon.onInsert((_c, r) => this.upsertWeapon(r));
    db.weapon.onUpdate((_c, _o, r) => this.upsertWeapon(r));
    db.weapon.onDelete((_c, r) => {
      this.weapons.delete(r.id.toString());
    });
    db.pose.onInsert((_c, r) => this.upsertPose(r));
    db.pose.onUpdate((_c, _o, r) => this.upsertPose(r));
    db.pose.onDelete((_c, r) => {
      const id = hex(r.identity);
      this.remotes.delete(id);
      this.remoteFlags.delete(id);
      if (id === this.localId) this.localPose = null;
    });
    db.projectile.onInsert((_c, r) => this.upsertProjectile(r));
    db.projectile.onUpdate((_c, _o, r) => this.upsertProjectile(r));
    db.projectile.onDelete((_c, r) => {
      const k = r.id.toString();
      const last = this.projectiles.get(k);
      this.projectiles.delete(k);
      if (last) for (const l of this.projectileGoneL) l(last);
    });
    db.match.onInsert((_c, m) => {
      this.matches.set(m.id, { id: m.id, mapId: m.mapId, mode: m.mode });
    });
    db.match.onUpdate((_c, _o, m) => {
      this.matches.set(m.id, { id: m.id, mapId: m.mapId, mode: m.mode });
    });
    db.character.onInsert((_c, r) => this.upsertCharacter(r));
    db.character.onUpdate((_c, _o, r) => this.upsertCharacter(r));
    db.character.onDelete((_c, r) => {
      this.characters.delete(r.id.toString());
    });
    db.zombie.onInsert((_c, r) => this.upsertZombie(r));
    db.zombie.onUpdate((_c, _o, r) => this.upsertZombie(r));
    db.zombie.onDelete((_c, r) => {
      this.zombies.delete(r.id.toString());
    });
    db.wave.onInsert((_c, r) => this.upsertWave(r));
    db.wave.onUpdate((_c, _o, r) => this.upsertWave(r));
    db.wave.onDelete((_c, r) => {
      this.waves.delete(r.matchId);
    });
    db.zombieHit.onInsert((_c, e) => {
      if (e.matchId !== this.localMatchId) return;
      const v: ZombieHitView = { attacker: hex(e.attacker), zombieId: e.zombieId.toString(), weaponId: e.weaponId, damage: e.damage, zone: e.zone, killed: e.killed, x: e.x, y: e.y, z: e.z };
      for (const l of this.zombieHitL) l(v);
    });
    db.hitEvent.onInsert((_c, e) => {
      if (e.matchId !== this.localMatchId) return;
      const v: HitView = { attacker: hex(e.attacker), victim: hex(e.victim), weaponId: e.weaponId, zombieId: e.zombieId, damage: e.damage, zone: e.zone, killed: e.killed, hpAfter: e.hpAfter, x: e.x, y: e.y, z: e.z };
      for (const l of this.hitL) l(v);
    });
    db.shotEvent.onInsert((_c, e) => {
      if (e.matchId !== this.localMatchId) return;
      const v: ShotView = { shooter: hex(e.shooter), weaponId: e.weaponId, ox: e.ox, oy: e.oy, oz: e.oz, dx: e.dx, dy: e.dy, dz: e.dz, dist: e.dist };
      for (const l of this.shotL) l(v);
    });
  }

  private upsertPlayer(r: {
    identity: Identity;
    name: string;
    online: boolean;
    matchId: number;
    mapId: string;
    hp: number;
    alive: boolean;
    kills: number;
    deaths: number;
    weaponId: bigint;
    respawnAt: { toMillis(): bigint };
    spawnSeq: number;
    zombieKills: number;
    score: number;
    characterUrl: string;
    lastKiller: string;
  }): void {
    const v: PlayerView = {
      id: hex(r.identity),
      name: r.name,
      online: r.online,
      matchId: r.matchId,
      mapId: r.mapId,
      hp: r.hp,
      alive: r.alive,
      kills: r.kills,
      deaths: r.deaths,
      weaponId: r.weaponId,
      respawnAtMs: Number(r.respawnAt.toMillis()),
      spawnSeq: r.spawnSeq,
      zombieKills: r.zombieKills,
      score: r.score,
      characterUrl: r.characterUrl,
      lastKiller: r.lastKiller,
    };
    this.players.set(v.id, v);
    if (v.id === this.localId) {
      this.localMatchId = v.matchId;
      this.scopeTo(v.matchId);
    }
    for (const l of this.playerL) l(v);
  }

  private upsertWeapon(r: { id: bigint; name: string; statsJson: string; glbUrl: string; generator: string; isPreset: boolean; owner: Identity; prompt: string }): void {
    let stats: WeaponStats;
    try {
      stats = clampWeapon(JSON.parse(r.statsJson));
    } catch {
      stats = presetWeapon('pistol');
    }
    const v: WeaponView = { id: r.id, name: r.name, stats, glbUrl: r.glbUrl, generator: r.generator, isPreset: r.isPreset, owner: hex(r.owner), prompt: r.prompt };
    this.weapons.set(r.id.toString(), v);
    for (const l of this.weaponL) l(v);
  }

  private upsertPose(r: { identity: Identity; matchId: number; x: number; y: number; z: number; yaw: number; pitch: number; flags: number; seq: number; correction: number; spawnSeq: number; teleportSeq: number; atMicros: bigint }): void {
    if (r.matchId !== this.localMatchId) return;
    const id = hex(r.identity);
    const serverMs = Number(r.atMicros) / 1000;
    const now = performance.now();
    this.clock.observe(serverMs, now);
    if (id === this.localId) {
      const v: LocalPoseView = { x: r.x, y: r.y, z: r.z, yaw: r.yaw, seq: r.seq, correction: r.correction, spawnSeq: r.spawnSeq, flags: r.flags };
      this.localPose = v;
      for (const l of this.localPoseL) l(v);
      return;
    }
    let buf = this.remotes.get(id);
    if (!buf) {
      buf = new InterpBuffer(48);
      this.remotes.set(id, buf);
    }
    const prevSpawn = this.remoteFlags.get(id);
    const prevTeleport = this.teleportSeqs.get(id);
    if ((prevSpawn !== undefined && prevSpawn !== r.spawnSeq) || (prevTeleport !== undefined && prevTeleport !== r.teleportSeq)) buf.clear();
    this.remoteFlags.set(id, r.spawnSeq);
    this.teleportSeqs.set(id, r.teleportSeq);
    buf.push(serverMs, r.x, r.y, r.z, r.yaw, r.pitch, r.flags);
  }

  private upsertProjectile(r: { id: bigint; owner: Identity; weaponId: bigint; matchId: number; x: number; y: number; z: number; vx: number; vy: number; vz: number }): void {
    if (r.matchId !== this.localMatchId) return;
    const k = r.id.toString();
    const prev = this.projectiles.get(k);
    this.projectiles.set(k, { id: r.id, owner: hex(r.owner), weaponId: r.weaponId, x: r.x, y: r.y, z: r.z, vx: r.vx, vy: r.vy, vz: r.vz, sx: prev ? prev.sx : r.x, sy: prev ? prev.sy : r.y, sz: prev ? prev.sz : r.z, recvMs: performance.now() });
  }

  private upsertCharacter(r: { id: bigint; owner: Identity; name: string; glbUrl: string; generator: string; prompt: string }): void {
    this.characters.set(r.id.toString(), { id: r.id, owner: hex(r.owner), name: r.name, glbUrl: r.glbUrl, generator: r.generator, prompt: r.prompt });
  }

  private upsertZombie(r: { id: bigint; matchId: number; x: number; y: number; z: number; yaw: number; hp: number; maxHp: number; speed: number; state: number; kind: number; atMicros: bigint }): void {
    if (r.matchId !== this.localMatchId) return;
    const id = r.id.toString();
    let z = this.zombies.get(id);
    if (!z) {
      z = { id, matchId: r.matchId, hp: r.hp, maxHp: r.maxHp, speed: r.speed, state: r.state, kind: r.kind, buf: new InterpBuffer(16), deadAtMs: 0, x: r.x, y: r.y, z: r.z };
      this.zombies.set(id, z);
    }
    const serverMs = Number(r.atMicros) / 1000;
    this.clock.observe(serverMs, performance.now());
    if (r.state === ZOMBIE_STATE_DEAD && z.state !== ZOMBIE_STATE_DEAD) z.deadAtMs = performance.now();
    z.hp = r.hp;
    z.maxHp = r.maxHp;
    z.speed = r.speed;
    z.state = r.state;
    z.kind = r.kind;
    z.x = r.x;
    z.y = r.y;
    z.z = r.z;
    if (r.state !== ZOMBIE_STATE_DEAD) z.buf.push(serverMs, r.x, r.y, r.z, r.yaw, 0, r.state);
  }

  private upsertWave(r: { matchId: number; wave: number; phase: number; phaseEndsAt: bigint; toSpawn: number; alive: number; killed: number }): void {
    this.waves.set(r.matchId, { matchId: r.matchId, wave: r.wave, phase: r.phase, phaseEndsAtMs: Number(r.phaseEndsAt) / 1000, toSpawn: r.toSpawn, alive: r.alive, killed: r.killed });
  }

  weapon(id: bigint): WeaponView | undefined {
    return this.weapons.get(id.toString());
  }

  private async timed<T>(p: Promise<T>): Promise<T> {
    const t0 = performance.now();
    const v = await p;
    const dt = performance.now() - t0;
    this.rtt += (dt - this.rtt) * 0.2;
    return v;
  }

  async setName(name: string): Promise<void> {
    if (!this.conn || !name) return;
    await this.conn.reducers.setName({ name });
  }

  async joinMatch(mapId: string, spawnHint: number, mode: GameMode = DEFAULT_MODE): Promise<void> {
    if (!this.conn) throw new Error('not connected');
    await this.timed(this.conn.reducers.joinMatchMode({ mapId, mode, spawnHint }));
  }

  async registerCharacter(name: string, glbUrl: string, generator: string, prompt: string, equip: boolean, receipt: string): Promise<void> {
    if (!this.conn) throw new Error('not connected');
    await this.conn.reducers.registerCharacter({ name, glbUrl, generator, prompt, equip, receipt });
  }

  async equipCharacter(characterId: bigint): Promise<void> {
    if (!this.conn) throw new Error('not connected');
    await this.conn.reducers.equipCharacter({ characterId });
  }

  async setCharacter(glbUrl: string): Promise<void> {
    if (!this.conn) throw new Error('not connected');
    await this.conn.reducers.setCharacter({ glbUrl });
  }

  async redeploy(spawnHint: number): Promise<void> {
    if (!this.conn) throw new Error('not connected');
    await this.conn.reducers.redeploy({ spawnHint });
  }

  async leaveMatch(): Promise<void> {
    if (!this.conn) return;
    await this.conn.reducers.leaveMatch({});
  }

  sendPose(seq: number, x: number, y: number, z: number, yaw: number, pitch: number, flags: number): void {
    if (!this.conn || !this.connected) return;
    this.timed(this.conn.reducers.updatePose({ seq, x, y, z, yaw, pitch, flags })).catch(() => {
      this.rejected++;
    });
  }

  async fire(a: FireArgs): Promise<{ ok: boolean; reason: string }> {
    if (!this.conn) return { ok: false, reason: 'offline' };
    try {
      await this.timed(this.conn.reducers.fire(a));
      return { ok: true, reason: '' };
    } catch (e) {
      this.rejected++;
      return { ok: false, reason: errText(e) };
    }
  }

  async reload(): Promise<void> {
    if (!this.conn) return;
    await this.conn.reducers.reload({}).catch(() => undefined);
  }

  async registerWeapon(name: string, stats: WeaponStats, glbUrl: string, generator: string, prompt: string, receipt: string): Promise<WeaponView> {
    if (!this.conn) throw new Error('not connected');
    const before = new Set<string>();
    for (const [k, w] of this.weapons) if (w.owner === this.localId) before.add(k);
    await this.conn.reducers.registerWeapon({ name, statsJson: JSON.stringify(stats), glbUrl, generator, prompt, receipt });
    const deadline = performance.now() + 5000;
    while (performance.now() < deadline) {
      let best: WeaponView | undefined;
      for (const [k, w] of this.weapons) {
        if (w.owner !== this.localId || w.isPreset || before.has(k)) continue;
        if (!best || w.id > best.id) best = w;
      }
      if (best) return best;
      await new Promise(r => setTimeout(r, 30));
    }
    throw new Error('registered weapon did not arrive');
  }

  async equipWeapon(weaponId: bigint): Promise<void> {
    if (!this.conn) throw new Error('not connected');
    await this.conn.reducers.equipWeapon({ weaponId });
  }

  matchPlayers(): PlayerView[] {
    const out: PlayerView[] = [];
    if (this.localMatchId === 0) return out;
    for (const p of this.players.values()) if (p.matchId === this.localMatchId) out.push(p);
    return out;
  }
}
