import { Credentials as GraphCredentials } from "@distilled.cloud/microsoft/Credentials"
import { Stack, inMemoryState, RemovalPolicy } from "alchemy"
import { Effect, Layer, Schema } from "effect"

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

const applications = Effect.fn("Registrations.applications")(function* ({ mcp, tv }: Targets) {
  const credentials = yield* GraphCredentials
  const graph = Layer.succeed(GraphCredentials, credentials)
  const providers = applicationProvider.pipe(Layer.provideMerge(graph))

  return Stack(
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
})

const configure = Effect.fn("Registrations.configure")(function* (targets: Targets, tenantId: TenantId) {
  const stack = yield* applications(targets)

  const clients = yield* Deployment.execute(
    stack,
    Deployment.Mode.Interactive({
      message: `Apply TV and MCP changes in ${tenantId} and save the public IDs?`,
    }),
  )

  return yield* Schema.decodeEffect(Schema.Option(Clients))(clients)
})

const sync = Effect.fn("Registrations.sync")(function* ({ mcp, tv }: Clients, apply: boolean) {
  const stack = yield* applications({ mcp: { appId: mcp }, tv: { appId: tv } })

  yield* Deployment.execute(stack, Deployment.Mode.CI({ apply }))
})

/** @stability unstable */
export const Registrations = { configure, sync }
