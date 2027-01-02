import type { Props } from "@weft/design-system/recipe"
import { getRecipeClasses } from "@weft/engine-html-css/classes"
import { Function } from "effect"
import type { Renderer } from "effect/ui"
import type { Html } from "effect/ui/html"

import { heading, text } from "./typography.recipe.ts"

interface Content {
  readonly children: string
}

type HeadingProps = Content & Props<typeof heading> & { readonly level: 1 | 2 | 3 }

const renderHeading = <M>(h: Html.H<M>, props: HeadingProps) => {
  const title = { 1: h.h1, 2: h.h2, 3: h.h3 }[props.level]

  return title.class(getRecipeClasses({ props, recipe: heading }).root).children(props.children)
}

export const Heading = Function.dual<
  (props: HeadingProps) => <M>(h: Html.H<M>) => ReturnType<typeof renderHeading<M>>,
  typeof renderHeading
>(2, renderHeading)

type TextProps = Content & Props<typeof text>

const renderText = <M>(h: Html.H<M>, props: TextProps) =>
  h.p.class(getRecipeClasses({ props, recipe: text }).root).children(props.children)

export const Text = Function.dual<
  (props: TextProps) => <M>(h: Html.H<M>) => ReturnType<typeof renderText<M>>,
  typeof renderText
>(2, renderText)

type NoticeProps = Content & {
  readonly focusTarget?: Renderer.Ref<HTMLParagraphElement>
  readonly tone: "error" | "success" | "muted"
}

const renderNotice = <M>(h: Html.H<M>, props: NoticeProps) => {
  let role: "status" | "alert" = "status"

  if (props.tone === "error") {
    role = "alert"
  }

  const notice = Text(h, { children: props.children, size: "detail", tone: props.tone }).attr("role", role)

  if (props.focusTarget !== undefined) {
    return notice.attr("tabindex", "-1").ref(props.focusTarget)
  }

  return notice
}

export const Notice = Function.dual<
  (props: NoticeProps) => <M>(h: Html.H<M>) => ReturnType<typeof renderNotice<M>>,
  typeof renderNotice
>(2, renderNotice)
