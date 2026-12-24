import { Credentials as GraphCredentials } from "@distilled.cloud/microsoft/Credentials"
import { Stack, inMemoryState, RemovalPolicy } from "alchemy"
import type { Services } from "alchemy/Alchemist"
import { Context, Effect, Layer, Schema } from "effect"

import { Clients, originalTv } from "./Clients.ts"
import { Deployment } from "./Deployment.ts"
import { Application, applicationProvider } from "./entra/Application.ts"
import { Graph } from "./entra/Graph.ts"
import type { TenantId } from "./entra/Ids.ts"
import type { Target } from "./entra/Manifest.ts"

export interface Targets {
  mcp: Target
  tv: Target
}

const make = Effect.gen(function* () {
  const runtime = yield* Effect.context<Services>()
  const credentials = yield* GraphCredentials
  const graph = Layer.succeed(GraphCredentials, credentials)
  const providers = applicationProvider.pipe(Layer.provideMerge(graph))

  const applications = ({ mcp, tv }: Targets) =>
    Stack(
      "Throwback",
      {
        providers,
        state: inMemoryState(),
      },
      Effect.gen(function* () {
        const screen = yield* Application("TV", {
          access: [Graph.filesRead],
          audience: "PersonalMicrosoftAccount",
          displayName: "Throwback TV",
          reservedIds: "appId" in mcp ? [mcp.appId] : [],
          target: tv,
        })

        const desktop = yield* Application("MCP", {
          access: [Graph.filesRead, Graph.filesReadWrite],
          audience: "PersonalMicrosoftAccount",
          displayName: "Throwback MCP",
          reservedIds: "appId" in tv ? [tv.appId, originalTv] : [originalTv],
          target: mcp,
        })

        return { mcp: desktop.appId, tv: screen.appId }
      }).pipe(RemovalPolicy.protect()),
    )

  const configure = (targets: Targets, tenantId: TenantId) =>
    Deployment.execute(
      applications(targets),
      Deployment.Mode.Interactive({
        message: `Apply TV and MCP changes in ${tenantId} and save the public IDs?`,
      }),
    ).pipe(Effect.provideContext(runtime), Effect.flatMap(Schema.decodeEffect(Schema.Option(Clients))))

  const sync = ({ mcp, tv }: Clients, apply: boolean) =>
    Deployment.execute(
      applications({ mcp: { appId: mcp }, tv: { appId: tv } }),
      Deployment.Mode.CI({ apply }),
    ).pipe(Effect.provideContext(runtime), Effect.asVoid)

  return { configure, sync }
})

class Service extends Context.Service<Service>()("throwback-infra/Registrations/Service", { make }) {}

const layer = Layer.effect(Service, Service.make)

/** @stability unstable */
export const Registrations = { layer, Service }
