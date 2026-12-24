import { Config, Effect, Schema, String } from "effect"

import clientProperties from "./client-properties.json" with { type: "json" }
import { ClientId } from "./entra/Ids.ts"

export const originalTv = ClientId.make(String.toLowerCase(clientProperties.originalTvId))
export const clientKeys = clientProperties.keys

export const Clients = Schema.Struct({
  mcp: ClientId.check(Schema.makeFilter((id) => id !== originalTv || "The original TV ID is reserved.")),
  tv: ClientId,
}).check(Schema.makeFilter(({ mcp, tv }) => tv !== mcp || "TV and MCP require separate registrations."))

export type Clients = typeof Clients.Type

export const configuredClients = Config.schema(Clients.pipe(Schema.encodeKeys(clientKeys)))

export const encodeProperties = (clients: Clients) =>
  Schema.encodeEffect(Clients)(clients).pipe(
    Effect.map(({ mcp, tv }) => `${clientKeys.tv}=${tv}\n${clientKeys.mcp}=${mcp}\n`),
  )
