import { Connection } from "@throwback/platform/oauth"
import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"

const { id } = Connection.fields
const apps = Schema.Array(Connection)

export const controls = {
  cancel: Html.ref("Cancel", "button"),
  notice: Html.ref("Notice", "p"),
  revoke: Html.ref("Revoke", "button"),
}

export const Action = UiSchema.TaggedEnum({
  List: {},
  Revoke: { id },
})

export const Outcome = UiSchema.TaggedEnum({
  Expired: {},
  Loaded: { apps },
  Revoked: { id },
})

export const Message = UiSchema.TaggedEnum({
  Cancel: {},
  Confirm: { id },
  Failed: { reason: Schema.String },
  Load: {},
  Resolved: { outcome: Outcome },
  Revoke: {},
})

export const Model = Schema.Struct({
  apps: Schema.NullOr(apps),
  busy: Schema.Boolean,
  confirming: Schema.NullOr(id),
  error: Schema.String,
  notice: Schema.String,
})

export const ConnectedApps = Html.component({
  events: Schema.Struct({ account: Schema.Null, notice: Schema.String }),
  message: Message,
  model: Model,
  name: "ConnectedApps",
  props: Schema.Struct({}),
})
