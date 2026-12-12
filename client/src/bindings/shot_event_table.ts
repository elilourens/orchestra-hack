import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export default __t.row({
    matchId: __t.u32().name("match_id"),
    shooter: __t.identity(),
    weaponId: __t.u64().name("weapon_id"),
    ox: __t.f32(),
    oy: __t.f32(),
    oz: __t.f32(),
    dx: __t.f32(),
    dy: __t.f32(),
    dz: __t.f32(),
    dist: __t.f32(),
});
