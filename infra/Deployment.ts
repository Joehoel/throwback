import { type ConfiguredStack, apply as applyStack, plan as planStack } from "alchemy/Alchemist"
import { confirm as confirmPrompt } from "alchemy/Interaction"
import { Console, Data, Effect } from "effect"

import { UnsafeDeployment } from "./Errors.ts"

export type Mode = Data.TaggedEnum<{
  Bootstrap: { readonly message: string; readonly stage: string }
  CI: { readonly apply: boolean }
  Interactive: { readonly message: string }
}>

export const Mode = Data.taggedEnum<Mode>()

const approval = (message: string) => confirmPrompt({ initialValue: false, message })

// Keep Alchemy's lease until the displayed plan is applied or declined.
/** @internal */
export const execute = Effect.fn("Deployment.execute")(function* <A, R>(
  stack: ConfiguredStack<A, R>,
  mode: Mode,
) {
  const { apply, force, stage } = Mode.$match(mode, {
    // GitHub checks branch protection and variables during reconciliation, even with warm state.
    Bootstrap: ({ message, stage }) => ({ apply: approval(message), force: true, stage }),
    CI: ({ apply }) => ({ apply: Effect.succeed(apply), force: false, stage: "production" }),
    Interactive: ({ message }) => ({ apply: approval(message), force: false, stage: "local" }),
  })
  const plan = yield* planStack({ force, operation: "deploy", stack, stage })
  for (const row of plan.resources) {
    yield* Console.log(`${row.action}  ${row.resourceType}  ${row.logicalId}`)
  }
  if (plan.summary.delete > 0 || plan.summary.orphaned > 0 || plan.summary.replace > 0) {
    return yield* UnsafeDeployment.make({ message: "Refusing a destructive plan." })
  }
  return yield* applyStack(plan).pipe(Effect.when(apply))
}, Effect.scoped)

export * as Deployment from "./Deployment.ts"
