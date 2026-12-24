import * as Graph from "@distilled.cloud/microsoft/Credentials"
import { Stack, inMemoryState } from "alchemy"
import { Context, Effect, Layer, Schema } from "effect"
import { Clients, originalTv, type TenantId } from "./Clients.ts"
import { Deployment } from "./Deployment.ts"
import { application, applicationProvider } from "./entra/Application.ts"
import type { Target } from "./entra/Manifest.ts"

const read = { type: "Scope", id: "10465720-29dd-4523-a11a-6a75c743c9d9" } // Files.Read
const write = { type: "Scope", id: "5c28f0bf-8a70-41f1-8ab2-9032436ddb65" } // Files.ReadWrite

export interface Targets {
  tv: Target
  mcp: Target
}

const make = Effect.gen(function* () {
  const graph = Layer.succeed(Graph.Credentials, yield* Graph.Credentials)
  const providers = applicationProvider.pipe(Layer.provideMerge(graph))
  const applications = ({ tv, mcp }: Targets) => Stack("Throwback", {
    state: inMemoryState(), providers,
  }, Effect.gen(function* () {
    const screen = yield* application("TV", {
      reservedIds: "appId" in mcp ? [mcp.appId] : [],
      target: tv, displayName: "Throwback TV", audience: "PersonalMicrosoftAccount", access: [read],
    })
    const desktop = yield* application("MCP", {
      reservedIds: "appId" in tv ? [tv.appId, originalTv] : [originalTv],
      target: mcp, displayName: "Throwback MCP", audience: "PersonalMicrosoftAccount", access: [read, write],
    })
    return { tv: screen.appId, mcp: desktop.appId }
  }))

  const configure = (targets: Targets, tenantId: TenantId) => Deployment.execute(applications(targets), {
    _tag: "Interactive", message: `Apply TV and MCP changes in ${tenantId} and save the public IDs?`,
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Option(Clients))))

  // A runner can only reconcile two validated, pinned registrations.
  const sync = ({ tv, mcp }: Clients, apply: boolean) => Deployment.execute(
    applications({ tv: { appId: tv }, mcp: { appId: mcp } }), { _tag: "CI", apply },
  ).pipe(Effect.asVoid)

  return { configure, sync }
})

export class Service extends Context.Service<Service>()("@throwback/Registrations", { make }) {}
export const layer = Layer.effect(Service, Service.make)

export * as Registrations from "./Registrations.ts"
