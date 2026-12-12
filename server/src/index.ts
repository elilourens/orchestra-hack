import { schema, table, t, SenderError, type ReducerCtx } from 'spacetimedb/server';
import { ScheduleAt, Timestamp, type Identity } from 'spacetimedb';
import {
  HIT_ZONE_BODY,
  MAX_HP,
  POSE_FLAG_CROUCH,
  POSE_FLAG_GROUNDED,
  POSE_HISTORY_MS,
  PRESET_IDS,
  PROJECTILE_TICK_MS,
  PROJECTILE_TTL_MS,
  RESPAWN_MS,
  STARTER_WEAPONS,
  clampWeapon,
  hitDamage,
  pickSpawn,
  presetWeapon,
  spreadDirection,
  type PoseSample,
  type ServerMap,
  type V3,
  type WeaponStats,
} from '@oh/shared';
import { MAPS } from './maps.gen.ts';
import {
  applyDamage,
  checkMove,
  eyeOf,
  finiteCoords,
  resolveHitscan,
  rewindTime,
  sanitizePlayerName,
  splashTargets,
  stepProjectile,
  validGlbUrl,
  validateFire,
  type LivePose,
  type Target,
} from './logic.ts';

const player = table(
  { name: 'player', public: true },
  {
    identity: t.identity().primaryKey(),
    name: t.string(),
    online: t.bool(),
    matchId: t.u32(),
    mapId: t.string(),
    hp: t.f32(),
    alive: t.bool(),
    kills: t.u32(),
    deaths: t.u32(),
    weaponId: t.u64(),
    respawnAt: t.timestamp(),
    spawnSeq: t.u32(),
    lastKiller: t.string(),
  },
);

const pose = table(
  { name: 'pose', public: true },
  {
    identity: t.identity().primaryKey(),
    matchId: t.u32().index('btree'),
    x: t.f32(),
    y: t.f32(),
    z: t.f32(),
    yaw: t.f32(),
    pitch: t.f32(),
    flags: t.u8(),
    seq: t.u32(),
    correction: t.u32(),
    spawnSeq: t.u32(),
    atMicros: t.u64(),
  },
);

const poseHistory = table(
  { name: 'pose_history' },
  {
    id: t.u64().primaryKey().autoInc(),
    identity: t.identity().index('btree'),
    at: t.u64(),
    x: t.f32(),
    y: t.f32(),
    z: t.f32(),
    crouch: t.bool(),
  },
);

const combat = table(
  { name: 'combat' },
  {
    identity: t.identity().primaryKey(),
    ammo: t.u32(),
    reloadUntil: t.u64(),
    lastFireAt: t.u64(),
    shotsFired: t.u32(),
  },
);

const match = table(
  { name: 'match', public: true },
  {
    id: t.u32().primaryKey().autoInc(),
    mapId: t.string().unique(),
  },
);

const weapon = table(
  { name: 'weapon', public: true },
  {
    id: t.u64().primaryKey().autoInc(),
    owner: t.identity().index('btree'),
    isPreset: t.bool(),
    name: t.string(),
    statsJson: t.string(),
    glbUrl: t.string(),
    generator: t.string(),
    prompt: t.string(),
  },
);

const hitEvent = table(
  { name: 'hit_event', public: true, event: true },
  {
    matchId: t.u32(),
    attacker: t.identity(),
    victim: t.identity(),
    weaponId: t.u64(),
    damage: t.f32(),
    zone: t.u8(),
    killed: t.bool(),
    hpAfter: t.f32(),
    x: t.f32(),
    y: t.f32(),
    z: t.f32(),
  },
);

const shotEvent = table(
  { name: 'shot_event', public: true, event: true },
  {
    matchId: t.u32(),
    shooter: t.identity(),
    weaponId: t.u64(),
    ox: t.f32(),
    oy: t.f32(),
    oz: t.f32(),
    dx: t.f32(),
    dy: t.f32(),
    dz: t.f32(),
    dist: t.f32(),
  },
);

