import * as BunRuntime from "@effect/platform-bun/BunRuntime"
import * as Alchemist from "alchemy/Alchemist"
import * as UI from "alchemy/Interaction"
import { Cause, Config, Console, Effect, Option, Schema, type Scope } from "effect"
import { isPlatformError } from "effect/PlatformError"
import { CliError } from "effect/cli"
import { Auth } from "./Auth.ts"
import { RegistrationConflict, RegistrationMissing, UnsafeDeployment } from "./Errors.ts"

// SDK failures and configuration values can contain credentials. Only show messages we authored.
function message(cause: Cause.Cause<unknown>) {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause))
  if (Cause.hasInterruptsOnly(cause) || error instanceof UI.TerminalCancelled) return "Setup cancelled."
  if (error instanceof UI.NonInteractiveTerminal) return "Open an interactive terminal or use --local or --official."
  if (CliError.isCliError(error)) return "Usage: bun run setup [--local | --official]"
  if (error instanceof Config.ConfigError) return "Check THROWBACK_TV_CLIENT_ID and THROWBACK_MCP_CLIENT_ID. Use distinct client IDs."
  if (Schema.isSchemaError(error)) return "Check the tenant and client IDs. Use separate registrations for TV and MCP."
  if (isPlatformError(error)) return "Check file permissions and connectivity."
  if (error instanceof Auth.AccessDenied || error instanceof UnsafeDeployment ||
    error instanceof RegistrationConflict || error instanceof RegistrationMissing) return error.message
  return "Operation failed. Check configuration, tenant, access and connectivity."
}

export const report = (cause: Cause.Cause<unknown>) => Console.error(message(cause))

export function runMain<A, E>(program: Effect.Effect<A, E, Alchemist.Services | Scope.Scope>) {
  BunRuntime.runMain(program.pipe(
    Effect.provide(Alchemist.layer()),
    Effect.scoped,
    Effect.tapCause(report),
  ), { disableErrorReporting: true })
}
