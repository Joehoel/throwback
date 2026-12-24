import { runMain as runBunMain } from "@effect/platform-bun/BunRuntime"
import { type Services, layer as alchemistLayer } from "alchemy/Alchemist"
import { NonInteractiveTerminal, TerminalCancelled } from "alchemy/Interaction"
import { Cause, Config, Console, Effect, Layer, Option, Schema, pipe, type Scope } from "effect"
import { CliError } from "effect/cli"
import { isPlatformError } from "effect/PlatformError"

import { Auth } from "./Auth.ts"
import { RegistrationConflict, RegistrationMissing, UnsafeDeployment } from "./Errors.ts"

const isCancelled = Schema.is(Schema.instanceOf(TerminalCancelled))
const isNonInteractive = Schema.is(Schema.instanceOf(NonInteractiveTerminal))
const isConfigError = Schema.is(Schema.instanceOf(Config.ConfigError))
const isPublicError = Schema.is(
  Schema.Union([Auth.AccessDenied, UnsafeDeployment, RegistrationConflict, RegistrationMissing]),
)

// SDK failures and configuration values can contain credentials. Only show messages we authored.
function message(cause: Cause.Cause<unknown>) {
  const error = pipe(cause, Cause.findErrorOption, Option.getOrUndefined)
  if (Cause.hasInterruptsOnly(cause) || isCancelled(error)) {
    return "Setup cancelled."
  }
  if (isNonInteractive(error)) {
    return "Open an interactive terminal or use --local or --official."
  }
  if (CliError.isCliError(error)) {
    return "Usage: bun run setup [--local | --official]"
  }
  if (isConfigError(error)) {
    return "Check THROWBACK_TV_CLIENT_ID and THROWBACK_MCP_CLIENT_ID. Use distinct client IDs."
  }
  if (Schema.isSchemaError(error)) {
    return "Check the tenant and client IDs. Use separate registrations for TV and MCP."
  }
  if (isPlatformError(error)) {
    return "Check file permissions and connectivity."
  }
  if (isPublicError(error)) {
    return error.message
  }
  return "Operation failed. Check configuration, tenant, access and connectivity."
}

export const report = (cause: Cause.Cause<unknown>) => pipe(cause, message, Console.error)

export function runMain<A, E>(program: Effect.Effect<A, E, Services | Scope.Scope>) {
  const main = alchemistLayer().pipe(
    Layer.build,
    Effect.flatMap((context) => Effect.provideContext(program, context)),
    Effect.scoped,
    Effect.tapCause(report),
  )
  runBunMain(main, { disableErrorReporting: true })
}
