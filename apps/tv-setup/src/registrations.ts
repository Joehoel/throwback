import { Credentials as GraphCredentials } from "@distilled.cloud/microsoft/Credentials"
import { Application, applicationProvider } from "@throwback/entra/application"
import { Deployment } from "@throwback/entra/deployment"
import { Graph } from "@throwback/entra/graph"
import type { TenantId } from "@throwback/entra/ids"
import type { Target } from "@throwback/entra/manifest"
import { Stack, inMemoryState, RemovalPolicy } from "alchemy"
import { Effect, Layer, Schema } from "effect"

import { Clients } from "./clients.ts"

export interface Targets {
  tv: Target
}

const applications = Effect.fn("Registrations.applications")(function* ({ tv }: Targets) {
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
        target: tv,
      })

      return { tv: screen.appId }
    }).pipe(RemovalPolicy.protect()),
  )
})

const configure = Effect.fn("Registrations.configure")(function* (targets: Targets, tenantId: TenantId) {
  const stack = yield* applications(targets)

  const clients = yield* Deployment.execute(
    stack,
    Deployment.Mode.Interactive({
      message: `Apply TV changes in ${tenantId} and save the public ID?`,
    }),
  )

  return yield* Schema.decodeEffect(Schema.Option(Clients))(clients)
})

const sync = Effect.fn("Registrations.sync")(function* ({ tv }: Clients, apply: boolean) {
  const stack = yield* applications({ tv: { appId: tv } })

  yield* Deployment.execute(stack, Deployment.Mode.CI({ apply }))
})

/** @stability unstable */
export const Registrations = { configure, sync }
