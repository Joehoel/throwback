import { Config, Schema, SchemaTransformation } from "effect"

// Microsoft GUIDs need not carry RFC UUID version or variant bits.
const Guid = Schema.String.check(Schema.isGUID()).pipe(Schema.decode(SchemaTransformation.toLowerCase()))
export const TenantId = Guid.pipe(Schema.brand("TenantId"))
export const ClientId = Guid.pipe(Schema.brand("ClientId"))
export const ObjectId = Guid.pipe(Schema.brand("ObjectId"))
export type TenantId = typeof TenantId.Type
export type ClientId = typeof ClientId.Type
export type ObjectId = typeof ObjectId.Type
export const InstallationName = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,40}$/))

export const originalTv = "0bb9b8c8-a9e6-475d-b44f-74521e46aaf1"
export const Clients = Schema.Struct({
  tv: ClientId,
  mcp: ClientId.check(Schema.makeFilter(id => id !== originalTv || "The original TV ID is reserved.")),
}).check(Schema.makeFilter(({ tv, mcp }) => tv !== mcp || "TV and MCP require separate registrations."))
export type Clients = typeof Clients.Type

const properties = {
  tv: "THROWBACK_TV_CLIENT_ID",
  mcp: "THROWBACK_MCP_CLIENT_ID",
} as const
export const ClientProperties = Clients.pipe(Schema.encodeKeys(properties))

// A previous installation can supply only one ID. Empty fields remain editable in the wizard.
const hint = Schema.optionalKey(ClientId)
export const ClientHints = Schema.Struct({ tv: hint, mcp: hint }).pipe(Schema.encodeKeys(properties))
export const configuredClients = Config.schema(ClientProperties)
