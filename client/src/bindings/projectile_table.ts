import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export default __t.row({
    id: __t.u64().primaryKey(),
    matchId: __t.u32().name("match_id"),
    owner: __t.identity(),
    weaponId: __t.u64().name("weapon_id"),
    x: __t.f32(),
    y: __t.f32(),
    z: __t.f32(),
    vx: __t.f32(),
    vy: __t.f32(),
    vz: __t.f32(),
    bornAt: __t.u64().name("born_at"),
    travelled: __t.f32(),
    statsJson: __t.string().name("stats_json"),
});