const hitLog = table(
  { name: 'hit_log' },
  {
    id: t.u64().primaryKey().autoInc(),
    matchId: t.u32(),
    attacker: t.identity(),
    victim: t.identity(),
    weaponId: t.u64(),
    damage: t.f32(),
    zone: t.u8(),
    killed: t.bool(),
    hpAfter: t.f32(),
  },
);

const projectile = table(
  { name: 'projectile', public: true },
  {
    id: t.u64().primaryKey().autoInc(),
    matchId: t.u32(),
    owner: t.identity(),
    weaponId: t.u64(),
    x: t.f32(),
    y: t.f32(),
    z: t.f32(),
    vx: t.f32(),
    vy: t.f32(),
    vz: t.f32(),
    bornAt: t.u64(),
  },
);

const projectileTimer = table(
  { name: 'projectile_timer' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
  },
);

const respawnTimer = table(
  { name: 'respawn_timer' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    target: t.identity().unique(),
  },
);

const spacetimedb = schema({
  player,
  pose,
  poseHistory,
  combat,
  match,
  weapon,
  hitEvent,
  shotEvent,
  hitLog,
  projectile,
  projectileTimer,
  respawnTimer,
});
export default spacetimedb;

type Ctx = ReducerCtx<typeof spacetimedb.schemaType>;
type PlayerRow = NonNullable<ReturnType<Ctx['db']['player']['identity']['find']>>;
type PoseRow = NonNullable<ReturnType<Ctx['db']['pose']['identity']['find']>>;
type CombatRow = NonNullable<ReturnType<Ctx['db']['combat']['identity']['find']>>;
type WeaponRow = NonNullable<ReturnType<Ctx['db']['weapon']['id']['find']>>;

const HIT_LOG_CAP = 500n;
const WEAPONS_PER_OWNER = 50;
const nowUs = (ctx: Ctx): bigint => ctx.timestamp.microsSinceUnixEpoch;
const usToMs = (us: bigint): number => Number(us) / 1000;
const msToUs = (ms: number): bigint => BigInt(Math.round(ms * 1000));

function mapFor(id: string): ServerMap | undefined {
  return Object.prototype.hasOwnProperty.call(MAPS, id) ? MAPS[id] : undefined;
}

function requirePlayer(ctx: Ctx): PlayerRow {
  const p = ctx.db.player.identity.find(ctx.sender);
  if (!p) throw new SenderError('no player row; reconnect');
  return p;
}

function requireScheduler(ctx: Ctx): void {
  if (!ctx.sender.isEqual(ctx.identity)) throw new SenderError('scheduled reducer');
}

function weaponStats(row: WeaponRow | null | undefined): WeaponStats {
  if (!row) return presetWeapon('pistol');
  try {
    return clampWeapon(JSON.parse(row.statsJson));
  } catch {
    return presetWeapon('pistol');
  }
}

function seedPresets(ctx: Ctx): void {
  const have = new Set<string>();
  for (const w of ctx.db.weapon.iter()) if (w.isPreset) have.add(w.generator);
  for (const cls of PRESET_IDS) {
    const key = `preset:${cls}`;
    if (have.has(key)) continue;
    const stats = presetWeapon(cls);
    ctx.db.weapon.insert({
      id: 0n,
      owner: ctx.identity,
      isPreset: true,
      name: stats.name,
      statsJson: JSON.stringify(stats),
      glbUrl: '',
      generator: key,
      prompt: '',
    });
  }
  for (const st of STARTER_WEAPONS) {
    const key = `starter:${st.key}`;
    if (have.has(key)) continue;
    ctx.db.weapon.insert({
      id: 0n,
      owner: ctx.identity,
      isPreset: true,
      name: st.stats.name,
      statsJson: JSON.stringify(st.stats),
      glbUrl: st.glbUrl,
      generator: key,
      prompt: '',
    });
  }
}

function presetId(ctx: Ctx, cls: string): bigint {
  for (const w of ctx.db.weapon.iter()) if (w.isPreset && w.generator === `preset:${cls}`) return w.id;
  return 0n;
}

