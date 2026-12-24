import type { Json } from "./database.types";
/** A value of ours for a json column or argument. Interfaces are not assignable to Json although they serialise to it. */
export const asJson = (v: object) => v as unknown as NonNullable<Json>;
