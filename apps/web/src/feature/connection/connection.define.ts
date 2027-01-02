import { Health } from "@throwback/platform/contract"
import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"

export const Message = UiSchema.TaggedEnum({ Connected: Health.fields, Failed: {}, Retry: {} })

export const Connection = Html.component({
  message: Message,
  model: Schema.Union([Schema.Literals(["checking", "offline"]), Health]),
  name: "Platform",
})
