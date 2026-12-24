import * as Graph from "@distilled.cloud/microsoft/Credentials"
import { Stack, inMemoryState } from "alchemy"
import * as Alchemist from "alchemy/Alchemist"
import * as UI from "alchemy/Interaction"
import { Cause, Config, Console, Effect, Layer, Scope } from "effect"
import { Auth } from "./Auth.ts"
import { RegistrationConflict, RegistrationMissing, SetupError, UnsafeDeployment } from "./Errors.ts"
import { application, applicationProvider } from "./entra/Application.ts"
import type { Target } from "./entra/Manifest.ts"
import { configuredClients, originalTv } from "./Clients.ts"

const read = { type: "Scope", id: "10465720-29dd-4523-a11a-6a75c743c9d9" } // Files.Read
const write = { type: "Scope", id: "5c28f0bf-8a70-41f1-8ab2-9032436ddb65" } // Files.ReadWrite

export function applications(graph: Layer.Layer<Graph.Credentials>, tv: Target, mcp: Target) {
  return Stack("Throwback", {
    state: inMemoryState(),
    providers: applicationProvider.pipe(Layer.provideMerge(graph)),
  }, Effect.gen(function* () {
    const screen = yield* application("TV", {
      reservedIds: "appId" in mcp ? [mcp.appId] : [],
      target: tv, displayName: "Throwback TV", audience: "PersonalMicrosoftAccount", access: [read],
    })
    const desktop = yield* application("MCP", {
      reservedIds: "appId" in tv ? [tv.appId, originalTv] : [originalTv],
      target: mcp, displayName: "Throwback MCP", audience: "PersonalMicrosoftAccount", access: [read, write],
    })
    return { tv: screen.appId, mcp: desktop.appId }
  }))
}

export function preview<A, R>(stack: Alchemist.ConfiguredStack<A, R>, stage: string, force = false) {
  return Effect.gen(function* () {
    const plan = yield* Alchemist.plan({ stack, stage, operation: "deploy", force })
    for (const row of plan.resources) yield* Console.log(`${row.action}  ${row.resourceType}  ${row.logicalId}`)
    if (plan.summary.delete || plan.summary.orphaned || plan.summary.replace) {
      return yield* new SetupError({ message: "Refusing a destructive plan." })
    }
    return plan
  })
}

// Public IDs are the only selectors allowed on a runner. No create or bootstrap mode.
export const deploy = Effect.gen(function* () {
  const { tv, mcp } = yield* configuredClients
  const graph = yield* Auth.githubActions
  const plan = yield* preview(applications(graph, { appId: tv }, { appId: mcp }), "production")
  if (yield* Config.Boolean("APPLY").pipe(Config.withDefault(false))) yield* Alchemist.apply(plan)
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
