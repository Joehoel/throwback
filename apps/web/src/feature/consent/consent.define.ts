import { Choice, Consent, Redirect, RequestId } from "@throwback/platform/oauth"
import { Scope } from "@throwback/platform/tokens"
import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"

export const Action = UiSchema.TaggedEnum({
  Approve: Choice.fields,
  Deny: {},
  Open: {},
})

export const Outcome = UiSchema.TaggedEnum({
  Closed: {},
  Expired: {},
  Loaded: { request: Consent },
  Redirect: Redirect.fields,
})

export const Message = UiSchema.TaggedEnum({
  Approve: {},
  Deny: {},
  Failed: { reason: Schema.String },
  Open: {},
  Resolved: { outcome: Outcome },
  Toggle: { scope: Scope },
})

export const Model = Schema.Struct({
  error: Schema.String,
  pending: Schema.NullOr(Schema.Literals(["Open", "Approve", "Deny", "Done"])),
  request: Schema.NullOr(Consent),
  scopes: Choice.fields.scopes,
})

export const Authorization = Html.component({
  events: Schema.Struct({ account: Schema.Null, notice: Schema.String }),
  message: Message,
  model: Model,
  name: "Authorization",
  props: Schema.Struct({ id: RequestId }),
})