function ensureCombat(ctx: Ctx, identity: Identity, ammo: number): CombatRow {
  const c = ctx.db.combat.identity.find(identity);
  if (c) return c;
  return ctx.db.combat.insert({ identity, ammo, reloadUntil: 0n, lastFireAt: 0n, shotsFired: 0 });
}

function refreshReload(ctx: Ctx, c: CombatRow, w: WeaponStats): CombatRow {
  if (c.reloadUntil > 0n && nowUs(ctx) >= c.reloadUntil) {
    const next = { ...c, ammo: w.magSize, reloadUntil: 0n };
    ctx.db.combat.identity.update(next);
    return next;
  }
  return c;
}

function historyOf(ctx: Ctx, identity: Identity): PoseSample[] {
  const out: PoseSample[] = [];
  for (const h of ctx.db.poseHistory.identity.filter(identity)) out.push({ t: usToMs(h.at), x: h.x, y: h.y, z: h.z, crouch: h.crouch });
  out.sort((a, b) => a.t - b.t);
  return out;
}

function pushHistory(ctx: Ctx, identity: Identity, x: number, y: number, z: number, crouch: boolean): void {
  const now = nowUs(ctx);
  const cutoff = now - msToUs(POSE_HISTORY_MS);
  const stale: bigint[] = [];
  for (const h of ctx.db.poseHistory.identity.filter(identity)) if (h.at < cutoff) stale.push(h.id);
  for (const id of stale) ctx.db.poseHistory.id.delete(id);
  ctx.db.poseHistory.insert({ id: 0n, identity, at: now, x, y, z, crouch });
}

function clearHistory(ctx: Ctx, identity: Identity): void {
  const ids: bigint[] = [];
  for (const h of ctx.db.poseHistory.identity.filter(identity)) ids.push(h.id);
  for (const id of ids) ctx.db.poseHistory.id.delete(id);
}

function ensureMatch(ctx: Ctx, mapId: string): number {
  const m = ctx.db.match.mapId.find(mapId);
  if (m) return m.id;
  return ctx.db.match.insert({ id: 0, mapId }).id;
}

function writePose(ctx: Ctx, identity: Identity, matchId: number, x: number, y: number, z: number, yaw: number, spawnSeq: number, bumpCorrection: boolean): void {
  const cur = ctx.db.pose.identity.find(identity);
  const row: PoseRow = {
    identity,
    matchId,
    x,
    y,
    z,
    yaw,
    pitch: 0,
    flags: POSE_FLAG_GROUNDED,
    seq: cur?.seq ?? 0,
    correction: (cur?.correction ?? 0) + (bumpCorrection ? 1 : 0),
    spawnSeq,
    atMicros: nowUs(ctx),
  };
  if (cur) ctx.db.pose.identity.update(row);
  else ctx.db.pose.insert(row);
  clearHistory(ctx, identity);
  pushHistory(ctx, identity, x, y, z, false);
}

function spawnPlayer(ctx: Ctx, p: PlayerRow, map: ServerMap, matchId: number, hint: number): PlayerRow {
  let spawn = map.spawns[hint];
  if (hint < 0 || hint >= map.spawns.length || !spawn) {
    const others: { x: number; z: number }[] = [];
    for (const o of ctx.db.pose.matchId.filter(matchId)) {
      if (o.identity.isEqual(p.identity)) continue;
      const op = ctx.db.player.identity.find(o.identity);
      if (op && op.alive) others.push({ x: o.x, z: o.z });
    }
    spawn = pickSpawn(map, others, p.deaths + p.kills + p.spawnSeq);
  }
  let weaponId = p.weaponId;
  if (weaponId === 0n || !ctx.db.weapon.id.find(weaponId)) weaponId = presetId(ctx, 'pistol');
  const w = weaponStats(ctx.db.weapon.id.find(weaponId));
  const next: PlayerRow = {
    ...p,
    matchId,
    mapId: map.id,
    hp: MAX_HP,
    alive: true,
    weaponId,
    spawnSeq: p.spawnSeq + 1,
  };
  ctx.db.player.identity.update(next);
  const c = ensureCombat(ctx, p.identity, w.magSize);
  ctx.db.combat.identity.update({ ...c, ammo: w.magSize, reloadUntil: 0n });
  writePose(ctx, p.identity, matchId, spawn.pos[0], spawn.pos[1], spawn.pos[2], spawn.yaw, next.spawnSeq, true);
  const timer = ctx.db.respawnTimer.target.find(p.identity);
  if (timer) ctx.db.respawnTimer.scheduledId.delete(timer.scheduledId);
  return next;
}

