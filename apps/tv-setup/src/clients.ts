import { ClientId } from "@throwback/entra/ids"
import { Config, Schema } from "effect"

export const clientKeys = { tv: "THROWBACK_TV_CLIENT_ID" } as const
export const Clients = Schema.Struct({ tv: ClientId })

export type Clients = typeof Clients.Type

export const configuredClients = Config.schema(Clients.pipe(Schema.encodeKeys(clientKeys)))
export const encodeProperties = ({ tv }: Clients) => `${clientKeys.tv}=${tv}\n`
