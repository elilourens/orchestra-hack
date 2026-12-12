import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export default __t.row({
    identity: __t.identity().primaryKey(),
    name: __t.string(),
    online: __t.bool(),
    matchId: __t.u32().name("match_id"),
    mapId: __t.string().name("map_id"),
    hp: __t.f32(),
    alive: __t.bool(),
    kills: __t.u32(),
    deaths: __t.u32(),
    weaponId: __t.u64().name("weapon_id"),
    respawnAt: __t.timestamp().name("respawn_at"),
    spawnSeq: __t.u32().name("spawn_seq"),
    lastKiller: __t.string().name("last_killer"),
    zombieKills: __t.u32().name("zombie_kills"),
    score: __t.u32(),
    characterUrl: __t.string().name("character_url"),
});