function scheduleRespawn(ctx: Ctx, identity: Identity): Timestamp {
  const at = nowUs(ctx) + msToUs(RESPAWN_MS);
  const old = ctx.db.respawnTimer.target.find(identity);
  if (old) ctx.db.respawnTimer.scheduledId.delete(old.scheduledId);
  ctx.db.respawnTimer.insert({ scheduledId: 0n, scheduledAt: ScheduleAt.time(at), target: identity });
  return new Timestamp(at);
}

function logHit(ctx: Ctx, matchId: number, attacker: Identity, victim: Identity, weaponId: bigint, damage: number, zone: number, killed: boolean, hpAfter: number): void {
  ctx.db.hitLog.insert({ id: 0n, matchId, attacker, victim, weaponId, damage, zone, killed, hpAfter });
  if (ctx.db.hitLog.count() > HIT_LOG_CAP + 20n) {
    const ids: bigint[] = [];
    for (const r of ctx.db.hitLog.iter()) ids.push(r.id);
    ids.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const drop = ids.length - Number(HIT_LOG_CAP);
    for (let i = 0; i < drop; i++) ctx.db.hitLog.id.delete(ids[i]!);
  }
}

function dealDamage(
  ctx: Ctx,
  attacker: Identity,
  victimId: Identity,
  weaponId: bigint,
  damage: number,
  zone: number,
  point: { x: number; y: number; z: number },
  matchId: number,
): void {
  const v = ctx.db.player.identity.find(victimId);
  if (!v || !v.alive || v.matchId !== matchId || damage <= 0) return;
  const r = applyDamage(v.hp, damage);
  const selfHit = attacker.isEqual(victimId);
  let next: PlayerRow = { ...v, hp: r.hp };
  if (r.killed) {
    next = { ...next, alive: false, hp: 0, deaths: v.deaths + 1, lastKiller: selfHit ? '' : attacker.toHexString(), respawnAt: scheduleRespawn(ctx, victimId) };
  }
  ctx.db.player.identity.update(next);
  if (r.killed && !selfHit) {
    const k = ctx.db.player.identity.find(attacker);
    if (k) ctx.db.player.identity.update({ ...k, kills: k.kills + 1 });
  }
  ctx.db.hitEvent.insert({ matchId, attacker, victim: victimId, weaponId, damage, zone, killed: r.killed, hpAfter: next.hp, x: point.x, y: point.y, z: point.z });
  logHit(ctx, matchId, attacker, victimId, weaponId, damage, zone, r.killed, next.hp);
}

function selfKill(ctx: Ctx, p: PlayerRow): void {
  if (!p.alive) return;
  ctx.db.player.identity.update({ ...p, alive: false, hp: 0, deaths: p.deaths + 1, lastKiller: '', respawnAt: scheduleRespawn(ctx, p.identity) });
  const ps = ctx.db.pose.identity.find(p.identity);
  ctx.db.hitEvent.insert({
    matchId: p.matchId,
    attacker: p.identity,
    victim: p.identity,
    weaponId: 0n,
    damage: p.hp,
    zone: 0,
    killed: true,
    hpAfter: 0,
    x: ps?.x ?? 0,
    y: ps?.y ?? 0,
    z: ps?.z ?? 0,
  });
  logHit(ctx, p.matchId, p.identity, p.identity, 0n, p.hp, 0, true, 0);
}

