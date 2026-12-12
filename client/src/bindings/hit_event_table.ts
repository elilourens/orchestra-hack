import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export default __t.row({
    matchId: __t.u32().name("match_id"),
    attacker: __t.identity(),
    victim: __t.identity(),
    weaponId: __t.u64().name("weapon_id"),
    zombieId: __t.u64().name("zombie_id"),
    damage: __t.f32(),
    zone: __t.u8(),
    killed: __t.bool(),
    hpAfter: __t.f32().name("hp_after"),
    x: __t.f32(),
    y: __t.f32(),
    z: __t.f32(),
});
