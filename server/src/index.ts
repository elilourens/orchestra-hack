import { schema, table, t, SenderError, type ReducerCtx } from 'spacetimedb/server';
import { ScheduleAt, Timestamp, type Identity } from 'spacetimedb';
import {
  CRATE_COOLDOWN_MS,
  CRATE_COST,
  CRATE_FORGE_TIMEOUT_MS,
  CRATE_MAX_COST,
  CRATE_PHASE_FAILED,
  CRATE_PHASE_FORGING,
  CRATE_PHASE_READY,
  CRATE_PHASE_SUNK,
  CRATE_PHASE_TAKEN,
  CRATE_SOURCES,
  CRATE_TAKE_WINDOW_MS,
  crateActive,
  crateOpenError,
  cratePayload,
  crateReadyAt,
  crateSeed,
  crateSpot,
  crateStageIndex,
  crateTakeError,
  isCratePrompt,
  isCrateStage,
  validCrateConceptUrl,
  DEFAULT_MODE,
  HIT_ZONE_BODY,
  HIT_ZONE_HEAD,
  SCORE_PVP_KILL,
  SCORE_WAVE_CLEAR,
  SCORE_ZOMBIE_HEADSHOT_BONUS,
  SCORE_ZOMBIE_KILL,
  WAVE_FIRST_DELAY_MS,
  WAVE_INTERMISSION_MS,
  WAVE_PHASE_ACTIVE,
  WAVE_PHASE_IDLE,
  WAVE_PHASE_INTERMISSION,
  ZOMBIE_CORPSE_MS,
  ZOMBIE_MAX_ALIVE,
  ZOMBIE_SPAWN_INTERVAL_MS,
  ZOMBIE_STATE_ATTACK,
  ZOMBIE_STATE_DEAD,
  ZOMBIE_STATE_WALK,
  ZOMBIE_TICK_MS,
  hash01,
  isGameMode,
  verifyReceipt,
  matchKey,
  modeHasPvp,
  modeHasZombies,
  waveSpec,
  MAX_HP,
  POSE_FLAG_CROUCH,
  POSE_FLAG_GROUNDED,
  POSE_HISTORY_MS,
  PRESET_IDS,
  PROJECTILE_TICK_MS,
  PROJECTILE_TTL_MS,
  RESPAWN_MS,
  STARTER_WEAPONS,
  FORGE_STARTER_WEAPONS,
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
  trackMove,
  trackElevation,
  sweepBlocked,
  shotSeed,
  MAX_ELEVATED_MS,
  newMoveWindow,
  validCharacterUrl,
  validGlbUrl,
  validateFire,
  type LivePose,
  type Target,
} from './logic.ts';
import { SpatialHash, chooseTarget, decodeHistory, decodePath, encodePath, jitterSpawn, navFor, pickZombieSpawn, pushHistorySample, stepZombie, type ZTarget } from './zombies.ts';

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
    zombieKills: t.u32(),
    score: t.u32(),
    characterUrl: t.string(),
    lastDamagedAt: t.u64(),
    lastJoinAt: t.u64(),
    connections: t.u32(),
    lastSeen: t.u64(),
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
    teleportSeq: t.u32(),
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
    equipUntil: t.u64(),
  },
);

const magazine = table(
  { name: 'magazine' },
  {
    key: t.string().primaryKey(),
    identity: t.identity().index('btree'),
    ammo: t.u32(),
    reloadUntil: t.u64(),
  },
);

const match = table(
  { name: 'match', public: true },
  {
    id: t.u32().primaryKey().autoInc(),
    key: t.string().unique(),
    mapId: t.string(),
    mode: t.string(),
  },
);

const forgeKey = table(
  { name: 'forge_key' },
  {
    id: t.u32().primaryKey(),
    key: t.string(),
    setter: t.identity(),
  },
);

const character = table(
  { name: 'character', public: true },
  {
    id: t.u64().primaryKey().autoInc(),
    owner: t.identity().index('btree'),
    name: t.string(),
    glbUrl: t.string(),
    generator: t.string(),
    prompt: t.string(),
  },
);

const zombie = table(
  { name: 'zombie', public: true },
  {
    id: t.u64().primaryKey().autoInc(),
    matchId: t.u32().index('btree'),
    x: t.f32(),
    y: t.f32(),
    z: t.f32(),
    yaw: t.f32(),
    hp: t.f32(),
    maxHp: t.f32(),
    speed: t.f32(),
    state: t.u8(),
    kind: t.u8(),
    atMicros: t.u64(),
  },
);

const zombieBrain = table(
  { name: 'zombie_brain' },
  {
    id: t.u64().primaryKey(),
    node: t.i32(),
    path: t.string(),
    pathIdx: t.u32(),
    target: t.string(),
    repathAt: t.u64(),
    lastAttackAt: t.u64(),
    damage: t.f32(),
    hist: t.string(),
  },
);

const wave = table(
  { name: 'wave', public: true },
  {
    matchId: t.u32().primaryKey(),
    wave: t.u32(),
    phase: t.u8(),
    phaseEndsAt: t.u64(),
    toSpawn: t.u32(),
    alive: t.u32(),
    killed: t.u32(),
    lastSpawnAt: t.u64(),
    hp: t.f32(),
    speed: t.f32(),
    damage: t.f32(),
    spawned: t.u32(),
  },
);

const zombieHit = table(
  { name: 'zombie_hit', public: true, event: true },
  {
    matchId: t.u32(),
    attacker: t.identity(),
    zombieId: t.u64(),
    weaponId: t.u64(),
    damage: t.f32(),
    zone: t.u8(),
    killed: t.bool(),
    x: t.f32(),
    y: t.f32(),
    z: t.f32(),
  },
);

const zombieTimer = table(
  { name: 'zombie_timer' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
  },
);

