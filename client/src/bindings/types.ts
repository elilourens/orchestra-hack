import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export const Character = __t.object("Character", {
    id: __t.u64(),
    owner: __t.identity(),
    name: __t.string(),
    glbUrl: __t.string(),
    generator: __t.string(),
    prompt: __t.string(),
});
export type Character = __Infer<typeof Character>;
export const Combat = __t.object("Combat", {
    identity: __t.identity(),
    ammo: __t.u32(),
    reloadUntil: __t.u64(),
    lastFireAt: __t.u64(),
    shotsFired: __t.u32(),
    equipUntil: __t.u64(),
});
export type Combat = __Infer<typeof Combat>;
export const CrateConfig = __t.object("CrateConfig", {
    id: __t.u32(),
    cost: __t.u32(),
});
export type CrateConfig = __Infer<typeof CrateConfig>;
export const CratePurse = __t.object("CratePurse", {
    identity: __t.identity(),
    spent: __t.u32(),
});
export type CratePurse = __Infer<typeof CratePurse>;
export const CrateTimer = __t.object("CrateTimer", {
    scheduledId: __t.u64(),
    scheduledAt: __t.scheduleAt(),
    useId: __t.u64(),
});
export type CrateTimer = __Infer<typeof CrateTimer>;
export const CrateUse = __t.object("CrateUse", {
    id: __t.u64(),
    matchId: __t.u32(),
    crateIdx: __t.u8(),
    opener: __t.identity(),
    seed: __t.u32(),
    phase: __t.u8(),
    stage: __t.string(),
    etaMs: __t.u32(),
    stageAt: __t.u64(),
    prompt: __t.string(),
    conceptUrl: __t.string(),
    source: __t.string(),
    weaponId: __t.u64(),
    cost: __t.u32(),
    startedAt: __t.u64(),
    readyAt: __t.u64(),
    expiresAt: __t.u64(),
    endedAt: __t.u64(),
});
export type CrateUse = __Infer<typeof CrateUse>;
export const ForgeKey = __t.object("ForgeKey", {
    id: __t.u32(),
    key: __t.string(),
    setter: __t.identity(),
});
export type ForgeKey = __Infer<typeof ForgeKey>;
export const HitEvent = __t.object("HitEvent", {
    matchId: __t.u32(),
    attacker: __t.identity(),
    victim: __t.identity(),
    weaponId: __t.u64(),
    zombieId: __t.u64(),
    damage: __t.f32(),
    zone: __t.u8(),
    killed: __t.bool(),
    hpAfter: __t.f32(),
    x: __t.f32(),
    y: __t.f32(),
    z: __t.f32(),
});
export type HitEvent = __Infer<typeof HitEvent>;
export const HitLog = __t.object("HitLog", {
    id: __t.u64(),
    matchId: __t.u32(),
    attacker: __t.identity(),
    victim: __t.identity(),
    weaponId: __t.u64(),
    damage: __t.f32(),
    zone: __t.u8(),
    killed: __t.bool(),
    hpAfter: __t.f32(),
});
export type HitLog = __Infer<typeof HitLog>;
export const Magazine = __t.object("Magazine", {
    key: __t.string(),
    identity: __t.identity(),
    ammo: __t.u32(),
    reloadUntil: __t.u64(),
});
export type Magazine = __Infer<typeof Magazine>;
export const Match = __t.object("Match", {
    id: __t.u32(),
    key: __t.string(),
    mapId: __t.string(),
    mode: __t.string(),
});
export type Match = __Infer<typeof Match>;
export const MoveState = __t.object("MoveState", {
    identity: __t.identity(),
    stamina: __t.f32(),
    sinceDrainMs: __t.f32(),
    winDist: __t.f32(),
    winMs: __t.f32(),
    crouchMs: __t.f32(),
    elevatedMs: __t.f32(),
    budgetStart: __t.u64(),
    budgetCount: __t.u32(),
    lastHistAt: __t.u64(),
});
export type MoveState = __Infer<typeof MoveState>;
export const Player = __t.object("Player", {
    identity: __t.identity(),
    name: __t.string(),
    online: __t.bool(),
    matchId: __t.u32(),
    mapId: __t.string(),
    hp: __t.f32(),
    alive: __t.bool(),
    kills: __t.u32(),
    deaths: __t.u32(),
    weaponId: __t.u64(),
    respawnAt: __t.timestamp(),
    spawnSeq: __t.u32(),
    lastKiller: __t.string(),
    zombieKills: __t.u32(),
    score: __t.u32(),
    characterUrl: __t.string(),
    lastDamagedAt: __t.u64(),
    lastJoinAt: __t.u64(),
    connections: __t.u32(),
    lastSeen: __t.u64(),
});
export type Player = __Infer<typeof Player>;
export const Pose = __t.object("Pose", {
    identity: __t.identity(),
    matchId: __t.u32(),
    x: __t.f32(),
    y: __t.f32(),
    z: __t.f32(),
    yaw: __t.f32(),
    pitch: __t.f32(),
    flags: __t.u8(),
    seq: __t.u32(),
    correction: __t.u32(),
    spawnSeq: __t.u32(),
    teleportSeq: __t.u32(),
    atMicros: __t.u64(),
});
export type Pose = __Infer<typeof Pose>;
export const PoseHistory = __t.object("PoseHistory", {
    id: __t.u64(),
    identity: __t.identity(),
    at: __t.u64(),
    x: __t.f32(),
    y: __t.f32(),
    z: __t.f32(),
    crouch: __t.bool(),
});
export type PoseHistory = __Infer<typeof PoseHistory>;
export const Projectile = __t.object("Projectile", {
    id: __t.u64(),
    matchId: __t.u32(),
    owner: __t.identity(),
    weaponId: __t.u64(),
    x: __t.f32(),
    y: __t.f32(),
    z: __t.f32(),
    vx: __t.f32(),
    vy: __t.f32(),
    vz: __t.f32(),
    bornAt: __t.u64(),
    travelled: __t.f32(),
    statsJson: __t.string(),
});
export type Projectile = __Infer<typeof Projectile>;
export const ProjectileTimer = __t.object("ProjectileTimer", {
    scheduledId: __t.u64(),
    scheduledAt: __t.scheduleAt(),
});
export type ProjectileTimer = __Infer<typeof ProjectileTimer>;
export const RespawnTimer = __t.object("RespawnTimer", {
    scheduledId: __t.u64(),
    scheduledAt: __t.scheduleAt(),
    target: __t.identity(),
});
export type RespawnTimer = __Infer<typeof RespawnTimer>;
export const ShotEvent = __t.object("ShotEvent", {
    matchId: __t.u32(),
    shooter: __t.identity(),
    weaponId: __t.u64(),
    ox: __t.f32(),
    oy: __t.f32(),
    oz: __t.f32(),
    dx: __t.f32(),
    dy: __t.f32(),
    dz: __t.f32(),
    dist: __t.f32(),
});
export type ShotEvent = __Infer<typeof ShotEvent>;
export const Wave = __t.object("Wave", {
    matchId: __t.u32(),
    wave: __t.u32(),
    phase: __t.u8(),
    phaseEndsAt: __t.u64(),
    toSpawn: __t.u32(),
    alive: __t.u32(),
    killed: __t.u32(),
    lastSpawnAt: __t.u64(),
    hp: __t.f32(),
    speed: __t.f32(),
    damage: __t.f32(),
    spawned: __t.u32(),
});
export type Wave = __Infer<typeof Wave>;
export const Weapon = __t.object("Weapon", {
    id: __t.u64(),
    owner: __t.identity(),
    isPreset: __t.bool(),
    name: __t.string(),
    statsJson: __t.string(),
    glbUrl: __t.string(),
    generator: __t.string(),
    prompt: __t.string(),
});
export type Weapon = __Infer<typeof Weapon>;
export const Zombie = __t.object("Zombie", {
    id: __t.u64(),
    matchId: __t.u32(),
    x: __t.f32(),
    y: __t.f32(),
    z: __t.f32(),
    yaw: __t.f32(),
    hp: __t.f32(),
    maxHp: __t.f32(),
    speed: __t.f32(),
    state: __t.u8(),
    kind: __t.u8(),
    atMicros: __t.u64(),
});
export type Zombie = __Infer<typeof Zombie>;
export const ZombieBrain = __t.object("ZombieBrain", {
    id: __t.u64(),
    node: __t.i32(),
    path: __t.string(),
    pathIdx: __t.u32(),
    target: __t.string(),
    repathAt: __t.u64(),
    lastAttackAt: __t.u64(),
    damage: __t.f32(),
    hist: __t.string(),
});
export type ZombieBrain = __Infer<typeof ZombieBrain>;
export const ZombieHit = __t.object("ZombieHit", {
    matchId: __t.u32(),
    attacker: __t.identity(),
    zombieId: __t.u64(),
    weaponId: __t.u64(),
    damage: __t.f32(),
    zone: __t.u8(),
    killed: __t.bool(),
    x: __t.f32(),
    y: __t.f32(),
    z: __t.f32(),
});
export type ZombieHit = __Infer<typeof ZombieHit>;
export const ZombieTimer = __t.object("ZombieTimer", {
    scheduledId: __t.u64(),
    scheduledAt: __t.scheduleAt(),
});
export type ZombieTimer = __Infer<typeof ZombieTimer>;
