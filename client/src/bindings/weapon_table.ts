import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export default __t.row({
    id: __t.u64().primaryKey(),
    owner: __t.identity(),
    isPreset: __t.bool().name("is_preset"),
    name: __t.string(),
    statsJson: __t.string().name("stats_json"),
    glbUrl: __t.string().name("glb_url"),
    generator: __t.string(),
    prompt: __t.string(),
});
