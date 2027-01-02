import { expect, it } from "@effect/vitest"
import { RegistrationMissing } from "@throwback/entra/errors"
import { NonInteractiveTerminal, TerminalCancelled } from "alchemy/Interaction"
import { Cause, Effect } from "effect"
import { TestConsole } from "effect/testing"

import { report } from "./runtime.ts"

it.layer(TestConsole.layer, { buildPerTest: true })("Runtime", (it) => {
  it.effect.each([
    { cause: Cause.interrupt(), expected: "Setup cancelled.", name: "interruption" },
    { cause: Cause.fail(new TerminalCancelled()), expected: "Setup cancelled.", name: "cancelled prompt" },
    {
      cause: Cause.fail(new NonInteractiveTerminal({ message: "private details", operation: "select" })),
      expected: "Open an interactive terminal or use --local or --official.",
      name: "non-interactive terminal",
    },
    {
      cause: Cause.fail(RegistrationMissing.make({ app: "Throwback TV" })),
      expected: "Cannot find Throwback TV in this tenant. Check the tenant and client ID.",
      name: "missing registration",
    },
    {
      cause: Cause.die(new Error("private details")),
      expected: "Operation failed. Check configuration, tenant, access and connectivity.",
      name: "unexpected defect",
    },
    {
      cause: Cause.fail({ _tag: "Auth.AccessDenied", message: "private details" }),
      expected: "Operation failed. Check configuration, tenant, access and connectivity.",
      name: "forged error tag",
    },
  ])("reports a safe message for $name", ({ cause, expected }) =>
    Effect.gen(function* () {
      yield* report(cause)

      const errors = yield* TestConsole.errorLines

      expect(errors).toEqual([expected])
    }),
  )
})
