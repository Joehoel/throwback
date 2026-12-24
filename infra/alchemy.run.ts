import { Config, Effect, Layer } from "effect"
import { Auth } from "./Auth.ts"
import { UnsafeDeployment } from "./Errors.ts"
import { runMain } from "./Runtime.ts"
import { configuredClients } from "./Clients.ts"
import { Registrations } from "./Registrations.ts"

export const deploy = Effect.gen(function* () {
  const clients = yield* configuredClients
  const apply = yield* Config.Boolean("APPLY").pipe(
    Config.withDefault(false),
    Effect.mapError(() => new UnsafeDeployment({ message: "Set APPLY to true or false." })),
  )
  yield* Registrations.Service.use(service => service.sync(clients, apply)).pipe(
    Effect.provide(Registrations.layer.pipe(Layer.provide(Auth.githubActions))),
  )
})

if (import.meta.main) runMain(deploy)
