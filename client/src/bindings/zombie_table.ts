import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export default __t.row({
    id: __t.u64().primaryKey(),
    matchId: __t.u32().name("match_id"),
    x: __t.f32(),
    y: __t.f32(),
    z: __t.f32(),
    yaw: __t.f32(),
    hp: __t.f32(),
    maxHp: __t.f32().name("max_hp"),
    speed: __t.f32(),
    state: __t.u8(),
    kind: __t.u8(),
    atMicros: __t.u64().name("at_micros"),
});
