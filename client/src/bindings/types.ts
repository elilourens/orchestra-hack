import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export const Combat = __t.object("Combat", {
    identity: __t.identity(),
    ammo: __t.u32(),
    reloadUntil: __t.u64(),
    lastFireAt: __t.u64(),
    shotsFired: __t.u32(),
});
export type Combat = __Infer<typeof Combat>;
export const HitEvent = __t.object("HitEvent", {
    matchId: __t.u32(),
    attacker: __t.identity(),
    victim: __t.identity(),
    weaponId: __t.u64(),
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
export const Match = __t.object("Match", {
    id: __t.u32(),
    mapId: __t.string(),
});
export type Match = __Infer<typeof Match>;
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
