import { make } from "@weft/loom/loom"
import { HtmlLocator } from "effect/ui/html/testing"

import { Button } from "../button/button.component.ts"
import { Container, Section } from "../layout/layout.component.ts"
import { Notice } from "../typography/typography.component.ts"
import { Choice, Form, MonthField, TextField } from "./form.component.ts"

export const form = make({
  args: { disabled: false, error: "", saved: false, secret: false, value: "" },
  render: (h, args) =>
    Container(h, {
      children: [
        Section(h, {
          children: [
            Form(h, {
              children: [
                TextField(h, {
                  disabled: args.disabled,
                  error: args.error,
                  label: "Naam",
                  maxLength: 64,
                  name: "name",
                  onUpdate: (value) => ({ saved: false, value }),
                  secret: args.secret,
                  value: args.value,
                }),
                Button(h, { disabled: args.disabled, label: "Opslaan", submit: true, tone: "primary" }),
                args.saved && Notice(h, { children: "Opgeslagen", tone: "success" }),
              ],
              submit: { saved: true },
            }),
          ],
          label: "Formulier",
          width: "access",
        }),
      ],
    }),
  scenarios: {
    disabled: { args: { disabled: true, value: "Robin" }, steps: [] },
    error: { args: { error: "Vul je naam in." }, steps: [] },
    save: [
      (root: HTMLElement) =>
        HtmlLocator.type(HtmlLocator.getByRole(root, "textbox", { name: "Naam" }), "Robin"),
      (root: HTMLElement) => HtmlLocator.click(HtmlLocator.getByRole(root, "button", { name: "Opslaan" })),
    ],
    secret: { args: { secret: true, value: "test" }, steps: [] },
  },
  title: "Form",
})

export const month = make({
  args: { disabled: false, searched: false, value: "2024-08" },
  render: (h, args) =>
    Container(h, {
      children: [
        Section(h, {
          children: [
            Form(h, {
              children: [
                MonthField(h, {
                  disabled: args.disabled,
                  label: "Filter op maand",
                  name: "month",
                  onUpdate: (value) => ({ searched: false, value }),
                  value: args.value,
                }),
                Button(h, { disabled: args.disabled, icon: "search", label: "Zoeken", submit: true }),
              ],
              inline: true,
              submit: { searched: true },
            }),
            args.searched && Notice(h, { children: args.value || "Alle maanden", tone: "muted" }),
          ],
          label: "Fotofilter",
          width: "profile",
        }),
      ],
    }),
  scenarios: { disabled: { args: { disabled: true }, steps: [] }, empty: { args: { value: "" }, steps: [] } },
  title: "Maandkiezer",
})

export const choice = make({
  args: { checked: false, disabled: false },
  render: (h, args) =>
    Choice(h, {
      ...args,
      label: "Voorbeelden bekijken",
      name: "example",
      onChange: { checked: !args.checked },
      type: "checkbox",
      value: "previews",
    }),
  scenarios: {
    disabled: { args: { disabled: true }, steps: [] },
    selected: { args: { checked: true }, steps: [] },
  },
  title: "Keuze",
})
