import type { Props } from "@weft/design-system/recipe"
import { getRecipeClasses } from "@weft/engine-html-css/classes"
import { Array as Arr, Function } from "effect"
import type { Html } from "effect/ui/html"
import { Button as KitButton } from "effect/ui/kit"

import { button } from "./button.recipe.ts"
import { icons } from "./icon.token.ts"

type Control = Omit<Props<typeof button>, "busy" | "iconOnly"> & {
  readonly accessibleLabel?: string
  readonly disabled?: boolean
  readonly icon?: keyof typeof icons
  readonly label: string
}

type ButtonProps<M> = Control & { readonly busy?: boolean } & (
    | { readonly onPress: M; readonly submit?: false }
    | { readonly onPress?: never; readonly submit: true }
  )

const iconAttributes = {
  "aria-hidden": "true",
  fill: "none",
  stroke: "currentColor",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "stroke-width": "1.5",
  viewBox: "0 0 24 24",
} as const

const icon = <M>(h: Html.H<M>, name: keyof typeof icons) =>
  h.svg
    .class(button.slots.icon())
    .attrs(iconAttributes)
    .children(...Arr.map(icons[name], ([, { d }]) => h.path.attr("d", String(d))))

const control = <M>(h: Html.H<M>, props: Control) => {
  const classes = getRecipeClasses({ props, recipe: button })
  const label = h.span.class(classes.label).children(props.icon && icon(h, props.icon), props.label)

  return { classes, label, name: props.accessibleLabel ?? props.label }
}

type LinkProps = Control & { readonly href: string }

const renderLink = <M>(h: Html.H<M>, props: LinkProps) => {
  const { classes, label, name } = control(h, props)
  let link

  if (props.disabled === true) {
    link = h.span.attrs({ "aria-disabled": "true", role: "link" })
  } else {
    link = h.a.attr("href", props.href)
  }

  return link
    .class(classes.root)
    .attr("aria-label", name)
    .children(label, props.tone === "row" && icon(h, "chevron"))
}

export const Link = Function.dual<
  (props: LinkProps) => <M>(h: Html.H<M>) => ReturnType<typeof renderLink<M>>,
  typeof renderLink
>(2, renderLink)

type IconButtonProps<M> = Pick<Control, "disabled" | "label"> & {
  readonly icon: keyof typeof icons
  readonly onPress: M
}

const renderIconButton = <M>(h: Html.H<M>, props: IconButtonProps<M>) =>
  KitButton(h, { onPress: props.onPress, props: { disabled: props.disabled } })
    .class(button.slots.root({ iconOnly: true }))
    .attrs({ "aria-label": props.label, title: props.label })
    .children(icon(h, props.icon))

export const IconButton = Function.dual<
  <M>(props: IconButtonProps<NoInfer<M>>) => (h: Html.H<M>) => ReturnType<typeof renderIconButton<M>>,
  typeof renderIconButton
>(2, renderIconButton)

const renderButton = <M>(h: Html.H<M>, props: ButtonProps<M>) => {
  const { classes, label, name } = control(h, props)

  const element = KitButton(h, {
    onPress: props.onPress,
    props: { disabled: props.disabled || props.busy, ...(props.submit && { type: "submit" }) },
  })
    .class(classes.root)
    .attr("aria-label", name)

  if (props.busy !== true) {
    return element.children(label)
  }

  return element.attr("aria-busy", "true").children(
    label,
    h.span
      .class(classes.progress)
      .attr("role", "status")
      .children(props.label + "…"),
  )
}

export const Button = Function.dual<
  <M>(props: ButtonProps<NoInfer<M>>) => (h: Html.H<M>) => ReturnType<typeof renderButton<M>>,
  typeof renderButton
>(2, renderButton)