function leaveMatch(ctx: Ctx, p: PlayerRow): PlayerRow {
  const ps = ctx.db.pose.identity.find(p.identity);
  if (ps) ctx.db.pose.identity.delete(p.identity);
  clearHistory(ctx, p.identity);
  const timer = ctx.db.respawnTimer.target.find(p.identity);
  if (timer) ctx.db.respawnTimer.scheduledId.delete(timer.scheduledId);
  const next = { ...p, matchId: 0, mapId: '', alive: false };
  ctx.db.player.identity.update(next);
  return next;
}

function livePoses(ctx: Ctx, matchId: number): LivePose[] {
  const out: LivePose[] = [];
  for (const ps of ctx.db.pose.matchId.filter(matchId)) {
    const pl = ctx.db.player.identity.find(ps.identity);
    if (!pl || !pl.alive) continue;
    out.push({ id: ps.identity.toHexString(), x: ps.x, y: ps.y, z: ps.z, crouch: (ps.flags & POSE_FLAG_CROUCH) !== 0 });
  }
  return out;
}

function identityByHex(ctx: Ctx, matchId: number, hex: string): Identity | null {
  for (const ps of ctx.db.pose.matchId.filter(matchId)) if (ps.identity.toHexString() === hex) return ps.identity;
  return null;
}

function ensureProjectileTimer(ctx: Ctx): void {
  for (const _ of ctx.db.projectileTimer.iter()) return;
  ctx.db.projectileTimer.insert({ scheduledId: 0n, scheduledAt: ScheduleAt.interval(msToUs(PROJECTILE_TICK_MS)) });
}

export const init = spacetimedb.init(ctx => {
  seedPresets(ctx);
});

export const on_connect = spacetimedb.clientConnected(ctx => {
  seedPresets(ctx);
  const existing = ctx.db.player.identity.find(ctx.sender);
  if (existing) {
    ctx.db.player.identity.update({ ...existing, online: true });
    return;
  }
  ctx.db.player.insert({
    identity: ctx.sender,
    name: `Player-${ctx.sender.toHexString().slice(-4)}`,
    online: true,
    matchId: 0,
    mapId: '',
    hp: MAX_HP,
    alive: false,
    kills: 0,
    deaths: 0,
    weaponId: presetId(ctx, 'pistol'),
    respawnAt: new Timestamp(0n),
    spawnSeq: 0,
    lastKiller: '',
  });
});

export const on_disconnect = spacetimedb.clientDisconnected(ctx => {
  const p = ctx.db.player.identity.find(ctx.sender);
  if (!p) return;
  const left = leaveMatch(ctx, p);
  ctx.db.player.identity.update({ ...left, online: false });
  if (ctx.db.combat.identity.find(ctx.sender)) ctx.db.combat.identity.delete(ctx.sender);
});

export const set_name = spacetimedb.reducer({ name: t.string() }, (ctx, { name }) => {
  const p = requirePlayer(ctx);
  ctx.db.player.identity.update({ ...p, name: sanitizePlayerName(name, p.name) });
});

export const join_match = spacetimedb.reducer({ mapId: t.string(), spawnHint: t.i32() }, (ctx, { mapId, spawnHint }) => {
  const map = mapFor(mapId);
  if (!map) throw new SenderError(`unknown map ${mapId}`);
  let p = requirePlayer(ctx);
  const sameMap = p.matchId !== 0 && p.mapId === map.id;
  if (sameMap && !p.alive) throw new SenderError('wait for respawn');
  const keepHp = sameMap ? p.hp : MAX_HP;
  if (p.matchId !== 0) p = leaveMatch(ctx, p);
  const matchId = ensureMatch(ctx, map.id);
  const spawned = spawnPlayer(ctx, p, map, matchId, spawnHint);
  if (keepHp < MAX_HP) ctx.db.player.identity.update({ ...spawned, hp: keepHp });
});

