import * as Graph from "@distilled.cloud/microsoft/Credentials"
import { Stack, inMemoryState } from "alchemy"
import * as Alchemist from "alchemy/Alchemist"
import * as UI from "alchemy/Interaction"
import { Cause, Config, Console, Effect, Layer, Redacted, Scope } from "effect"
import { deploymentLogin, Guid, SetupError } from "./credentials.ts"
import { application, applicationProvider, type Target } from "./entra/Application.ts"

const read = { type: "Scope", id: "10465720-29dd-4523-a11a-6a75c743c9d9" } // Files.Read
const write = { type: "Scope", id: "5c28f0bf-8a70-41f1-8ab2-9032436ddb65" } // Files.ReadWrite

export interface Clients { tv: string, mcp: string }

export function applications(bearerToken: Redacted.Redacted<string>, tv: Target, mcp: Target) {
  return Stack("Throwback", {
    state: inMemoryState(),
    providers: applicationProvider.pipe(Layer.provideMerge(Graph.fromBearerToken({ bearerToken }))),
  }, Effect.gen(function* () {
    const screen = yield* application("TV", {
      target: tv, displayName: "Throwback TV", audience: "PersonalMicrosoftAccount", access: [read],
    })
    const desktop = yield* application("MCP", {
      target: mcp, displayName: "Throwback MCP", audience: "PersonalMicrosoftAccount", access: [read, write],
    })
    return { tv: screen.appId, mcp: desktop.appId }
  }))
}

export function preview<A, R>(stack: Alchemist.ConfiguredStack<A, R>, stage: string) {
  return Effect.gen(function* () {
    const plan = yield* Alchemist.plan({ stack, stage, operation: "deploy" })
    for (const row of plan.resources) yield* Console.log(`${row.action}  ${row.resourceType}  ${row.logicalId}`)
    if (plan.summary.delete || plan.summary.orphaned || plan.summary.replace) {
      return yield* new SetupError({ message: "Refusing a destructive plan." })
    }
    return plan
  })
}

// Public IDs are the only selectors allowed on a runner. No create or bootstrap mode.
export const deploy = Effect.gen(function* () {
  const tv = (yield* Config.schema(Guid, "THROWBACK_TV_CLIENT_ID")).toLowerCase()
  const mcp = (yield* Config.schema(Guid, "THROWBACK_MCP_CLIENT_ID")).toLowerCase()
  if (tv === mcp) return yield* new SetupError({ message: "TV and MCP require separate registrations." })
  const token = yield* deploymentLogin
  const plan = yield* preview(applications(token, { appId: tv }, { appId: mcp }), "production")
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
      if (error instanceof SetupError) console.error(error.message)
      else if (error && typeof error === "object" && "_tag" in error) {
        console.error(`Operation failed (${error._tag}). Check configuration, tenant, access and connectivity.`)
      } else console.error("Infrastructure operation failed.")
    })),
    Effect.runPromise,
  )
}

if (import.meta.main) await run(deploy)
