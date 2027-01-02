import type { Props } from "@weft/design-system/recipe"
import { Function } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { Input } from "effect/ui/kit"

import { Notice } from "../typography/typography.component.ts"
import { choice, field, form, label } from "./form.recipe.ts"

interface FieldProps<M> {
  readonly disabled?: boolean
  readonly error?: string
  readonly label: string
  readonly name: string
  readonly onUpdate: (value: string) => M
  readonly value: string
}

const labeledInput = <M>(h: Html.H<M>, props: FieldProps<M>, attributes: Html.Attributes) => {
  const errorId = props.name + "-error"
  const labelClass = label.slots.root()

  const input = Input(h, { onUpdate: ({ value }) => props.onUpdate(value), props })
    .class(field.slots.root())
    .attrs({
      ...attributes,
      ...(props.error && { "aria-describedby": errorId, "aria-invalid": "true" }),
      name: props.name,
    })

  return h.div
    .class(labelClass)
    .children(
      h.label.class(labelClass).children(props.label, input),
      props.error && Notice(h, { children: props.error, tone: "error" }).id(errorId),
    )
}

type TextFieldProps<M> = FieldProps<M> & { readonly maxLength: number; readonly secret?: boolean }

const renderTextField = <M>(h: Html.H<M>, props: TextFieldProps<M>) => {
  const attributes = { maxlength: String(props.maxLength), required: "" } as const

  if (props.secret === true) {
    return labeledInput(h, props, {
      ...attributes,
      autocapitalize: "none",
      autocomplete: "one-time-code",
      spellcheck: "false",
      type: "password",
    })
  }

  return labeledInput(h, props, { ...attributes, autocomplete: "off", type: "text" })
}

export const TextField = Function.dual<
  <M>(props: TextFieldProps<NoInfer<M>>) => (h: Html.H<M>) => ReturnType<typeof renderTextField<M>>,
  typeof renderTextField
>(2, renderTextField)

type FormProps<M> = Props<typeof form> & {
  readonly children: View.Children<M, never>
  readonly submit: M
}

const renderForm = <M>(h: Html.H<M>, props: FormProps<M>) =>
  h.form
    .class(form.slots.root(props))
    .attr("method", "post")
    .on("submit", () => props.submit, { preventDefault: true })
    .children(...props.children)

export const Form = Function.dual<
  <M>(props: FormProps<NoInfer<M>>) => (h: Html.H<M>) => ReturnType<typeof renderForm<M>>,
  typeof renderForm
>(2, renderForm)

const renderMonthField = <M>(h: Html.H<M>, props: FieldProps<M>) =>
  labeledInput(h, props, { autocomplete: "off", placeholder: "jjjj-mm", type: "month" })

export const MonthField = Function.dual<
  <M>(props: FieldProps<NoInfer<M>>) => (h: Html.H<M>) => ReturnType<typeof renderMonthField<M>>,
  typeof renderMonthField
>(2, renderMonthField)

type ChoiceProps<M> = {
  checked: boolean
  disabled?: boolean
  label: string
  name: string
  onChange: M
  type: "checkbox" | "radio"
  value: string
}

const renderChoice = <M>(h: Html.H<M>, props: ChoiceProps<M>) =>
  h.label.class(choice.slots.root()).children(
    h.input
      .attrs({ name: props.name, type: props.type, value: props.value })
      .checked(props.checked)
      .disabled(props.disabled === true)
      .on("change", () => props.onChange),
    props.label,
  )

export const Choice = Function.dual<
  <M>(props: ChoiceProps<NoInfer<M>>) => (h: Html.H<M>) => ReturnType<typeof renderChoice<M>>,
  typeof renderChoice
>(2, renderChoice)
