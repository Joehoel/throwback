import type { Props } from "@weft/design-system/recipe"
import { getRecipeClasses } from "@weft/engine-html-css/classes"
import { Function } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { container, section, stack, surface } from "./layout.recipe.ts"

type Children<M> = { readonly children: View.Children<M, never> }

type StackProps<M> = Children<M> & Props<typeof stack>

type AxisProps<M> = Omit<StackProps<M>, "direction">

const renderStack = <M>(h: Html.H<M>, props: StackProps<M>) =>
  h.div.class(getRecipeClasses({ props, recipe: stack }).root).children(...props.children)

export const Stack = Function.dual<
  <M>(props: StackProps<NoInfer<M>>) => (h: Html.H<M>) => ReturnType<typeof renderStack<M>>,
  typeof renderStack
>(2, renderStack)

const renderHStack = <M>(h: Html.H<M>, props: AxisProps<M>) => Stack(h, { ...props, direction: "row" })

export const HStack = Function.dual<
  <M>(props: AxisProps<NoInfer<M>>) => (h: Html.H<M>) => ReturnType<typeof renderHStack<M>>,
  typeof renderHStack
>(2, renderHStack)

const renderVStack = <M>(h: Html.H<M>, props: AxisProps<M>) => Stack(h, { ...props, direction: "column" })

export const VStack = Function.dual<
  <M>(props: AxisProps<NoInfer<M>>) => (h: Html.H<M>) => ReturnType<typeof renderVStack<M>>,
  typeof renderVStack
>(2, renderVStack)

type SectionProps<M> = Children<M> & Props<typeof section> & { readonly label: string }

const renderSection = <M>(h: Html.H<M>, props: SectionProps<M>) =>
  h.section
    .class(getRecipeClasses({ props, recipe: section }).root)
    .attr("aria-label", props.label)
    .children(...props.children)

export const Section = Function.dual<
  <M>(props: SectionProps<NoInfer<M>>) => (h: Html.H<M>) => ReturnType<typeof renderSection<M>>,
  typeof renderSection
>(2, renderSection)

type ContainerProps<M> = Children<M> & Props<typeof container>

const renderContainer = <M>(h: Html.H<M>, props: ContainerProps<M>) => {
  const classes = getRecipeClasses({ props, recipe: container })

  if (props.fullScreen === true) {
    return h.main.class(classes.root).children(...props.children)
  }

  return h.div.class(classes.root).children(...props.children)
}

export const Container = Function.dual<
  <M>(props: ContainerProps<NoInfer<M>>) => (h: Html.H<M>) => ReturnType<typeof renderContainer<M>>,
  typeof renderContainer
>(2, renderContainer)

const renderPanel = <M>(h: Html.H<M>, props: Children<M>) =>
  h.div.class(surface.slots.root()).children(...props.children)

export const Panel = Function.dual<
  <M>(props: Children<NoInfer<M>>) => (h: Html.H<M>) => ReturnType<typeof renderPanel<M>>,
  typeof renderPanel
>(2, renderPanel)
