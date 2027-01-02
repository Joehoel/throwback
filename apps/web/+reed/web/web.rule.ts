import { make as rule } from "@kndwin/reed/Rule"
import { make as description } from "@kndwin/reed/RuleDescription"
import { make as example } from "@kndwin/reed/RuleExample"

import { command } from "./command.rule-file-kind.ts"
import { commandsOnly } from "./commands-only.rule-lint.ts"
import { define } from "./define.rule-file-kind.ts"
import { useComponents } from "./use-components.rule-lint.ts"
import { view } from "./view.rule-file-kind.ts"

const file = "apps/web/src/feature/example/example.view.ts"

export const web = rule({
  description: description({
    examples: [
      example({ code: 'Button(h, { label: "Retry", onPress: retry })', file }),
      example({ code: "const folders = album.children", file }),
      example({ code: "const left = event.button === 0", file }),
      example({ code: "const {route} = h.props", file }),
      example({ code: 'h.el("button")', file, flags: useComponents }),
      example({ code: 'html.button.children("Go")', file, flags: useComponents }),
      example({ code: "h.div", file, flags: useComponents }),
      example({ code: 'element.class("custom")', file, flags: useComponents }),
      example({ code: 'fetch("/api/health")', file, flags: commandsOnly }),
      example({ code: 'fetch("/api/health")', file: "apps/web/src/feature/example/example.command.ts" }),
    ],
    summary: "Compose shared components in views and perform requests in commands.",
    title: "Effect UI application",
  }),
  fileKinds: [command, define, view],
  id: "web",
  linting: [useComponents, commandsOnly],
})