const moveState = table(
  { name: 'move_state' },
  {
    identity: t.identity().primaryKey(),
    stamina: t.f32(),
    sinceDrainMs: t.f32(),
    winDist: t.f32(),
    winMs: t.f32(),
    crouchMs: t.f32(),
    elevatedMs: t.f32(),
    budgetStart: t.u64(),
    budgetCount: t.u32(),
    lastHistAt: t.u64(),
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
    zombieId: t.u64(),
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
    travelled: t.f32(),
    statsJson: t.string(),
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

const crateUse = table(
  { name: 'crate_use', public: true },
  {
    id: t.u64().primaryKey().autoInc(),
    matchId: t.u32().index('btree'),
    crateIdx: t.u8(),
    opener: t.identity().index('btree'),
    seed: t.u32(),
    phase: t.u8(),
    stage: t.string(),
    etaMs: t.u32(),
    stageAt: t.u64(),
    prompt: t.string(),
    conceptUrl: t.string(),
    source: t.string(),
    weaponId: t.u64(),
    cost: t.u32(),
    startedAt: t.u64(),
    readyAt: t.u64(),
    expiresAt: t.u64(),
    endedAt: t.u64(),
  },
);

const cratePurse = table(
  { name: 'crate_purse', public: true },
  {
    identity: t.identity().primaryKey(),
    spent: t.u32(),
  },
);

const crateConfig = table(
  { name: 'crate_config', public: true },
  {
    id: t.u32().primaryKey(),
    cost: t.u32(),
  },
);

const crateTimer = table(
  { name: 'crate_timer' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    useId: t.u64(),
  },
);

const spacetimedb = schema({
  player,
  pose,
  poseHistory,
  combat,
  magazine,
  match,
  weapon,
  hitEvent,
  shotEvent,
  hitLog,
  projectile,
  projectileTimer,
  respawnTimer,
  forgeKey,
  character,
  zombie,
  zombieBrain,
  wave,
  zombieHit,
  zombieTimer,
  moveState,
  crateUse,
  cratePurse,
  crateConfig,
  crateTimer,
});
export default spacetimedb;

type Ctx = ReducerCtx<typeof spacetimedb.schemaType>;
type PlayerRow = NonNullable<ReturnType<Ctx['db']['player']['identity']['find']>>;
type PoseRow = NonNullable<ReturnType<Ctx['db']['pose']['identity']['find']>>;
type CombatRow = NonNullable<ReturnType<Ctx['db']['combat']['identity']['find']>>;
type WeaponRow = NonNullable<ReturnType<Ctx['db']['weapon']['id']['find']>>;
type MatchRow = NonNullable<ReturnType<Ctx['db']['match']['id']['find']>>;
type ZombieRow = NonNullable<ReturnType<Ctx['db']['zombie']['id']['find']>>;
type WaveRow = NonNullable<ReturnType<Ctx['db']['wave']['matchId']['find']>>;
type CrateUseRow = NonNullable<ReturnType<Ctx['db']['crateUse']['id']['find']>>;

const HIT_LOG_CAP = 500n;
const HISTORY_SLOT_MS = 16;
const HISTORY_CAP = 72;
const JOIN_COOLDOWN_MS = 1000;
const COMBAT_LOCK_MS = 3000;
const EQUIP_MS = 350;
const SPAWN_SAFE_RADIUS = 6;
const POSE_BUDGET_PER_S = 90;
const WEAPONS_GLOBAL_CAP = 1500;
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
  for (const st of [...STARTER_WEAPONS, ...FORGE_STARTER_WEAPONS]) {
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
  return ctx.db.combat.insert({ identity, ammo, reloadUntil: 0n, lastFireAt: 0n, shotsFired: 0, equipUntil: 0n });
}

function clearMagazines(ctx: Ctx, identity: Identity): void {
  const keys: string[] = [];
  for (const m of ctx.db.magazine.identity.filter(identity)) keys.push(m.key);
  for (const k of keys) ctx.db.magazine.key.delete(k);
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
  let latest: NonNullable<ReturnType<Ctx['db']['poseHistory']['id']['find']>> | null = null;
  let count = 0;
  for (const h of ctx.db.poseHistory.identity.filter(identity)) {
    if (h.at < cutoff) {
      stale.push(h.id);
      continue;
    }
    count++;
    if (!latest || h.at > latest.at) latest = h;
  }
  for (const id of stale) ctx.db.poseHistory.id.delete(id);
  if (latest && (now - latest.at < msToUs(HISTORY_SLOT_MS) || count >= HISTORY_CAP)) {
    ctx.db.poseHistory.id.update({ ...latest, at: now, x, y, z, crouch });
    return;
  }
  ctx.db.poseHistory.insert({ id: 0n, identity, at: now, x, y, z, crouch });
}

function clearHistory(ctx: Ctx, identity: Identity): void {
  const ids: bigint[] = [];
  for (const h of ctx.db.poseHistory.identity.filter(identity)) ids.push(h.id);
  for (const id of ids) ctx.db.poseHistory.id.delete(id);
}

function ensureMatch(ctx: Ctx, mapId: string, mode: string): number {
  const key = matchKey(mapId, mode);
  const m = ctx.db.match.key.find(key);
  if (m) return m.id;
  return ctx.db.match.insert({ id: 0, key, mapId, mode }).id;
}

function matchMode(ctx: Ctx, matchId: number): string {
  return ctx.db.match.id.find(matchId)?.mode ?? DEFAULT_MODE;
}

function resetMoveState(ctx: Ctx, identity: Identity): void {
  const w = newMoveWindow();
  const row = { identity, stamina: w.stamina, sinceDrainMs: w.sinceDrainMs, winDist: 0, winMs: 0, crouchMs: 0, elevatedMs: 0, budgetStart: 0n, budgetCount: 0, lastHistAt: 0n };
  if (ctx.db.moveState.identity.find(identity)) ctx.db.moveState.identity.update(row);
  else ctx.db.moveState.insert(row);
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
    teleportSeq: cur?.teleportSeq ?? 0,
    atMicros: nowUs(ctx),
  };
  if (cur) ctx.db.pose.identity.update(row);
  else ctx.db.pose.insert(row);
  clearHistory(ctx, identity);
  pushHistory(ctx, identity, x, y, z, false);
}

function spawnPlayer(ctx: Ctx, p: PlayerRow, map: ServerMap, matchId: number, hint: number, fresh: boolean): PlayerRow {
  const others: { x: number; z: number }[] = [];
  for (const o of ctx.db.pose.matchId.filter(matchId)) {
    if (o.identity.isEqual(p.identity)) continue;
    const op = ctx.db.player.identity.find(o.identity);
    if (op && op.alive) others.push({ x: o.x, z: o.z });
  }
  for (const zr of ctx.db.zombie.matchId.filter(matchId)) if (zr.state !== ZOMBIE_STATE_DEAD) others.push({ x: zr.x, z: zr.z });
  let spawn = hint >= 0 && hint < map.spawns.length ? map.spawns[hint] : undefined;
  if (spawn && others.some(o => Math.hypot(o.x - spawn!.pos[0], o.z - spawn!.pos[2]) < SPAWN_SAFE_RADIUS)) spawn = undefined;
  if (!spawn) spawn = pickSpawn(map, others, p.deaths + p.kills + p.spawnSeq);
  let weaponId = p.weaponId;
  if (weaponId === 0n || !ctx.db.weapon.id.find(weaponId)) weaponId = presetId(ctx, 'pistol');
  const w = weaponStats(ctx.db.weapon.id.find(weaponId));
  const next: PlayerRow = {
    ...p,
    matchId,
    mapId: map.id,
    hp: fresh || p.hp <= 0 ? MAX_HP : p.hp,
    alive: true,
    weaponId,
    spawnSeq: p.spawnSeq + 1,
  };
  ctx.db.player.identity.update(next);
  const c = ensureCombat(ctx, p.identity, w.magSize);
  if (fresh) {
    ctx.db.combat.identity.update({ ...c, ammo: w.magSize, reloadUntil: 0n, equipUntil: 0n });
    clearMagazines(ctx, p.identity);
  }
  writePose(ctx, p.identity, matchId, spawn.pos[0], spawn.pos[1], spawn.pos[2], spawn.yaw, next.spawnSeq, true);
  if (fresh || !ctx.db.moveState.identity.find(p.identity)) resetMoveState(ctx, p.identity);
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
  let next: PlayerRow = { ...v, hp: r.hp, lastDamagedAt: nowUs(ctx) };
  if (r.killed) {
    next = { ...next, alive: false, hp: 0, deaths: v.deaths + 1, lastKiller: selfHit ? '' : attacker.toHexString(), respawnAt: scheduleRespawn(ctx, victimId) };
  }
  ctx.db.player.identity.update(next);
  if (r.killed && !selfHit) {
    const k = ctx.db.player.identity.find(attacker);
    if (k) ctx.db.player.identity.update({ ...k, kills: k.kills + 1, score: k.score + SCORE_PVP_KILL });
  }
  ctx.db.hitEvent.insert({ matchId, attacker, victim: victimId, weaponId, zombieId: 0n, damage, zone, killed: r.killed, hpAfter: next.hp, x: point.x, y: point.y, z: point.z });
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
    zombieId: 0n,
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
    ctx.db.player.identity.update({ ...existing, online: true, connections: existing.connections + 1, lastSeen: nowUs(ctx) });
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
    zombieKills: 0,
    score: 0,
    characterUrl: '',
    lastDamagedAt: 0n,
    lastJoinAt: 0n,
    connections: 1,
    lastSeen: nowUs(ctx),
  });
  pruneOffline(ctx);
});