export const leave_match = spacetimedb.reducer(ctx => {
  const p = requirePlayer(ctx);
  if (p.matchId !== 0) leaveMatch(ctx, p);
});

export const update_pose = spacetimedb.reducer(
  { seq: t.u32(), x: t.f32(), y: t.f32(), z: t.f32(), yaw: t.f32(), pitch: t.f32(), flags: t.u8() },
  (ctx, a) => {
    const p = requirePlayer(ctx);
    if (p.matchId === 0 || !p.alive) return;
    if (!finiteCoords(a.x, a.y, a.z, a.yaw, a.pitch)) throw new SenderError('bad coordinates');
    const map = mapFor(p.mapId);
    const cur = ctx.db.pose.identity.find(ctx.sender);
    if (!map || !cur) return;
    if (a.seq <= cur.seq && cur.seq - a.seq < 0x7fffffff) return;
    const dtMs = usToMs(nowUs(ctx) - cur.atMicros);
    const verdict = checkMove(map, cur, a, dtMs);
    if (verdict === 'out_of_bounds') {
      selfKill(ctx, p);
      ctx.db.pose.identity.update({ ...cur, seq: a.seq, correction: cur.correction + 1 });
      return;
    }
    if (verdict === 'too_fast' || verdict === 'bad') {
      ctx.db.pose.identity.update({ ...cur, seq: a.seq, correction: cur.correction + 1, atMicros: nowUs(ctx) });
      return;
    }
    const crouch = (a.flags & POSE_FLAG_CROUCH) !== 0;
    ctx.db.pose.identity.update({ ...cur, x: a.x, y: a.y, z: a.z, yaw: a.yaw, pitch: a.pitch, flags: a.flags, seq: a.seq, atMicros: nowUs(ctx) });
    pushHistory(ctx, ctx.sender, a.x, a.y, a.z, crouch);
  },
);

export const fire = spacetimedb.reducer(
  { seq: t.u32(), ox: t.f32(), oy: t.f32(), oz: t.f32(), dx: t.f32(), dy: t.f32(), dz: t.f32(), maxDist: t.f32(), viewDelayMs: t.u32() },
  (ctx, a) => {
    const p = requirePlayer(ctx);
    const map = mapFor(p.mapId);
    const cur = ctx.db.pose.identity.find(ctx.sender);
    const wRow = ctx.db.weapon.id.find(p.weaponId);
    const w = weaponStats(wRow);
    let c = ensureCombat(ctx, ctx.sender, w.magSize);
    c = refreshReload(ctx, c, w);
    const now = nowUs(ctx);
    const origin = { x: a.ox, y: a.oy, z: a.oz };
    const dir: V3 = { x: a.dx, y: a.dy, z: a.dz };
    const crouch = cur ? (cur.flags & POSE_FLAG_CROUCH) !== 0 : false;
    const eye = cur ? eyeOf(cur, crouch) : origin;
    const verdict = validateFire(
      { alive: p.alive, inMatch: p.matchId !== 0 && !!map && !!cur, ammo: c.ammo, reloading: c.reloadUntil > 0n, lastFireMs: usToMs(c.lastFireAt), nowMs: usToMs(now) },
      w,
      origin,
      eye,
      dir,
    );
    if (verdict !== 'ok' || !map || !cur) throw new SenderError(`fire rejected: ${verdict}`);
    const ammo = c.ammo - 1;
    ctx.db.combat.identity.update({
      ...c,
      ammo,
      lastFireAt: now,
      shotsFired: c.shotsFired + 1,
      reloadUntil: ammo <= 0 ? now + msToUs(w.reloadMs) : 0n,
    });
    if (w.fireMode === 'projectile') {
      const pd: V3 = { x: 0, y: 0, z: 0 };
      for (let i = 0; i < w.pellets; i++) {
        if (w.spreadDeg > 0) spreadDirection(dir, w.spreadDeg, a.seq, i, pd);
        else {
          pd.x = dir.x;
          pd.y = dir.y;
          pd.z = dir.z;
        }
        ctx.db.projectile.insert({
          id: 0n,
          matchId: p.matchId,
          owner: ctx.sender,
          weaponId: p.weaponId,
          x: origin.x,
          y: origin.y,
          z: origin.z,
          vx: pd.x * w.projectileSpeed,
          vy: pd.y * w.projectileSpeed,
          vz: pd.z * w.projectileSpeed,
          bornAt: now,
        });
      }
      ensureProjectileTimer(ctx);
      ctx.db.shotEvent.insert({ matchId: p.matchId, shooter: ctx.sender, weaponId: p.weaponId, ox: origin.x, oy: origin.y, oz: origin.z, dx: dir.x, dy: dir.y, dz: dir.z, dist: 0 });
      return;
    }
    const targets: Target[] = [];
    for (const o of ctx.db.pose.matchId.filter(p.matchId)) {
      if (o.identity.isEqual(ctx.sender)) continue;
      const op = ctx.db.player.identity.find(o.identity);
      if (!op || !op.alive) continue;
      targets.push({ id: o.identity.toHexString(), history: historyOf(ctx, o.identity) });
    }
    const hits = resolveHitscan(w, origin, dir, a.maxDist, a.seq, targets, rewindTime(usToMs(now), a.viewDelayMs), map.occluders);
    let shotDist = Math.min(w.range, a.maxDist > 0 ? a.maxDist : w.range);
    for (const h of hits) {
      shotDist = Math.min(shotDist, h.dist);
      const victim = identityByHex(ctx, p.matchId, h.id);
      if (victim) dealDamage(ctx, ctx.sender, victim, p.weaponId, h.damage, h.zone, h.point, p.matchId);
    }
    ctx.db.shotEvent.insert({ matchId: p.matchId, shooter: ctx.sender, weaponId: p.weaponId, ox: origin.x, oy: origin.y, oz: origin.z, dx: dir.x, dy: dir.y, dz: dir.z, dist: shotDist });
  },
);

