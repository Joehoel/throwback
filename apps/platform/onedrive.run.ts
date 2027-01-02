import { Credentials as GraphCredentials, fromBearerToken } from "@distilled.cloud/microsoft/Credentials"
import { runMain as runBunMain } from "@effect/platform-bun/BunRuntime"
import { Application, applicationProvider } from "@throwback/entra/application"
import { Deployment } from "@throwback/entra/deployment"
import { UnsafeDeployment } from "@throwback/entra/errors"
import { Graph } from "@throwback/entra/graph"
import { Stack, inMemoryState, RemovalPolicy } from "alchemy"
import { layer as alchemistLayer } from "alchemy/Alchemist"
import { Config, Console, Effect, Layer, Option, String } from "effect"

import { onedrive } from "./src/protocol/onedrive.ts"

export const configureWeb = Effect.fn("OneDrive.configureWeb")(function* (domain: string, apply: boolean) {
  if (!/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
    return yield* UnsafeDeployment.make({ message: "Expected a host name for the OneDrive callback." })
  }

  const credentials = yield* GraphCredentials
  const graph = Layer.succeed(GraphCredentials, credentials)

  const stack = Stack(
    "ThrowbackWeb",
    { providers: applicationProvider.pipe(Layer.provideMerge(graph)), state: inMemoryState() },
    Effect.gen(function* () {
      const web = yield* Application("Web", {
        access: [Graph.filesRead],
        audience: "PersonalMicrosoftAccount",
        displayName: "Throwback Web",
        target: { uniqueName: "throwback-web-" + String.replaceAll(domain, ".", "-") },
        webRedirect: `https://${domain}${onedrive.endpoints.callback.path}`,
      })

      return { appId: web.appId, objectId: web.objectId }
    }).pipe(RemovalPolicy.protect()),
  )

  return yield* Deployment.execute(stack, Deployment.Mode.CI({ apply }))
})

if (import.meta.main) {
  runBunMain(
    Effect.gen(function* () {
      const { apply, domain, token } = yield* Config.all({
        apply: Config.Boolean("APPLY").pipe(Config.withDefault(false)),
        domain: Config.String("THROWBACK_DOMAIN").pipe(Config.withDefault("throwback.dev")),
        token: Config.Redacted("THROWBACK_GRAPH_TOKEN"),
      }).pipe(
        Effect.mapError(() =>
          UnsafeDeployment.make({ message: "Check THROWBACK_GRAPH_TOKEN, THROWBACK_DOMAIN and APPLY." }),
        ),
      )

      const runtime = Layer.merge(alchemistLayer(), fromBearerToken({ bearerToken: token }))
      const services = yield* Layer.build(runtime)
      const result = yield* Effect.provideContext(configureWeb(domain, apply), services)

      if (Option.isSome(result)) {
        yield* Console.log(result.value)
      }
    }).pipe(
      Effect.scoped,
      Effect.tapCause(() =>
        Console.error("Check the Microsoft Graph credentials, callback host and app permissions."),
      ),
    ),
    { disableErrorReporting: true },
  )
}
