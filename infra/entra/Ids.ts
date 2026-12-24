import { Schema, SchemaTransformation } from "effect"

const Guid = Schema.String.check(Schema.isGUID()).pipe(Schema.decode(SchemaTransformation.toLowerCase()))
export const TenantId = Guid.pipe(Schema.brand("TenantId"))
export const ClientId = Guid.pipe(Schema.brand("ClientId"))
export const ObjectId = Guid.pipe(Schema.brand("ObjectId"))

export type TenantId = typeof TenantId.Type

export type ClientId = typeof ClientId.Type

export type ObjectId = typeof ObjectId.Type
