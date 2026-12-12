import { DbConnectionBuilder as __DbConnectionBuilder, DbConnectionImpl as __DbConnectionImpl, SubscriptionBuilderImpl as __SubscriptionBuilderImpl, TypeBuilder as __TypeBuilder, Uuid as __Uuid, convertToAccessorMap as __convertToAccessorMap, makeQueryBuilder as __makeQueryBuilder, procedureSchema as __procedureSchema, procedures as __procedures, reducerSchema as __reducerSchema, reducers as __reducers, schema as __schema, t as __t, table as __table, type AlgebraicTypeType as __AlgebraicTypeType, type DbConnectionConfig as __DbConnectionConfig, type ErrorContextInterface as __ErrorContextInterface, type Event as __Event, type EventContextInterface as __EventContextInterface, type Infer as __Infer, type QueryBuilder as __QueryBuilder, type ReducerEventContextInterface as __ReducerEventContextInterface, type RemoteModule as __RemoteModule, type SubscriptionEventContextInterface as __SubscriptionEventContextInterface, type SubscriptionHandleImpl as __SubscriptionHandleImpl, } from "spacetimedb";
import CrateDeliverReducer from "./crate_deliver_reducer";
import CrateFailReducer from "./crate_fail_reducer";
import CrateStageReducer from "./crate_stage_reducer";
import EquipCharacterReducer from "./equip_character_reducer";
import EquipWeaponReducer from "./equip_weapon_reducer";
import FireReducer from "./fire_reducer";
import JoinMatchReducer from "./join_match_reducer";
import JoinMatchModeReducer from "./join_match_mode_reducer";
import LeaveMatchReducer from "./leave_match_reducer";
import OpenCrateReducer from "./open_crate_reducer";
import RedeployReducer from "./redeploy_reducer";
import RegisterCharacterReducer from "./register_character_reducer";
import RegisterWeaponReducer from "./register_weapon_reducer";
import ReloadReducer from "./reload_reducer";
import SetCharacterReducer from "./set_character_reducer";
import SetCrateConfigReducer from "./set_crate_config_reducer";
import SetForgeKeyReducer from "./set_forge_key_reducer";
import SetNameReducer from "./set_name_reducer";
import TakeCrateReducer from "./take_crate_reducer";
import UpdatePoseReducer from "./update_pose_reducer";
import CharacterRow from "./character_table";
import CrateConfigRow from "./crate_config_table";
import CratePurseRow from "./crate_purse_table";
import CrateUseRow from "./crate_use_table";
import HitEventRow from "./hit_event_table";
import MatchRow from "./match_table";
import PlayerRow from "./player_table";
import PoseRow from "./pose_table";
import ProjectileRow from "./projectile_table";
import ShotEventRow from "./shot_event_table";
import WaveRow from "./wave_table";
import WeaponRow from "./weapon_table";
import ZombieRow from "./zombie_table";
import ZombieHitRow from "./zombie_hit_table";
const tablesSchema = __schema({
    character: __table({
        name: 'character',
        indexes: [
            { accessor: 'id', name: 'character_id_idx_btree', algorithm: 'btree', columns: [
                    'id',
                ] },
            { accessor: 'owner', name: 'character_owner_idx_btree', algorithm: 'btree', columns: [
                    'owner',
                ] },
        ],
        constraints: [
            { name: 'character_id_key', constraint: 'unique', columns: ['id'] },
        ],
    }, CharacterRow),
    crateConfig: __table({
        name: 'crate_config',
        indexes: [
            { accessor: 'id', name: 'crate_config_id_idx_btree', algorithm: 'btree', columns: [
                    'id',
                ] },
        ],
        constraints: [
            { name: 'crate_config_id_key', constraint: 'unique', columns: ['id'] },
        ],
    }, CrateConfigRow),
    cratePurse: __table({
        name: 'crate_purse',
        indexes: [
            { accessor: 'identity', name: 'crate_purse_identity_idx_btree', algorithm: 'btree', columns: [
                    'identity',
                ] },
        ],
        constraints: [
            { name: 'crate_purse_identity_key', constraint: 'unique', columns: ['identity'] },
        ],
    }, CratePurseRow),
    crateUse: __table({
        name: 'crate_use',
        indexes: [
            { accessor: 'id', name: 'crate_use_id_idx_btree', algorithm: 'btree', columns: [
                    'id',
                ] },
            { accessor: 'matchId', name: 'crate_use_match_id_idx_btree', algorithm: 'btree', columns: [
                    'matchId',
                ] },
            { accessor: 'opener', name: 'crate_use_opener_idx_btree', algorithm: 'btree', columns: [
                    'opener',
                ] },
        ],
        constraints: [
            { name: 'crate_use_id_key', constraint: 'unique', columns: ['id'] },
        ],
    }, CrateUseRow),
    hitEvent: __table({
        name: 'hit_event',
        indexes: [],
        constraints: [],
        event: true,
    }, HitEventRow),
    match: __table({
        name: 'match',
        indexes: [
            { accessor: 'id', name: 'match_id_idx_btree', algorithm: 'btree', columns: [
                    'id',
                ] },
            { accessor: 'key', name: 'match_key_idx_btree', algorithm: 'btree', columns: [
                    'key',
                ] },
        ],
        constraints: [
            { name: 'match_id_key', constraint: 'unique', columns: ['id'] },
            { name: 'match_key_key', constraint: 'unique', columns: ['key'] },
        ],
    }, MatchRow),
    player: __table({
        name: 'player',
        indexes: [
            { accessor: 'identity', name: 'player_identity_idx_btree', algorithm: 'btree', columns: [
                    'identity',
                ] },
        ],
        constraints: [
            { name: 'player_identity_key', constraint: 'unique', columns: ['identity'] },
        ],
    }, PlayerRow),
    pose: __table({
        name: 'pose',
        indexes: [
            { accessor: 'identity', name: 'pose_identity_idx_btree', algorithm: 'btree', columns: [
                    'identity',
                ] },
            { accessor: 'matchId', name: 'pose_match_id_idx_btree', algorithm: 'btree', columns: [
                    'matchId',
                ] },
        ],
        constraints: [
            { name: 'pose_identity_key', constraint: 'unique', columns: ['identity'] },
        ],
    }, PoseRow),
    projectile: __table({
        name: 'projectile',
        indexes: [
            { accessor: 'id', name: 'projectile_id_idx_btree', algorithm: 'btree', columns: [
                    'id',
                ] },
        ],
        constraints: [
            { name: 'projectile_id_key', constraint: 'unique', columns: ['id'] },
        ],
    }, ProjectileRow),
    shotEvent: __table({
        name: 'shot_event',
        indexes: [],
        constraints: [],
        event: true,
    }, ShotEventRow),
    wave: __table({
        name: 'wave',
        indexes: [
            { accessor: 'matchId', name: 'wave_match_id_idx_btree', algorithm: 'btree', columns: [
                    'matchId',
                ] },
        ],
        constraints: [
            { name: 'wave_match_id_key', constraint: 'unique', columns: ['matchId'] },
        ],
    }, WaveRow),
    weapon: __table({
        name: 'weapon',
        indexes: [
            { accessor: 'id', name: 'weapon_id_idx_btree', algorithm: 'btree', columns: [
                    'id',
                ] },
            { accessor: 'owner', name: 'weapon_owner_idx_btree', algorithm: 'btree', columns: [
                    'owner',
                ] },
        ],
        constraints: [
            { name: 'weapon_id_key', constraint: 'unique', columns: ['id'] },
        ],
    }, WeaponRow),
    zombie: __table({
        name: 'zombie',
        indexes: [
            { accessor: 'id', name: 'zombie_id_idx_btree', algorithm: 'btree', columns: [
                    'id',
                ] },
            { accessor: 'matchId', name: 'zombie_match_id_idx_btree', algorithm: 'btree', columns: [
                    'matchId',
                ] },
        ],
        constraints: [
            { name: 'zombie_id_key', constraint: 'unique', columns: ['id'] },
        ],
    }, ZombieRow),
    zombieHit: __table({
        name: 'zombie_hit',
        indexes: [],
        constraints: [],
        event: true,
    }, ZombieHitRow),
});
const reducersSchema = __reducers(__reducerSchema("crate_deliver", CrateDeliverReducer), __reducerSchema("crate_fail", CrateFailReducer), __reducerSchema("crate_stage", CrateStageReducer), __reducerSchema("equip_character", EquipCharacterReducer), __reducerSchema("equip_weapon", EquipWeaponReducer), __reducerSchema("fire", FireReducer), __reducerSchema("join_match", JoinMatchReducer), __reducerSchema("join_match_mode", JoinMatchModeReducer), __reducerSchema("leave_match", LeaveMatchReducer), __reducerSchema("open_crate", OpenCrateReducer), __reducerSchema("redeploy", RedeployReducer), __reducerSchema("register_character", RegisterCharacterReducer), __reducerSchema("register_weapon", RegisterWeaponReducer), __reducerSchema("reload", ReloadReducer), __reducerSchema("set_character", SetCharacterReducer), __reducerSchema("set_crate_config", SetCrateConfigReducer), __reducerSchema("set_forge_key", SetForgeKeyReducer), __reducerSchema("set_name", SetNameReducer), __reducerSchema("take_crate", TakeCrateReducer), __reducerSchema("update_pose", UpdatePoseReducer));
const proceduresSchema = __procedures();
const REMOTE_MODULE = {
    versionInfo: {
        cliVersion: "2.10.2" as const,
    },
    tables: tablesSchema.schemaType.tables,
    reducers: reducersSchema.reducersType.reducers,
    ...proceduresSchema,
} satisfies __RemoteModule<typeof tablesSchema.schemaType, typeof reducersSchema.reducersType, typeof proceduresSchema>;
export const tables: __QueryBuilder<typeof tablesSchema.schemaType> = __makeQueryBuilder(tablesSchema.schemaType);
export const reducers = __convertToAccessorMap(reducersSchema.reducersType.reducers);
export const procedures = __convertToAccessorMap(proceduresSchema.procedures);
export type EventContext = __EventContextInterface<typeof REMOTE_MODULE>;
export type ReducerEventContext = __ReducerEventContextInterface<typeof REMOTE_MODULE>;
export type SubscriptionEventContext = __SubscriptionEventContextInterface<typeof REMOTE_MODULE>;
export type ErrorContext = __ErrorContextInterface<typeof REMOTE_MODULE>;
export type SubscriptionHandle = __SubscriptionHandleImpl<typeof REMOTE_MODULE>;
export class SubscriptionBuilder extends __SubscriptionBuilderImpl<typeof REMOTE_MODULE> {
}
export class DbConnectionBuilder extends __DbConnectionBuilder<DbConnection> {
}
export class DbConnection extends __DbConnectionImpl<typeof REMOTE_MODULE> {
    static builder = (): DbConnectionBuilder => {
        return new DbConnectionBuilder(REMOTE_MODULE, (config: __DbConnectionConfig<typeof REMOTE_MODULE>) => new DbConnection(config));
    };
    override subscriptionBuilder = (): SubscriptionBuilder => {
        return new SubscriptionBuilder(this);
    };
}
