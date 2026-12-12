import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export default __t.row({
    identity: __t.identity().primaryKey(),
    matchId: __t.u32().name("match_id"),
    x: __t.f32(),
    y: __t.f32(),
    z: __t.f32(),
    yaw: __t.f32(),
    pitch: __t.f32(),
    flags: __t.u8(),
    seq: __t.u32(),
    correction: __t.u32(),
    spawnSeq: __t.u32().name("spawn_seq"),
    teleportSeq: __t.u32().name("teleport_seq"),
    atMicros: __t.u64().name("at_micros"),
});