export const on_disconnect = spacetimedb.clientDisconnected(ctx => {
  const p = ctx.db.player.identity.find(ctx.sender);
  if (!p) return;
  const connections = Math.max(0, p.connections - 1);
  if (connections > 0) {
    ctx.db.player.identity.update({ ...p, connections, lastSeen: nowUs(ctx) });
    return;
  }
  const left = leaveMatch(ctx, p);
  ctx.db.player.identity.update({ ...left, online: false, connections: 0, lastSeen: nowUs(ctx) });
  if (ctx.db.moveState.identity.find(ctx.sender)) ctx.db.moveState.identity.delete(ctx.sender);
});

export const set_name = spacetimedb.reducer({ name: t.string() }, (ctx, { name }) => {
  const p = requirePlayer(ctx);
  ctx.db.player.identity.update({ ...p, name: sanitizePlayerName(name, p.name) });
});

function joinMatch(ctx: Ctx, mapId: string, mode: string, spawnHint: number): void {
  const map = mapFor(mapId);
  if (!map) throw new SenderError(`unknown map ${mapId}`);
  if (!isGameMode(mode)) throw new SenderError(`unknown mode ${mode}`);
  let p = requirePlayer(ctx);
  const now = nowUs(ctx);
  const prevMode = p.matchId !== 0 ? matchMode(ctx, p.matchId) : '';
  if (p.matchId !== 0 && p.mapId === map.id && prevMode === mode) {
    if (!p.alive) throw new SenderError('wait for respawn');
    return;
  }
  if (!p.alive && p.matchId !== 0) throw new SenderError('wait for respawn');
  if (now < p.respawnAt.microsSinceUnixEpoch) throw new SenderError('wait for respawn');
  if (p.lastDamagedAt > 0n && now - p.lastDamagedAt < msToUs(COMBAT_LOCK_MS)) throw new SenderError('in combat');
  if (p.lastJoinAt > 0n && now - p.lastJoinAt < msToUs(JOIN_COOLDOWN_MS)) throw new SenderError('joining too fast');
  if (p.matchId !== 0) p = leaveMatch(ctx, p);
  const matchId = ensureMatch(ctx, map.id, mode);
  const spawned = spawnPlayer(ctx, { ...p, lastJoinAt: now }, map, matchId, spawnHint, p.spawnSeq === 0 || p.hp <= 0);
  ctx.db.player.identity.update({ ...spawned, lastJoinAt: now });
  if (modeHasZombies(mode) && navFor(map)) {
    ensureWave(ctx, matchId);
    ensureZombieTimer(ctx);
  }
}

export const join_match = spacetimedb.reducer({ mapId: t.string(), spawnHint: t.i32() }, (ctx, { mapId, spawnHint }) => {
  joinMatch(ctx, mapId, DEFAULT_MODE, spawnHint);
});

export const join_match_mode = spacetimedb.reducer({ mapId: t.string(), mode: t.string(), spawnHint: t.i32() }, (ctx, { mapId, mode, spawnHint }) => {
  joinMatch(ctx, mapId, mode, spawnHint);
});

