import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export default __t.row({
    id: __t.u32().primaryKey(),
    key: __t.string(),
    mapId: __t.string().name("map_id"),
    mode: __t.string(),
});
