import { runMain as runBunMain } from "@effect/platform-bun/BunRuntime"
import { RegistrationConflict, RegistrationMissing, UnsafeDeployment } from "@throwback/entra/errors"
import { type Services, layer as alchemistLayer } from "alchemy/Alchemist"
import { layer as interactionLayer, NonInteractiveTerminal, TerminalCancelled } from "alchemy/Interaction"
import { Cause, Config, Console, Effect, Layer, Match, Option, Schema, pipe, type Scope } from "effect"
import { CliError } from "effect/cli"
import { isPlatformError } from "effect/PlatformError"

import { Auth } from "./auth.ts"
import { clientKeys } from "./clients.ts"

const isPublicError = Schema.is(
  Schema.Union([Auth.AccessDenied, UnsafeDeployment, RegistrationConflict, RegistrationMissing]),
)

const cancelled = "Setup cancelled."

const errorMessage = Match.type<unknown>().pipe(
  Match.when(Match.instanceOf(TerminalCancelled), () => cancelled),
  Match.when(
    Match.instanceOf(NonInteractiveTerminal),
    () => "Open an interactive terminal or use --local or --official.",
  ),
  Match.when(CliError.isCliError, () => "Usage: bun run setup [--local | --official]"),
  Match.when(Match.instanceOf(Config.ConfigError), () => `Check ${clientKeys.tv}.`),
  Match.when(Schema.isSchemaError, () => "Check the tenant and TV client IDs."),
  Match.when(isPlatformError, () => "Check file permissions and connectivity."),
  Match.when(isPublicError, (error) => error.message),
  Match.orElse(() => "Operation failed. Check configuration, tenant, access and connectivity."),
)

export const report = (cause: Cause.Cause<unknown>) => {
  if (Cause.hasInterruptsOnly(cause)) {
    return Console.error(cancelled)
  }

  return pipe(cause, Cause.findErrorOption, Option.getOrUndefined, errorMessage, Console.error)
}

/** @stability unstable */
export function runMain<A, E>({
  interactive = false,
  program,
}: {
  interactive?: boolean
  program: Effect.Effect<A, E, Services | Scope.Scope>
}) {
  const services = alchemistLayer()
  const runtime = interactive ? Layer.merge(services, interactionLayer()) : services

  const main = runtime.pipe(
    Layer.build,
    Effect.flatMap((context) => Effect.provideContext(program, context)),
    Effect.scoped,
    Effect.tapCause(report),
  )

  runBunMain(main, { disableErrorReporting: true })
}
