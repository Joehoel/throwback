import { Array, Config, Effect, Schema, pipe } from "effect"

import { ClientId } from "./entra/Ids.ts"

export const originalTv = "0bb9b8c8-a9e6-475d-b44f-74521e46aaf1"

export const Clients = Schema.Struct({
  mcp: ClientId.check(Schema.makeFilter((id) => id !== originalTv || "The original TV ID is reserved.")),
  tv: ClientId,
}).check(Schema.makeFilter(({ mcp, tv }) => tv !== mcp || "TV and MCP require separate registrations."))

export type Clients = typeof Clients.Type

const properties = {
  mcp: "THROWBACK_MCP_CLIENT_ID",
  tv: "THROWBACK_TV_CLIENT_ID",
} as const

const propertyOrder = [properties.tv, properties.mcp] as const
const ClientProperties = Clients.pipe(Schema.encodeKeys(properties))

const hint = Schema.optionalKey(ClientId)
export const ClientHints = Schema.Struct({ mcp: hint, tv: hint }).pipe(Schema.encodeKeys(properties))
export const configuredClients = Config.schema(ClientProperties)

export const encodeProperties = (clients: Clients) =>
  Schema.encodeEffect(ClientProperties)(clients).pipe(
    Effect.map((ids) =>
      pipe(
        propertyOrder,
        Array.map((name) => `${name}=${ids[name]}\n`),
        Array.join(""),
      ),
    ),
  )
