import { make } from "@kndwin/reed/RuleLint"
import { String as Str } from "effect"

export const commandsOnly = make({
  check: ({ filename, report }) => ({
    CallExpression(node) {
      if (
        !Str.endsWith(filename, ".command.ts") &&
        (node.callee.name ?? node.callee.property?.name) === "fetch"
      ) {
        report(node)
      }
    },
  }),
  id: "commands-only",
  message: "Make network requests in a .command.ts service.",
})
