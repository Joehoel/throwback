import { PersonalToken, TokenRequest, Scope } from "@throwback/platform/tokens"
import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"

const { id } = PersonalToken.fields
const { days } = TokenRequest.fields
const list = Schema.Array(PersonalToken)
export const secret = Schema.Redacted(Schema.String, { disallowJsonEncode: true })

export const Action = UiSchema.TaggedEnum({
  Issue: { request: TokenRequest },
  List: {},
  Revoke: { id },
})

export const Outcome = UiSchema.TaggedEnum({
  Expired: {},
  Issued: { secret, token: PersonalToken },
  Loaded: { tokens: list },
  Revoked: { id },
})

export const Message = UiSchema.TaggedEnum({
  Cancel: {},
  Confirm: { id },
  Copied: { id, ok: Schema.Boolean },
  Copy: {},
  Days: { days },
  Dismiss: {},
  Failed: { reason: Schema.String },
  Issue: {},
  Load: {},
  Name: { name: Schema.String },
  New: {},
  Resolved: { outcome: Outcome },
  Revoke: {},
  Toggle: { scope: Scope },
  Visibility: { visible: Schema.Boolean },
})

export const Model = Schema.Struct({
  busy: Schema.Boolean,
  confirming: Schema.NullOr(id),
  creating: Schema.Boolean,
  days,
  error: Schema.String,
  name: Schema.String,
  notice: Schema.String,
  scopes: Schema.Array(Scope),
  secret: Schema.NullOr(secret),
  tokens: Schema.NullOr(list),
})

export const Tokens = Html.component({
  events: Schema.Struct({ account: Schema.Null, notice: Schema.String }),
  message: Message,
  model: Model,
  name: "Tokens",
  props: Schema.Struct({}),
})
