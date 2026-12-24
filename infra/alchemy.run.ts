import * as Alchemist from "alchemy/Alchemist"
import * as UI from "alchemy/Interaction"
import { Cause, Config, Console, Effect, Layer, Scope } from "effect"
import { Auth } from "./Auth.ts"
import { RegistrationConflict, RegistrationMissing, SetupError, UnsafeDeployment } from "./Errors.ts"
import { configuredClients } from "./Clients.ts"
import { Registrations } from "./Registrations.ts"

export const deploy = Effect.gen(function* () {
  const clients = yield* configuredClients
  const apply = yield* Config.Boolean("APPLY").pipe(Config.withDefault(false))
  yield* Registrations.Service.use(service => service.sync(clients, apply)).pipe(
    Effect.provide(Registrations.layer.pipe(Layer.provide(Auth.githubActions))),
  )
})

// Never dump SDK errors, HTTP requests or token responses to CI logs.
export function run<A, E>(program: Effect.Effect<A, E, Alchemist.Services | Scope.Scope>) {
  return program.pipe(
    Effect.provide(UI.layer()),
    Effect.provide(Alchemist.layer()),
    Effect.scoped,
    Effect.catchCause(cause => Effect.sync(() => {
      process.exitCode = 1
      const error = Cause.squash(cause)
      if (error instanceof UI.TerminalCancelled) console.error("Setup cancelled.")
      else if (error instanceof UI.NonInteractiveTerminal) console.error("Open an interactive terminal or use --local or --official.")
      else if (error instanceof SetupError || error instanceof Auth.AccessDenied || error instanceof UnsafeDeployment ||
        error instanceof RegistrationConflict || error instanceof RegistrationMissing) console.error(error.message)
      else console.error("Operation failed. Check configuration, tenant, access and connectivity.")
    })),
    Effect.runPromise,
  )
}

if (import.meta.main) await run(deploy)
