import { clampWeapon, presetWeapon, type WeaponStats } from '@oh/shared';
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
}

export interface WeaponView {
  id: bigint;
  name: string;
  stats: WeaponStats;
  glbUrl: string;
  generator: string;
  isPreset: boolean;
  owner: string;
}

export interface LocalPoseView {
  x: number;
  y: number;
  z: number;
  yaw: number;
  seq: number;
  correction: number;
  spawnSeq: number;
}

export interface HitView {
  attacker: string;
  victim: string;
  weaponId: bigint;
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
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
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

  onWeapon(cb: Listener<WeaponView>): void {
    this.weaponL.push(cb);
  }

  onPlayer(cb: Listener<PlayerView>): void {
    this.playerL.push(cb);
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
              for (const p of conn.db.pose.iter()) this.upsertPose(p);
              for (const p of conn.db.projectile.iter()) this.upsertProjectile(p);
              done();
            })
            .onError(() => done(new Error('subscription failed')))
            .subscribe([tables.player, tables.pose, tables.weapon, tables.match, tables.hitEvent, tables.shotEvent, tables.projectile]);
        })
        .onConnectError((_c, e) => done(e))
        .onDisconnect(() => {
          this.connected = false;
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
      this.projectiles.delete(r.id.toString());
    });
    db.hitEvent.onInsert((_c, e) => {
      if (e.matchId !== this.localMatchId) return;
      const v: HitView = { attacker: hex(e.attacker), victim: hex(e.victim), weaponId: e.weaponId, damage: e.damage, zone: e.zone, killed: e.killed, hpAfter: e.hpAfter, x: e.x, y: e.y, z: e.z };
      for (const l of this.hitL) l(v);
    });
    db.shotEvent.onInsert((_c, e) => {
      if (e.matchId !== this.localMatchId) return;
      const v: ShotView = { shooter: hex(e.shooter), weaponId: e.weaponId, ox: e.ox, oy: e.oy, oz: e.oz, dx: e.dx, dy: e.dy, dz: e.dz, dist: e.dist };
      for (const l of this.shotL) l(v);
    });
  }

  private upsertPlayer(r: { identity: Identity; name: string; online: boolean; matchId: number; mapId: string; hp: number; alive: boolean; kills: number; deaths: number; weaponId: bigint; respawnAt: { toMillis(): bigint }; spawnSeq: number }): void {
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
    };
    this.players.set(v.id, v);
    if (v.id === this.localId) this.localMatchId = v.matchId;
    for (const l of this.playerL) l(v);
  }

  private upsertWeapon(r: { id: bigint; name: string; statsJson: string; glbUrl: string; generator: string; isPreset: boolean; owner: Identity }): void {
    let stats: WeaponStats;
    try {
      stats = clampWeapon(JSON.parse(r.statsJson));
    } catch {
      stats = presetWeapon('pistol');
    }
    const v: WeaponView = { id: r.id, name: r.name, stats, glbUrl: r.glbUrl, generator: r.generator, isPreset: r.isPreset, owner: hex(r.owner) };
    this.weapons.set(r.id.toString(), v);
    for (const l of this.weaponL) l(v);
  }

  private upsertPose(r: { identity: Identity; matchId: number; x: number; y: number; z: number; yaw: number; pitch: number; flags: number; seq: number; correction: number; spawnSeq: number; atMicros: bigint }): void {
    const id = hex(r.identity);
    const serverMs = Number(r.atMicros) / 1000;
    const now = performance.now();
    this.clock.observe(serverMs, now);
    if (id === this.localId) {
      const v: LocalPoseView = { x: r.x, y: r.y, z: r.z, yaw: r.yaw, seq: r.seq, correction: r.correction, spawnSeq: r.spawnSeq };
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
    if (prevSpawn !== undefined && prevSpawn !== r.spawnSeq) buf.clear();
    this.remoteFlags.set(id, r.spawnSeq);
    buf.push(serverMs, r.x, r.y, r.z, r.yaw, r.pitch, r.flags);
  }

  private upsertProjectile(r: { id: bigint; owner: Identity; matchId: number; x: number; y: number; z: number; vx: number; vy: number; vz: number }): void {
    if (r.matchId !== this.localMatchId) return;
    this.projectiles.set(r.id.toString(), { id: r.id, owner: hex(r.owner), x: r.x, y: r.y, z: r.z, vx: r.vx, vy: r.vy, vz: r.vz, recvMs: performance.now() });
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

  async joinMatch(mapId: string, spawnHint: number): Promise<void> {
    if (!this.conn) throw new Error('not connected');
    await this.timed(this.conn.reducers.joinMatch({ mapId, spawnHint }));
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

  async registerWeapon(name: string, stats: WeaponStats, glbUrl: string, generator: string, prompt: string): Promise<WeaponView> {
    if (!this.conn) throw new Error('not connected');
    const before = new Set<string>();
    for (const [k, w] of this.weapons) if (w.owner === this.localId) before.add(k);
    await this.conn.reducers.registerWeapon({ name, statsJson: JSON.stringify(stats), glbUrl, generator, prompt });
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
