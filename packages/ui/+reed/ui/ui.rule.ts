import { make as rule } from "@kndwin/reed/Rule"
import { make as description } from "@kndwin/reed/RuleDescription"
import { make as example } from "@kndwin/reed/RuleExample"

import { loom } from "./loom.rule-file-kind.ts"
import { recipe } from "./recipe.rule-file-kind.ts"
import { theme } from "./theme.rule-file-kind.ts"
import { token } from "./token.rule-file-kind.ts"
import { tokensOnly } from "./tokens-only.rule-lint.ts"

const file = "packages/ui/src/platform/example/example.recipe.ts"

export const ui = rule({
  appliesTo: [recipe],
  description: description({
    examples: [
      example({ code: "const row = { color: Color.Text, gap: Space[3] }", file }),
      example({ code: 'const row = { color: "#abc" }', file, flags: tokensOnly }),
      example({ code: "const gap = Length.Px({ value: 13 })", file, flags: tokensOnly }),
      example({ code: 'const width = "100dvh"', file, flags: tokensOnly }),
      example({ code: "const gap = `1rem`", file, flags: tokensOnly }),
    ],
    summary: "Define visual values in the theme and reference them in recipes.",
    title: "UI recipes",
  }),
  fileKinds: [loom, recipe, theme, token],
  id: "ui",
  linting: [tokensOnly],
})
