import { Array, Config, Effect, Schema, String, pipe } from "effect"

import clientProperties from "./client-properties.json" with { type: "json" }
import { ClientId } from "./entra/Ids.ts"

export const originalTv = ClientId.make(String.toLowerCase(clientProperties.originalTvId))
export const clientKeys = clientProperties.keys

export const Clients = Schema.Struct({
  mcp: ClientId.check(Schema.makeFilter((id) => id !== originalTv || "The original TV ID is reserved.")),
  tv: ClientId,
}).check(Schema.makeFilter(({ mcp, tv }) => tv !== mcp || "TV and MCP require separate registrations."))

export type Clients = typeof Clients.Type

const propertyOrder = [clientKeys.tv, clientKeys.mcp] as const
const ClientProperties = Clients.pipe(Schema.encodeKeys(clientKeys))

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
