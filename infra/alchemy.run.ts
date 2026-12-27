import { Config, Effect, Layer } from "effect"

import { Auth } from "./Auth.ts"
import { configuredClients } from "./Clients.ts"
import { UnsafeDeployment } from "./Errors.ts"
import { Registrations } from "./Registrations.ts"
import { runMain } from "./Runtime.ts"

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
  runMain(deploy)
}
