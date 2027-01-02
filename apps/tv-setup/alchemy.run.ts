import { UnsafeDeployment } from "@throwback/entra/errors"
import { Config, Effect, Layer } from "effect"

import { Auth } from "./src/auth.ts"
import { configuredClients } from "./src/clients.ts"
import { Registrations } from "./src/registrations.ts"
import { runMain } from "./src/runtime.ts"

/** @stability unstable */
export const deploy = Effect.gen(function* () {
  const clients = yield* configuredClients

  const apply = yield* Config.Boolean("APPLY").pipe(
    Config.withDefault(false),
    Effect.mapError(() => UnsafeDeployment.make({ message: "Set APPLY to true or false." })),
  )

  const context = yield* Layer.build(Auth.githubActions)

  yield* Registrations.sync(clients, apply).pipe(Effect.provideContext(context))
})

if (import.meta.main) {
  runMain({ program: deploy })
}
