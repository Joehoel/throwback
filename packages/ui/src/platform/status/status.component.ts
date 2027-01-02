import type { Props } from "@weft/design-system/recipe"
import { getRecipeClasses } from "@weft/engine-html-css/classes"
import { Function } from "effect"
import type { Html } from "effect/ui/html"

import { HStack, VStack } from "../layout/layout.component.ts"
import { Heading, Text } from "../typography/typography.component.ts"
import { status } from "./status.recipe.ts"

interface StatusProps {
  readonly detail: string
  readonly title: string
  readonly tone: NonNullable<Props<typeof status>["tone"]>
}

const renderStatus = <M>(h: Html.H<M>, props: StatusProps) =>
  h.section.attr("aria-live", "polite").children(
    VStack(h, {
      align: "center",
      children: [
        HStack(h, {
          align: "center",
          children: [
            h.span.class(getRecipeClasses({ props, recipe: status }).root).attr("aria-hidden", "true"),
            Heading(h, { children: props.title, level: 1 }),
          ],
        }),
        Text(h, { children: props.detail, size: "detail", tone: "muted" }),
      ],
      gap: "sm",
    }),
  )

export const Status = Function.dual<
  (props: StatusProps) => <M>(h: Html.H<M>) => ReturnType<typeof renderStatus<M>>,
  typeof renderStatus
>(2, renderStatus)
