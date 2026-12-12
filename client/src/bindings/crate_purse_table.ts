import { TypeBuilder as __TypeBuilder, t as __t, type AlgebraicTypeType as __AlgebraicTypeType, type Infer as __Infer, } from "spacetimedb";
export default __t.row({
    identity: __t.identity().primaryKey(),
    spent: __t.u32(),
});