export const reload = spacetimedb.reducer(ctx => {
  const p = requirePlayer(ctx);
  if (!p.alive) return;
  const w = weaponStats(ctx.db.weapon.id.find(p.weaponId));
  let c = ensureCombat(ctx, ctx.sender, w.magSize);
  c = refreshReload(ctx, c, w);
  if (c.reloadUntil > 0n || c.ammo >= w.magSize) return;
  ctx.db.combat.identity.update({ ...c, reloadUntil: nowUs(ctx) + msToUs(w.reloadMs) });
});

export const register_weapon = spacetimedb.reducer(
  { name: t.string(), statsJson: t.string(), glbUrl: t.string(), generator: t.string(), prompt: t.string() },
  (ctx, a) => {
    requirePlayer(ctx);
    if (a.statsJson.length > 8000) throw new SenderError('stats too large');
    let raw: unknown;
    try {
      raw = JSON.parse(a.statsJson);
    } catch {
      throw new SenderError('stats are not JSON');
    }
    const rec = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    const stats = clampWeapon({ ...rec, name: a.name || rec.name });
    if (!validGlbUrl(a.glbUrl)) throw new SenderError('bad glb url');
    const generator = a.generator.replace(/[^a-z0-9:-]/gi, '').slice(0, 32) || 'unknown';
    const mine: WeaponRow[] = [];
    for (const w of ctx.db.weapon.owner.filter(ctx.sender)) if (!w.isPreset) mine.push(w);
    if (mine.length >= WEAPONS_PER_OWNER) {
      const equipped = ctx.db.player.identity.find(ctx.sender)?.weaponId ?? 0n;
      mine.sort((x, y) => (x.id < y.id ? -1 : 1));
      const victim = mine.find(w => w.id !== equipped);
      if (victim) ctx.db.weapon.id.delete(victim.id);
    }
    ctx.db.weapon.insert({
      id: 0n,
      owner: ctx.sender,
      isPreset: false,
      name: stats.name,
      statsJson: JSON.stringify(stats),
      glbUrl: a.glbUrl,
      generator,
      prompt: a.prompt.slice(0, 400),
    });
  },
);

