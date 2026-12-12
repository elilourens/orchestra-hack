import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export default __t.row({
    id: __t.u64().primaryKey(),
    owner: __t.identity(),
    name: __t.string(),
    glbUrl: __t.string().name("glb_url"),
    generator: __t.string(),
    prompt: __t.string(),
});
