import type { Scope } from "@throwback/platform/tokens"
import { Choice, Text, VStack } from "@throwback/ui"
import { Array as Arr } from "effect"
import type { Html } from "effect/ui/html"

import { rights } from "./access.define.ts"

export const scopeChoices = <M>({
  available,
  busy,
  h,
  selected,
  toggle,
}: {
  available: ReadonlyArray<Scope>
  busy: boolean
  h: Html.H<M>
  selected: ReadonlyArray<Scope>
  toggle: (scope: Scope) => M
}) =>
  VStack(h, {
    children: [
      Text(h, { children: "Toegang tot je bibliotheek", weight: "strong" }),
      ...Arr.map(available, (scope) =>
        Choice(h, {
          checked: Arr.contains(selected, scope),
          disabled: busy || scope === "library:read",
          label: rights[scope],
          name: "scope",
          onChange: toggle(scope),
          type: "checkbox",
          value: scope,
        }),
      ),
    ],
    gap: "xs",
  })
