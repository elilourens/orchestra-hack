import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export default __t.row({
    matchId: __t.u32().primaryKey().name("match_id"),
    wave: __t.u32(),
    phase: __t.u8(),
    phaseEndsAt: __t.u64().name("phase_ends_at"),
    toSpawn: __t.u32().name("to_spawn"),
    alive: __t.u32(),
    killed: __t.u32(),
    lastSpawnAt: __t.u64().name("last_spawn_at"),
    hp: __t.f32(),
    speed: __t.f32(),
    damage: __t.f32(),
    spawned: __t.u32(),
});