export const redeploy = spacetimedb.reducer({ spawnHint: t.i32() }, (ctx, { spawnHint }) => {
  const p = requirePlayer(ctx);
  const map = mapFor(p.mapId);
  if (p.matchId === 0 || !map) throw new SenderError('not in a match');
  if (!p.alive) throw new SenderError('wait for respawn');
  const now = nowUs(ctx);
  if (p.lastDamagedAt > 0n && now - p.lastDamagedAt < msToUs(COMBAT_LOCK_MS)) throw new SenderError('in combat');
  if (p.lastJoinAt > 0n && now - p.lastJoinAt < msToUs(JOIN_COOLDOWN_MS)) throw new SenderError('redeploying too fast');
  const spawned = spawnPlayer(ctx, p, map, p.matchId, spawnHint, false);
  ctx.db.player.identity.update({ ...spawned, lastJoinAt: now });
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
    const now = nowUs(ctx);
    let ms = ctx.db.moveState.identity.find(ctx.sender);
    if (!ms) {
      resetMoveState(ctx, ctx.sender);
      ms = ctx.db.moveState.identity.find(ctx.sender)!;
    }
    if (now - ms.budgetStart >= 1_000_000n) ms = { ...ms, budgetStart: now, budgetCount: 0 };
    if (ms.budgetCount >= POSE_BUDGET_PER_S) {
      ctx.db.moveState.identity.update(ms);
      return;
    }
    ms = { ...ms, budgetCount: ms.budgetCount + 1 };
    const dtMs = usToMs(now - cur.atMicros);
    const reject = (state: typeof ms) => {
      ctx.db.moveState.identity.update(state);
      ctx.db.pose.identity.update({ ...cur, seq: a.seq, correction: cur.correction + 1, atMicros: now });
    };
    const verdict = checkMove(map, cur, a, dtMs);
    if (verdict === 'out_of_bounds') {
      ctx.db.moveState.identity.update(ms);
      selfKill(ctx, p);
      ctx.db.pose.identity.update({ ...cur, seq: a.seq, correction: cur.correction + 1 });
      return;
    }
    if (verdict === 'too_fast' || verdict === 'bad') {
      reject(ms);
      return;
    }
    const crouch = (a.flags & POSE_FLAG_CROUCH) !== 0;
    if (verdict === 'teleport') {
      ctx.db.moveState.identity.update({ ...ms, winDist: 0, winMs: 0, elevatedMs: 0 });
      ctx.db.pose.identity.update({ ...cur, x: a.x, y: a.y, z: a.z, yaw: a.yaw, pitch: a.pitch, flags: a.flags, seq: a.seq, teleportSeq: cur.teleportSeq + 1, atMicros: now });
      clearHistory(ctx, ctx.sender);
      pushHistory(ctx, ctx.sender, a.x, a.y, a.z, crouch);
      return;
    }
    if (sweepBlocked(map, cur, a)) {
      reject(ms);
      return;
    }
    const w = { stamina: ms.stamina, sinceDrainMs: ms.sinceDrainMs, winDist: ms.winDist, winMs: ms.winMs, crouchMs: ms.crouchMs };
    const r = trackMove(w, Math.hypot(a.x - cur.x, a.z - cur.z), dtMs, crouch, (a.flags & POSE_FLAG_GROUNDED) !== 0);
    const elevatedMs = trackElevation(navFor(map), a, ms.elevatedMs, dtMs);
    const nextMs = { ...ms, ...w, elevatedMs };
    if (r.verdict === 'too_fast' || elevatedMs > MAX_ELEVATED_MS) {
      reject({ ...nextMs, elevatedMs: 0 });
      return;
    }
    ctx.db.moveState.identity.update(nextMs);
    ctx.db.pose.identity.update({ ...cur, x: a.x, y: a.y, z: a.z, yaw: a.yaw, pitch: a.pitch, flags: a.flags, seq: a.seq, atMicros: now });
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
    const claimed = { x: a.ox, y: a.oy, z: a.oz };
    const dir: V3 = { x: a.dx, y: a.dy, z: a.dz };
    const crouch = cur ? (cur.flags & POSE_FLAG_CROUCH) !== 0 : false;
    const eye = cur ? eyeOf(cur, crouch) : claimed;
    if (c.equipUntil > now) throw new SenderError('fire rejected: equipping');
    const verdict = validateFire(
      { alive: p.alive, inMatch: p.matchId !== 0 && !!map && !!cur, ammo: c.ammo, reloading: c.reloadUntil > 0n, lastFireMs: usToMs(c.lastFireAt), nowMs: usToMs(now) },
      w,
      claimed,
      eye,
      dir,
    );
    if (verdict !== 'ok' || !map || !cur) throw new SenderError(`fire rejected: ${verdict}`);
    const origin = { x: eye.x, y: eye.y, z: eye.z };
    const seed = shotSeed(ctx.sender.toHexString(), c.shotsFired);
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
        if (w.spreadDeg > 0) spreadDirection(dir, w.spreadDeg, seed, i, pd);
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
          travelled: 0,
          statsJson: JSON.stringify(w),
        });
      }
      ensureProjectileTimer(ctx);
      ctx.db.shotEvent.insert({ matchId: p.matchId, shooter: ctx.sender, weaponId: p.weaponId, ox: origin.x, oy: origin.y, oz: origin.z, dx: dir.x, dy: dir.y, dz: dir.z, dist: 0 });
      return;
    }
    const mode = matchMode(ctx, p.matchId);
    const targets: Target[] = [];
    if (modeHasPvp(mode)) {
      for (const o of ctx.db.pose.matchId.filter(p.matchId)) {
        if (o.identity.isEqual(ctx.sender)) continue;
        const op = ctx.db.player.identity.find(o.identity);
        if (!op || !op.alive) continue;
        targets.push({ id: o.identity.toHexString(), history: historyOf(ctx, o.identity) });
      }
    }
    if (modeHasZombies(mode)) targets.push(...zombieTargets(ctx, p.matchId));
    const hits = resolveHitscan(w, origin, dir, a.maxDist, seed, targets, rewindTime(usToMs(now), a.viewDelayMs), map.occluders);
    let shotDist = Math.min(w.range, a.maxDist > 0 ? a.maxDist : w.range);
    for (const h of hits) {
      shotDist = Math.min(shotDist, h.dist);
      if (h.id.startsWith('z:')) {
        damageZombie(ctx, ctx.sender, BigInt(h.id.slice(2)), p.weaponId, h.damage, h.zone, h.point, p.matchId);
        continue;
      }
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

export const set_forge_key = spacetimedb.reducer({ key: t.string() }, (ctx, { key }) => {
  if (key.length < 32 || key.length > 256) throw new SenderError('forge key must be 32 to 256 characters');
  const cur = ctx.db.forgeKey.id.find(1);
  if (cur && !cur.setter.isEqual(ctx.sender)) throw new SenderError('forge key is already set by another identity');
  if (cur) ctx.db.forgeKey.id.update({ ...cur, key });
  else ctx.db.forgeKey.insert({ id: 1, key, setter: ctx.sender });
});

function requireReceipt(ctx: Ctx, kind: 'weapon' | 'character', receipt: string, glbUrl: string, generator: string, payload: string): void {
  const k = ctx.db.forgeKey.id.find(1);
  if (!k) throw new SenderError('forge receipts are not configured on this server');
  const verdict = verifyReceipt(k.key, receipt, { kind, owner: ctx.sender.toHexString(), glbUrl, generator, payload }, usToMs(nowUs(ctx)));
  if (verdict !== 'ok') throw new SenderError(`forge receipt ${verdict}`);
}

export const register_weapon = spacetimedb.reducer(
  { name: t.string(), statsJson: t.string(), glbUrl: t.string(), generator: t.string(), prompt: t.string(), receipt: t.string() },
  (ctx, a) => {
    requirePlayer(ctx);
    if (a.statsJson.length > 8000) throw new SenderError('stats too large');
    if (!validGlbUrl(a.glbUrl) || !a.glbUrl) throw new SenderError('bad glb url');
    requireReceipt(ctx, 'weapon', a.receipt, a.glbUrl, a.generator, a.statsJson);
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
    pruneWeapons(ctx);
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

function equipOwned(ctx: Ctx, p: PlayerRow, weaponId: bigint): void {
  if (p.weaponId === weaponId) return;
  const row = ctx.db.weapon.id.find(weaponId);
  if (!row) throw new SenderError('no such weapon');
  if (!row.isPreset && !row.owner.isEqual(p.identity)) throw new SenderError('not your weapon');
  const now = nowUs(ctx);
  const oldStats = weaponStats(ctx.db.weapon.id.find(p.weaponId));
  const w = weaponStats(row);
  let c = ensureCombat(ctx, p.identity, w.magSize);
  c = refreshReload(ctx, c, oldStats);
  const hex = p.identity.toHexString();
  const oldKey = `${hex}:${p.weaponId}`;
  const saved = { key: oldKey, identity: p.identity, ammo: c.ammo, reloadUntil: c.reloadUntil };
  if (ctx.db.magazine.key.find(oldKey)) ctx.db.magazine.key.update(saved);
  else ctx.db.magazine.insert(saved);
  const mag = ctx.db.magazine.key.find(`${hex}:${weaponId}`);
  let ammo = mag ? Math.min(mag.ammo, w.magSize) : w.magSize;
  let reloadUntil = mag ? mag.reloadUntil : 0n;
  if (reloadUntil > 0n && reloadUntil <= now) {
    ammo = w.magSize;
    reloadUntil = 0n;
  }
  ctx.db.player.identity.update({ ...p, weaponId });
  ctx.db.combat.identity.update({ ...c, ammo, reloadUntil, equipUntil: now + msToUs(EQUIP_MS) });
}

export const equip_weapon = spacetimedb.reducer({ weaponId: t.u64() }, (ctx, { weaponId }) => {
  equipOwned(ctx, requirePlayer(ctx), weaponId);
});

export const respawn_tick = spacetimedb.reducer({ onSchedule: respawnTimer }, { timer: respawnTimer.rowType }, (ctx, { timer }) => {
  requireScheduler(ctx);
  const row = ctx.db.respawnTimer.scheduledId.find(timer.scheduledId);
  if (row) ctx.db.respawnTimer.scheduledId.delete(timer.scheduledId);
  const p = ctx.db.player.identity.find(timer.target);
  if (!p || p.alive || p.matchId === 0 || !p.online) return;
  const map = mapFor(p.mapId);
  if (!map) return;
  spawnPlayer(ctx, p, map, p.matchId, -1, true);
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
    const w = projectileStats(pr.statsJson);
    if (!map || usToMs(now - pr.bornAt) > PROJECTILE_TTL_MS || pr.travelled >= w.range) {
      ctx.db.projectile.id.delete(pr.id);
      continue;
    }
    let players = byMatch.get(pr.matchId);
    if (!players) {
      const mode = m?.mode ?? DEFAULT_MODE;
      players = modeHasPvp(mode) ? livePoses(ctx, pr.matchId) : livePoses(ctx, pr.matchId).filter(lp => lp.id === pr.owner.toHexString());
      if (modeHasZombies(mode)) for (const zr of ctx.db.zombie.matchId.filter(pr.matchId)) if (zr.state !== ZOMBIE_STATE_DEAD) players.push({ id: `z:${zr.id}`, x: zr.x, y: zr.y, z: zr.z, crouch: false });
      byMatch.set(pr.matchId, players);
    }
    const ownerHex = pr.owner.toHexString();
    const step = stepProjectile(pr, dt, ownerHex, players, map);
    const stepLen = Math.hypot(step.x - pr.x, step.y - pr.y, step.z - pr.z);
    if (step.kind === 'fly') {
      ctx.db.projectile.id.update({ ...pr, x: step.x, y: step.y, z: step.z, travelled: pr.travelled + stepLen });
      continue;
    }
    ctx.db.projectile.id.delete(pr.id);
    const at = { x: step.x, y: step.y, z: step.z };
    const travelled = pr.travelled + stepLen;
    if (step.victim) {
      const zone = step.zone || HIT_ZONE_BODY;
      if (step.victim.startsWith('z:')) damageZombie(ctx, pr.owner, BigInt(step.victim.slice(2)), pr.weaponId, hitDamage(w, travelled, zone), zone, at, pr.matchId);
      else {
        const vid = identityByHex(ctx, pr.matchId, step.victim);
        if (vid) dealDamage(ctx, pr.owner, vid, pr.weaponId, hitDamage(w, travelled, zone), zone, at, pr.matchId);
      }
    }
    for (const s of splashTargets(w, at, players, step.victim, map.occluders)) {
      if (s.id.startsWith('z:')) {
        damageZombie(ctx, pr.owner, BigInt(s.id.slice(2)), pr.weaponId, s.damage, HIT_ZONE_BODY, at, pr.matchId);
        continue;
      }
      const vid = identityByHex(ctx, pr.matchId, s.id);
      const dmg = s.id === ownerHex ? s.damage * 0.5 : s.damage;
      if (vid) dealDamage(ctx, pr.owner, vid, pr.weaponId, dmg, HIT_ZONE_BODY, at, pr.matchId);
    }
    byMatch.delete(pr.matchId);
  }
  if (ctx.db.projectile.count() === 0n) ctx.db.projectileTimer.scheduledId.delete(timer.scheduledId);
});

function zombieTargets(ctx: Ctx, matchId: number): Target[] {
  const out: Target[] = [];
  for (const zr of ctx.db.zombie.matchId.filter(matchId)) {
    if (zr.state === ZOMBIE_STATE_DEAD) continue;
    const b = ctx.db.zombieBrain.id.find(zr.id);
    const history = b ? decodeHistory(b.hist) : [];
    if (history.length === 0 || history[history.length - 1]!.t < usToMs(zr.atMicros)) history.push({ t: usToMs(zr.atMicros), x: zr.x, y: zr.y, z: zr.z, crouch: false });
    out.push({ id: `z:${zr.id}`, history });
  }
  return out;
}

function waveRow(ctx: Ctx, matchId: number): WaveRow | null {
  return ctx.db.wave.matchId.find(matchId) ?? null;
}

function ensureWave(ctx: Ctx, matchId: number): WaveRow {
  const w = waveRow(ctx, matchId);
  if (w) return w;
  return ctx.db.wave.insert({
    matchId,
    wave: 0,
    phase: WAVE_PHASE_IDLE,
    phaseEndsAt: 0n,
    toSpawn: 0,
    alive: 0,
    killed: 0,
    lastSpawnAt: 0n,
    hp: 0,
    speed: 0,
    damage: 0,
    spawned: 0,
  });
}

function ensureZombieTimer(ctx: Ctx): void {
  for (const _ of ctx.db.zombieTimer.iter()) return;
  ctx.db.zombieTimer.insert({ scheduledId: 0n, scheduledAt: ScheduleAt.interval(msToUs(ZOMBIE_TICK_MS)) });
}

function clearZombies(ctx: Ctx, matchId: number): void {
  const ids: bigint[] = [];
  for (const zr of ctx.db.zombie.matchId.filter(matchId)) ids.push(zr.id);
  for (const id of ids) {
    ctx.db.zombie.id.delete(id);
    if (ctx.db.zombieBrain.id.find(id)) ctx.db.zombieBrain.id.delete(id);
  }
}

function damageZombie(ctx: Ctx, attacker: Identity, zombieId: bigint, weaponId: bigint, damage: number, zone: number, point: { x: number; y: number; z: number }, matchId: number): void {
  const zr = ctx.db.zombie.id.find(zombieId);
  if (!zr || zr.matchId !== matchId || zr.state === ZOMBIE_STATE_DEAD || damage <= 0) return;
  const r = applyDamage(zr.hp, damage);
  const now = nowUs(ctx);
  ctx.db.zombie.id.update({ ...zr, hp: r.hp, state: r.killed ? ZOMBIE_STATE_DEAD : zr.state, atMicros: r.killed ? now : zr.atMicros });
  ctx.db.zombieHit.insert({ matchId, attacker, zombieId, weaponId, damage, zone, killed: r.killed, x: point.x, y: point.y, z: point.z });
  if (!r.killed) return;
  const k = ctx.db.player.identity.find(attacker);
  if (k) ctx.db.player.identity.update({ ...k, zombieKills: k.zombieKills + 1, score: k.score + SCORE_ZOMBIE_KILL + (zone === HIT_ZONE_HEAD ? SCORE_ZOMBIE_HEADSHOT_BONUS : 0) });
  const w = waveRow(ctx, matchId);
  if (w) ctx.db.wave.matchId.update({ ...w, killed: w.killed + 1, alive: Math.max(0, w.alive - 1) });
}

function zombieAttack(ctx: Ctx, zr: ZombieRow, victimHex: string, damage: number): void {
  const victim = identityByHex(ctx, zr.matchId, victimHex);
  if (!victim) return;
  const v = ctx.db.player.identity.find(victim);
  if (!v || !v.alive || v.matchId !== zr.matchId) return;
  const r = applyDamage(v.hp, damage);
  let next: PlayerRow = { ...v, hp: r.hp, lastDamagedAt: nowUs(ctx) };
  if (r.killed) next = { ...next, alive: false, hp: 0, deaths: v.deaths + 1, lastKiller: 'zombie', respawnAt: scheduleRespawn(ctx, victim) };
  ctx.db.player.identity.update(next);
  const ps = ctx.db.pose.identity.find(victim);
  const at = { x: ps?.x ?? zr.x, y: (ps?.y ?? zr.y) + 1.1, z: ps?.z ?? zr.z };
  ctx.db.hitEvent.insert({ matchId: zr.matchId, attacker: ctx.identity, victim, weaponId: 0n, zombieId: zr.id, damage, zone: HIT_ZONE_BODY, killed: r.killed, hpAfter: next.hp, x: at.x, y: at.y, z: at.z });
  logHit(ctx, zr.matchId, ctx.identity, victim, 0n, damage, HIT_ZONE_BODY, r.killed, next.hp);
}

function spawnZombie(ctx: Ctx, m: MatchRow, map: ServerMap, w: WaveRow, players: readonly ZTarget[]): boolean {
  const g = navFor(map);
  if (!g) return false;
  const salt = w.wave * 1009 + w.spawned * 31 + m.id * 7;
  const spot = pickZombieSpawn(map, players, salt);
  if (!spot) return false;
  const at = jitterSpawn(g, spot, salt);
  const now = nowUs(ctx);
  const speed = Math.round(w.speed * (0.85 + hash01(salt + 3) * 0.3) * 100) / 100;
  const kind = Math.floor(hash01(salt + 5) * 4);
  const row = ctx.db.zombie.insert({ id: 0n, matchId: m.id, x: at.x, y: at.y, z: at.z, yaw: hash01(salt + 9) * Math.PI * 2 - Math.PI, hp: w.hp, maxHp: w.hp, speed, state: ZOMBIE_STATE_WALK, kind, atMicros: now });
  ctx.db.zombieBrain.insert({ id: row.id, node: at.node, path: '', pathIdx: 0, target: '', repathAt: 0n, lastAttackAt: 0n, damage: w.damage, hist: pushHistorySample('', usToMs(now), at.x, at.y, at.z) });
  return true;
}

function tickMatchZombies(ctx: Ctx, m: MatchRow, map: ServerMap): void {
  const now = nowUs(ctx);
  const nowMs = usToMs(now);
  let inMatch = 0;
  const players: ZTarget[] = [];
  for (const ps of ctx.db.pose.matchId.filter(m.id)) {
    const pl = ctx.db.player.identity.find(ps.identity);
    if (!pl || pl.matchId !== m.id) continue;
    inMatch++;
    if (pl.alive) players.push({ id: ps.identity.toHexString(), x: ps.x, y: ps.y, z: ps.z });
  }
  let w = ensureWave(ctx, m.id);
  if (inMatch === 0) {
    clearZombies(ctx, m.id);
    ctx.db.wave.matchId.update({ ...w, wave: 0, phase: WAVE_PHASE_IDLE, toSpawn: 0, alive: 0, killed: 0, spawned: 0, phaseEndsAt: 0n });
    return;
  }
  if (w.phase === WAVE_PHASE_IDLE) {
    w = { ...w, phase: WAVE_PHASE_INTERMISSION, phaseEndsAt: now + msToUs(WAVE_FIRST_DELAY_MS) };
    ctx.db.wave.matchId.update(w);
  }
  if (w.phase === WAVE_PHASE_INTERMISSION && now >= w.phaseEndsAt) {
    const spec = waveSpec(w.wave + 1, inMatch);
    w = { ...w, wave: spec.wave, phase: WAVE_PHASE_ACTIVE, toSpawn: spec.count, spawned: 0, hp: spec.hp, speed: spec.speed, damage: spec.damage, lastSpawnAt: 0n, phaseEndsAt: 0n };
    ctx.db.wave.matchId.update(w);
  }
  const g = navFor(map);
  const bodies: ZombieRow[] = [];
  const corpses: bigint[] = [];
  for (const zr of ctx.db.zombie.matchId.filter(m.id)) {
    if (zr.state === ZOMBIE_STATE_DEAD) {
      if (usToMs(now - zr.atMicros) > ZOMBIE_CORPSE_MS) corpses.push(zr.id);
      continue;
    }
    bodies.push(zr);
  }
  for (const id of corpses) {
    ctx.db.zombie.id.delete(id);
    if (ctx.db.zombieBrain.id.find(id)) ctx.db.zombieBrain.id.delete(id);
  }
  if (w.phase === WAVE_PHASE_ACTIVE) {
    if (w.toSpawn > 0 && bodies.length < ZOMBIE_MAX_ALIVE && usToMs(now - w.lastSpawnAt) >= ZOMBIE_SPAWN_INTERVAL_MS && spawnZombie(ctx, m, map, w, players)) {
      w = { ...w, toSpawn: w.toSpawn - 1, spawned: w.spawned + 1, alive: bodies.length + 1, lastSpawnAt: now };
      ctx.db.wave.matchId.update(w);
    } else if (w.alive !== bodies.length) {
      w = { ...w, alive: bodies.length };
      ctx.db.wave.matchId.update(w);
    }
    if (w.toSpawn === 0 && bodies.length === 0) {
      for (const p of players) {
        const id = identityByHex(ctx, m.id, p.id);
        const pl = id ? ctx.db.player.identity.find(id) : null;
        if (pl) ctx.db.player.identity.update({ ...pl, score: pl.score + SCORE_WAVE_CLEAR });
      }
      w = { ...w, phase: WAVE_PHASE_INTERMISSION, phaseEndsAt: now + msToUs(WAVE_INTERMISSION_MS), alive: 0 };
      ctx.db.wave.matchId.update(w);
    }
  }
  if (!g) return;
  const dt = ZOMBIE_TICK_MS / 1000;
  const grid = new SpatialHash(1);
  for (let i = 0; i < bodies.length; i++) grid.insert(i, bodies[i]!.x, bodies[i]!.z);
  const positions = bodies.map(b => ({ x: b.x, z: b.z }));
  const near: { x: number; z: number }[] = [];
  for (let i = 0; i < bodies.length; i++) {
    const zr = bodies[i]!;
    const br = ctx.db.zombieBrain.id.find(zr.id);
    if (!br) continue;
    const body = { x: zr.x, y: zr.y, z: zr.z, yaw: zr.yaw, speed: zr.speed };
    const brain = { node: br.node, path: decodePath(br.path), pathIdx: br.pathIdx, target: br.target, repathAt: usToMs(br.repathAt), lastAttackAt: usToMs(br.lastAttackAt) };
    const target = chooseTarget(body, br.target, players);
    near.length = 0;
    grid.query(zr.x, zr.z, j => {
      if (j !== i) near.push(positions[j]!);
    });
    const res = stepZombie(g, body, brain, target, near, nowMs, dt, Number(zr.id % 100000n));
    positions[i] = { x: body.x, z: body.z };
    const state = res.attacking ? ZOMBIE_STATE_ATTACK : ZOMBIE_STATE_WALK;
    const moved = res.moved || state !== zr.state || body.yaw !== zr.yaw;
    if (moved) ctx.db.zombie.id.update({ ...zr, x: body.x, y: body.y, z: body.z, yaw: body.yaw, state, atMicros: now });
    const path = res.repathed ? encodePath(brain.path) : br.path;
    const hist = res.moved ? pushHistorySample(br.hist, nowMs, body.x, body.y, body.z) : br.hist;
    const repathAt = msToUs(brain.repathAt);
    const lastAttackAt = msToUs(brain.lastAttackAt);
    if (brain.node !== br.node || path !== br.path || brain.pathIdx !== br.pathIdx || brain.target !== br.target || repathAt !== br.repathAt || lastAttackAt !== br.lastAttackAt || hist !== br.hist) {
      ctx.db.zombieBrain.id.update({ ...br, node: brain.node, path, pathIdx: brain.pathIdx, target: brain.target, repathAt, lastAttackAt, hist });
    }
    if (res.attack && target) zombieAttack(ctx, zr, target.id, br.damage);
  }
}

export const zombie_tick = spacetimedb.reducer({ onSchedule: zombieTimer }, { timer: zombieTimer.rowType }, (ctx, { timer }) => {
  requireScheduler(ctx);
  let active = 0;
  for (const m of ctx.db.match.iter()) {
    if (!modeHasZombies(m.mode)) continue;
    const map = mapFor(m.mapId);
    if (!map || !navFor(map)) continue;
    const w = waveRow(ctx, m.id);
    let hasPlayers = false;
    for (const _ of ctx.db.pose.matchId.filter(m.id)) {
      hasPlayers = true;
      break;
    }
    if (!hasPlayers && (!w || w.phase === WAVE_PHASE_IDLE)) continue;
    tickMatchZombies(ctx, m, map);
    if (hasPlayers) active++;
  }
  if (active === 0) ctx.db.zombieTimer.scheduledId.delete(timer.scheduledId);
});

export const set_character = spacetimedb.reducer({ glbUrl: t.string() }, (ctx, { glbUrl }) => {
  const p = requirePlayer(ctx);
  if (!validCharacterUrl(glbUrl)) throw new SenderError('bad character url');
  ctx.db.player.identity.update({ ...p, characterUrl: glbUrl });
});

const CHARACTERS_PER_OWNER = 30;

export const register_character = spacetimedb.reducer(
  { name: t.string(), glbUrl: t.string(), generator: t.string(), prompt: t.string(), equip: t.bool(), receipt: t.string() },
  (ctx, a) => {
    const p = requirePlayer(ctx);
    if (!a.glbUrl || !validCharacterUrl(a.glbUrl)) throw new SenderError('bad character url');
    requireReceipt(ctx, 'character', a.receipt, a.glbUrl, a.generator, a.name);
    const mine: bigint[] = [];
    for (const c of ctx.db.character.owner.filter(ctx.sender)) mine.push(c.id);
    mine.sort((x, y) => (x < y ? -1 : 1));
    while (mine.length >= CHARACTERS_PER_OWNER) ctx.db.character.id.delete(mine.shift()!);
    ctx.db.character.insert({
      id: 0n,
      owner: ctx.sender,
      name: sanitizePlayerName(a.name, 'Corgi'),
      glbUrl: a.glbUrl,
      generator: a.generator.replace(/[^a-z0-9:-]/gi, '').slice(0, 32) || 'unknown',
      prompt: a.prompt.slice(0, 400),
    });
    if (a.equip) ctx.db.player.identity.update({ ...p, characterUrl: a.glbUrl });
  },
);

export const equip_character = spacetimedb.reducer({ characterId: t.u64() }, (ctx, { characterId }) => {
  const p = requirePlayer(ctx);
  if (characterId === 0n) {
    ctx.db.player.identity.update({ ...p, characterUrl: '' });
    return;
  }
  const c = ctx.db.character.id.find(characterId);
  if (!c) throw new SenderError('no such character');
  ctx.db.player.identity.update({ ...p, characterUrl: c.glbUrl });
});

function projectileStats(json: string): WeaponStats {
  try {
    return clampWeapon(JSON.parse(json));
  } catch {
    return presetWeapon('pistol');
  }
}

function pruneWeapons(ctx: Ctx): void {
  if (ctx.db.weapon.count() < BigInt(WEAPONS_GLOBAL_CAP)) return;
  const equipped = new Set<bigint>();
  for (const pl of ctx.db.player.iter()) equipped.add(pl.weaponId);
  const victims: WeaponRow[] = [];
  for (const w of ctx.db.weapon.iter()) if (!w.isPreset && !equipped.has(w.id)) victims.push(w);
  victims.sort((x, y) => (x.id < y.id ? -1 : 1));
  const drop = Math.max(1, Math.floor(WEAPONS_GLOBAL_CAP / 20));
  for (const w of victims.slice(0, drop)) ctx.db.weapon.id.delete(w.id);
}

const OFFLINE_TTL_US = 7n * 24n * 3600n * 1_000_000n;

function pruneOffline(ctx: Ctx): void {
  const now = nowUs(ctx);
  const stale: Identity[] = [];
  for (const pl of ctx.db.player.iter()) if (!pl.online && pl.lastSeen > 0n && now - pl.lastSeen > OFFLINE_TTL_US) stale.push(pl.identity);
  for (const id of stale.slice(0, 50)) {
    ctx.db.player.identity.delete(id);
    if (ctx.db.combat.identity.find(id)) ctx.db.combat.identity.delete(id);
    clearMagazines(ctx, id);
    const mine: bigint[] = [];
    for (const w of ctx.db.weapon.owner.filter(id)) if (!w.isPreset) mine.push(w.id);
    for (const w of mine) ctx.db.weapon.id.delete(w);
  }
}

function crateCost(ctx: Ctx): number {
  return ctx.db.crateConfig.id.find(1)?.cost ?? CRATE_COST;
}

function crateSpent(ctx: Ctx, identity: Identity): number {
  return ctx.db.cratePurse.identity.find(identity)?.spent ?? 0;
}

function adjustPurse(ctx: Ctx, identity: Identity, delta: number): void {
  const cur = ctx.db.cratePurse.identity.find(identity);
  const spent = Math.max(0, Math.min(0xffffffff, (cur?.spent ?? 0) + delta));
  if (cur) ctx.db.cratePurse.identity.update({ ...cur, spent });
  else ctx.db.cratePurse.insert({ identity, spent });
}

function scheduleCrate(ctx: Ctx, useId: bigint, atUs: bigint): void {
  ctx.db.crateTimer.insert({ scheduledId: 0n, scheduledAt: ScheduleAt.time(atUs), useId });
}

function requireOpenerUse(ctx: Ctx, useId: bigint): CrateUseRow {
  const u = ctx.db.crateUse.id.find(useId);
  if (!u) throw new SenderError('no such crate use');
  if (!u.opener.isEqual(ctx.sender)) throw new SenderError('not your crate');
  return u;
}

function endCrate(ctx: Ctx, u: CrateUseRow, phase: number): CrateUseRow {
  const next = { ...u, phase, endedAt: nowUs(ctx) };
  ctx.db.crateUse.id.update(next);
  return next;
}

function failCrate(ctx: Ctx, u: CrateUseRow, stage: string): void {
  endCrate(ctx, { ...u, stage }, CRATE_PHASE_FAILED);
  if (u.cost > 0) adjustPurse(ctx, u.opener, -u.cost);
}

function sinkCrate(ctx: Ctx, u: CrateUseRow): void {
  endCrate(ctx, u, CRATE_PHASE_SUNK);
  if (u.weaponId === 0n) return;
  for (const pl of ctx.db.player.iter()) if (pl.weaponId === u.weaponId) return;
  const w = ctx.db.weapon.id.find(u.weaponId);
  if (w && !w.isPreset) ctx.db.weapon.id.delete(u.weaponId);
}

function playerPos(ctx: Ctx, identity: Identity): { x: number; y: number; z: number } | null {
  const ps = ctx.db.pose.identity.find(identity);
  return ps ? { x: ps.x, y: ps.y, z: ps.z } : null;
}

export const set_crate_config = spacetimedb.reducer({ cost: t.u32() }, (ctx, { cost }) => {
  const k = ctx.db.forgeKey.id.find(1);
  if (!k || !k.setter.isEqual(ctx.sender)) throw new SenderError('only the forge operator can configure crates');
  if (cost > CRATE_MAX_COST) throw new SenderError('crate cost too high');
  const cur = ctx.db.crateConfig.id.find(1);
  if (cur) ctx.db.crateConfig.id.update({ ...cur, cost });
  else ctx.db.crateConfig.insert({ id: 1, cost });
});

export const open_crate = spacetimedb.reducer({ crateIdx: t.u8() }, (ctx, { crateIdx }) => {
  const p = requirePlayer(ctx);
  const now = nowUs(ctx);
  const spot = p.matchId !== 0 ? crateSpot(p.mapId, crateIdx) : undefined;
  const mine: CrateUseRow[] = [];
  for (const u of ctx.db.crateUse.matchId.filter(p.matchId)) if (u.crateIdx === crateIdx) mine.push(u);
  let busy = false;
  let lastEnd = 0n;
  for (const u of mine) {
    if (crateActive(u.phase)) busy = true;
    else if (u.endedAt > lastEnd) lastEnd = u.endedAt;
  }
  let openerBusy = false;
  for (const u of ctx.db.crateUse.opener.filter(ctx.sender)) if (crateActive(u.phase)) openerBusy = true;
  const cost = crateCost(ctx);
  const cooldownLeftMs = lastEnd > 0n ? Math.max(0, usToMs(lastEnd + msToUs(CRATE_COOLDOWN_MS) - now)) : 0;
  const err = crateOpenError({
    inMatch: p.matchId !== 0,
    alive: p.alive,
    spot,
    pos: playerPos(ctx, ctx.sender),
    busy,
    openerBusy,
    cooldownLeftMs,
    points: p.score - Math.min(p.score, crateSpent(ctx, ctx.sender)),
    cost,
  });
  if (err) throw new SenderError(err);
  for (const u of mine) ctx.db.crateUse.id.delete(u.id);
  if (cost > 0) adjustPurse(ctx, ctx.sender, cost);
  const seed = crateSeed([now, ctx.sender.toHexString(), p.matchId, crateIdx]);
  const row = ctx.db.crateUse.insert({
    id: 0n,
    matchId: p.matchId,
    crateIdx,
    opener: ctx.sender,
    seed,
    phase: CRATE_PHASE_FORGING,
    stage: 'opening',
    etaMs: 0,
    stageAt: now,
    prompt: '',
    conceptUrl: '',
    source: '',
    weaponId: 0n,
    cost,
    startedAt: now,
    readyAt: 0n,
    expiresAt: 0n,
    endedAt: 0n,
  });
  scheduleCrate(ctx, row.id, now + msToUs(CRATE_FORGE_TIMEOUT_MS));
});

export const crate_stage = spacetimedb.reducer(
  { useId: t.u64(), stage: t.string(), etaMs: t.u32(), conceptUrl: t.string() },
  (ctx, { useId, stage, etaMs, conceptUrl }) => {
    const u = requireOpenerUse(ctx, useId);
    if (u.phase !== CRATE_PHASE_FORGING) return;
    if (!isCrateStage(stage) || stage === 'done') throw new SenderError('bad crate stage');
    if (!validCrateConceptUrl(conceptUrl)) throw new SenderError('bad concept url');
    if (crateStageIndex(stage) < crateStageIndex(u.stage)) return;
    ctx.db.crateUse.id.update({ ...u, stage, etaMs: Math.min(etaMs, 600_000), stageAt: nowUs(ctx), conceptUrl: conceptUrl || u.conceptUrl });
  },
);

export const crate_deliver = spacetimedb.reducer(
  { useId: t.u64(), prompt: t.string(), statsJson: t.string(), glbUrl: t.string(), generator: t.string(), source: t.string(), conceptUrl: t.string(), receipt: t.string() },
  (ctx, a) => {
    const u = requireOpenerUse(ctx, a.useId);
    if (u.phase !== CRATE_PHASE_FORGING) throw new SenderError('crate is not forging');
    if (a.statsJson.length > 8000) throw new SenderError('stats too large');
    if (!a.glbUrl || !validGlbUrl(a.glbUrl)) throw new SenderError('bad glb url');
    if (!isCratePrompt(a.prompt)) throw new SenderError('not a crate prompt');
    if (!validCrateConceptUrl(a.conceptUrl)) throw new SenderError('bad concept url');
    requireReceipt(ctx, 'weapon', a.receipt, a.glbUrl, a.generator, cratePayload(a.useId, u.seed, a.prompt, a.statsJson));
    let raw: unknown;
    try {
      raw = JSON.parse(a.statsJson);
    } catch {
      throw new SenderError('stats are not JSON');
    }
    const stats = clampWeapon(raw);
    const generator = a.generator.replace(/[^a-z0-9:-]/gi, '').slice(0, 32) || 'unknown';
    const source = (CRATE_SOURCES as readonly string[]).includes(a.source) ? a.source : 'live';
    const mine: WeaponRow[] = [];
    for (const w of ctx.db.weapon.owner.filter(ctx.sender)) if (!w.isPreset) mine.push(w);
    if (mine.length >= WEAPONS_PER_OWNER) {
      const equipped = ctx.db.player.identity.find(ctx.sender)?.weaponId ?? 0n;
      mine.sort((x, y) => (x.id < y.id ? -1 : 1));
      const victim = mine.find(w => w.id !== equipped);
      if (victim) ctx.db.weapon.id.delete(victim.id);
    }
    pruneWeapons(ctx);
    const w = ctx.db.weapon.insert({
      id: 0n,
      owner: ctx.sender,
      isPreset: false,
      name: stats.name,
      statsJson: JSON.stringify(stats),
      glbUrl: a.glbUrl,
      generator,
      prompt: a.prompt,
    });
    const now = nowUs(ctx);
    const readyAt = msToUs(crateReadyAt(usToMs(u.startedAt), usToMs(now)));
    const expiresAt = readyAt + msToUs(CRATE_TAKE_WINDOW_MS);
    ctx.db.crateUse.id.update({
      ...u,
      phase: CRATE_PHASE_READY,
      stage: 'done',
      stageAt: now,
      prompt: a.prompt,
      conceptUrl: a.conceptUrl || u.conceptUrl,
      source,
      weaponId: w.id,
      readyAt,
      expiresAt,
    });
    scheduleCrate(ctx, u.id, expiresAt + msToUs(50));
  },
);

export const crate_fail = spacetimedb.reducer({ useId: t.u64() }, (ctx, { useId }) => {
  const u = requireOpenerUse(ctx, useId);
  if (u.phase !== CRATE_PHASE_FORGING) return;
  failCrate(ctx, u, 'failed');
});

export const take_crate = spacetimedb.reducer({ useId: t.u64() }, (ctx, { useId }) => {
  const p = requirePlayer(ctx);
  const u = ctx.db.crateUse.id.find(useId);
  if (!u) throw new SenderError('no such crate use');
  const now = nowUs(ctx);
  const err = crateTakeError({
    isOpener: u.opener.isEqual(ctx.sender),
    phase: u.phase,
    nowMs: usToMs(now),
    readyAtMs: usToMs(u.readyAt),
    expiresAtMs: usToMs(u.expiresAt),
    alive: p.alive && p.matchId === u.matchId,
    spot: crateSpot(p.mapId, u.crateIdx),
    pos: playerPos(ctx, ctx.sender),
  });
  if (err) throw new SenderError(err);
  endCrate(ctx, u, CRATE_PHASE_TAKEN);
  equipOwned(ctx, p, u.weaponId);
});

export const crate_tick = spacetimedb.reducer({ onSchedule: crateTimer }, { timer: crateTimer.rowType }, (ctx, { timer }) => {
  requireScheduler(ctx);
  if (ctx.db.crateTimer.scheduledId.find(timer.scheduledId)) ctx.db.crateTimer.scheduledId.delete(timer.scheduledId);
  const u = ctx.db.crateUse.id.find(timer.useId);
  if (!u) return;
  const now = nowUs(ctx);
  if (u.phase === CRATE_PHASE_FORGING && now >= u.startedAt + msToUs(CRATE_FORGE_TIMEOUT_MS)) failCrate(ctx, u, 'timeout');
  else if (u.phase === CRATE_PHASE_READY && now >= u.expiresAt) sinkCrate(ctx, u);
});
