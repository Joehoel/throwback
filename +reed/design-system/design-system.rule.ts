import { make as rule } from "@kndwin/reed/Rule"
import { make as description } from "@kndwin/reed/RuleDescription"
import { make as example } from "@kndwin/reed/RuleExample"
import { Array as Arr } from "effect"

import { componentFiles } from "./component-files.rule-lint.ts"
import { component } from "./component.rule-file-kind.ts"
import { importBoundaries } from "./import-boundaries.rule-lint.ts"
import { noInlineStyle } from "./no-inline-style.rule-lint.ts"
import { test } from "./test.rule-file-kind.ts"

const web = "apps/web/src/feature/profile/profile.view.ts"
const ui = "packages/ui/src/platform/card/card.component.ts"

export const designSystem = rule({
  description: description({
    examples: [
      example({ code: 'import { Button } from "@throwback/ui"', file: web }),
      example({ code: 'import { Health } from "@throwback/platform/contract"', file: web }),
      example({ code: 'import { Button } from "effect/ui/kit"', file: ui }),
      example({ code: 'import { make } from "@weft/design-system/recipe"', file: ui }),
      example({ code: 'const label = "button.css"', file: web }),
      example({ code: 'import "effect/ui/kit"', file: web, flags: importBoundaries }),
      example({ code: 'import { Button } from "effect/ui/kit/Button"', file: web, flags: importBoundaries }),
      example({ code: 'export * from "@weft/design-system/recipe"', file: web, flags: importBoundaries }),
      example({ code: 'export { weft } from "@throwback/ui/vite"', file: web, flags: importBoundaries }),
      example({ code: 'import("@throwback/ui/src/platform/card")', file: web, flags: importBoundaries }),
      example({
        code: 'import "../../../../../packages/ui/src/main.ts"',
        file: web,
        flags: importBoundaries,
      }),
      example({ code: 'import "./button.css"', file: web, flags: importBoundaries }),
      example({ code: "import(`./${theme}.css`)", file: web, flags: importBoundaries }),
      example({ code: "import(`./button.scss?inline`)", file: web, flags: importBoundaries }),
      example({ code: 'import "@throwback/platform"', file: ui, flags: importBoundaries }),
      example({
        code: 'import type { Health } from "@throwback/platform/contract"',
        file: ui,
        flags: importBoundaries,
      }),
      example({
        code: 'type Session = typeof import("@throwback/platform/contract").Session',
        file: ui,
        flags: importBoundaries,
      }),
      example({ code: 'require("../../../../../apps/web/src/main.ts")', file: ui, flags: importBoundaries }),
      example({ code: 'import web = require("@throwback/web")', file: ui, flags: importBoundaries }),
      example({ files: ["packages/ui/src/platform/card/card.component.ts"], flags: componentFiles }),
      example({ files: ["apps/web/src/feature/profile/profile.component.ts"], flags: componentFiles }),
      example({
        files: Arr.map(
          ["component", "recipe", "loom"],
          (kind) => `packages/ui/src/platform/card/card.${kind}.ts`,
        ),
      }),
      example({
        files: Arr.map(
          ["component", "define", "view", "test"],
          (kind) => `apps/web/src/feature/profile/profile.${kind}.ts`,
        ),
      }),
      example({ code: 'Button(h, { label: "Retry", onPress: retry })' }),
      example({ code: 'h.div.style({ padding: "13px" })', flags: noInlineStyle }),
      example({ code: 'h.div.attr("style", "color: red")', flags: noInlineStyle }),
      example({ code: 'h.div.attrs({ id: "x", style: "display:none" })', flags: noInlineStyle }),
      example({ code: "Button(h, { style: styles })", flags: noInlineStyle }),
      example({ code: 'node.style.color = "red"', flags: noInlineStyle }),
    ],
    summary: "Use typed recipes for all styling.",
    title: "Throwback design system",
  }),
  fileKinds: [component, test],
  id: "design-system",
  linting: [noInlineStyle, componentFiles, importBoundaries],
})