export const equip_weapon = spacetimedb.reducer({ weaponId: t.u64() }, (ctx, { weaponId }) => {
  const p = requirePlayer(ctx);
  const row = ctx.db.weapon.id.find(weaponId);
  if (!row) throw new SenderError('no such weapon');
  if (!row.isPreset && !row.owner.isEqual(ctx.sender)) throw new SenderError('not your weapon');
  const w = weaponStats(row);
  ctx.db.player.identity.update({ ...p, weaponId });
  const c = ensureCombat(ctx, ctx.sender, w.magSize);
  ctx.db.combat.identity.update({ ...c, ammo: w.magSize, reloadUntil: 0n });
});

export const respawn_tick = spacetimedb.reducer({ onSchedule: respawnTimer }, { timer: respawnTimer.rowType }, (ctx, { timer }) => {
  requireScheduler(ctx);
  const row = ctx.db.respawnTimer.scheduledId.find(timer.scheduledId);
  if (row) ctx.db.respawnTimer.scheduledId.delete(timer.scheduledId);
  const p = ctx.db.player.identity.find(timer.target);
  if (!p || p.alive || p.matchId === 0 || !p.online) return;
  const map = mapFor(p.mapId);
  if (!map) return;
  spawnPlayer(ctx, p, map, p.matchId, -1);
});

export const projectile_tick = spacetimedb.reducer({ onSchedule: projectileTimer }, { timer: projectileTimer.rowType }, (ctx, { timer }) => {
  requireScheduler(ctx);
  const now = nowUs(ctx);
  const rows = [...ctx.db.projectile.iter()];
  if (rows.length === 0) {
    ctx.db.projectileTimer.scheduledId.delete(timer.scheduledId);
    return;
  }
  const byMatch = new Map<number, LivePose[]>();
  const dt = PROJECTILE_TICK_MS / 1000;
  for (const pr of rows) {
    const m = ctx.db.match.id.find(pr.matchId);
    const map = m ? mapFor(m.mapId) : undefined;
    if (!map || usToMs(now - pr.bornAt) > PROJECTILE_TTL_MS) {
      ctx.db.projectile.id.delete(pr.id);
      continue;
    }
    let players = byMatch.get(pr.matchId);
    if (!players) {
      players = livePoses(ctx, pr.matchId);
      byMatch.set(pr.matchId, players);
    }
    const ownerHex = pr.owner.toHexString();
    const step = stepProjectile(pr, dt, ownerHex, players, map);
    if (step.kind === 'fly') {
      ctx.db.projectile.id.update({ ...pr, x: step.x, y: step.y, z: step.z });
      continue;
    }
    ctx.db.projectile.id.delete(pr.id);
    const w = weaponStats(ctx.db.weapon.id.find(pr.weaponId));
    const at = { x: step.x, y: step.y, z: step.z };
    const travelled = Math.hypot(at.x - pr.x, at.y - pr.y, at.z - pr.z) + usToMs(now - pr.bornAt) * 0.001 * w.projectileSpeed;
    if (step.victim) {
      const vid = identityByHex(ctx, pr.matchId, step.victim);
      if (vid) dealDamage(ctx, pr.owner, vid, pr.weaponId, hitDamage(w, travelled, step.zone || HIT_ZONE_BODY), step.zone || HIT_ZONE_BODY, at, pr.matchId);
    }
    for (const s of splashTargets(w, at, players, step.victim)) {
      const vid = identityByHex(ctx, pr.matchId, s.id);
      const dmg = s.id === ownerHex ? s.damage * 0.5 : s.damage;
      if (vid) dealDamage(ctx, pr.owner, vid, pr.weaponId, dmg, HIT_ZONE_BODY, at, pr.matchId);
    }
    byMatch.delete(pr.matchId);
  }
  if (ctx.db.projectile.count() === 0n) ctx.db.projectileTimer.scheduledId.delete(timer.scheduledId);
});
