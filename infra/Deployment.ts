import * as Alchemist from "alchemy/Alchemist"
import * as UI from "alchemy/Interaction"
import { Console, Effect } from "effect"
import { UnsafeDeployment } from "./Errors.ts"

type Mode =
  | { _tag: "Interactive", message: string }
  | { _tag: "Bootstrap", stage: string, message: string }
  | { _tag: "CI", apply: boolean }

// Keep Alchemy's lease until the displayed plan is applied or declined.
export const execute = Effect.fn("Deployment.execute")(function* <A, R>(
  stack: Alchemist.ConfiguredStack<A, R>, mode: Mode,
) {
  const stage = mode._tag === "Bootstrap" ? mode.stage : mode._tag === "CI" ? "production" : "local"
  // GitHub checks branch protection and variables during reconciliation, even with warm state.
  const plan = yield* Alchemist.plan({ stack, stage, operation: "deploy", force: mode._tag === "Bootstrap" })
  for (const row of plan.resources) yield* Console.log(`${row.action}  ${row.resourceType}  ${row.logicalId}`)
  if (plan.summary.delete || plan.summary.orphaned || plan.summary.replace) {
    return yield* new UnsafeDeployment({ message: "Refusing a destructive plan." })
  }
  const apply = mode._tag === "CI" ? Effect.succeed(mode.apply) : UI.confirm({ message: mode.message, initialValue: false })
  return yield* Alchemist.apply(plan).pipe(Effect.when(apply))
}, Effect.scoped)

export * as Deployment from "./Deployment.ts"
