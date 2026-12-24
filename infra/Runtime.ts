import { runMain as runBunMain } from "@effect/platform-bun/BunRuntime"
import { type Services, layer as alchemistLayer } from "alchemy/Alchemist"
import { NonInteractiveTerminal, TerminalCancelled } from "alchemy/Interaction"
import { Cause, Config, Console, Effect, Layer, Match, Option, Schema, pipe, type Scope } from "effect"
import { CliError } from "effect/cli"
import { isPlatformError } from "effect/PlatformError"

import { Auth } from "./Auth.ts"
import { clientKeys } from "./Clients.ts"
import { RegistrationConflict, RegistrationMissing, UnsafeDeployment } from "./Errors.ts"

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
  Match.when(
    Match.instanceOf(Config.ConfigError),
    () => `Check ${clientKeys.tv} and ${clientKeys.mcp}. Use distinct client IDs.`,
  ),
  Match.when(
    Schema.isSchemaError,
    () => "Check the tenant and client IDs. Use separate registrations for TV and MCP.",
  ),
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

export function runMain<A, E>(program: Effect.Effect<A, E, Services | Scope.Scope>) {
  const main = alchemistLayer().pipe(
    Layer.build,
    Effect.flatMap((context) => Effect.provideContext(program, context)),
    Effect.scoped,
    Effect.tapCause(report),
  )

  runBunMain(main, { disableErrorReporting: true })
}
