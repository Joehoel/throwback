import { Account, Session } from "@throwback/platform/contract"
import { CreationOptions } from "@throwback/platform/passkeys"
import { Array as Arr, Option, Record, Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"

import { Guest, Member } from "../../platform/routing/routes.define.ts"

const registration = { displayName: Schema.String, invitation: Schema.String }
const key = { id: Schema.String, name: Schema.String }
const enrollment = { name: Schema.String, options: CreationOptions }

export const Action = UiSchema.TaggedEnum({
  Authorize: { name: Schema.String },
  EndOthers: {},
  Enroll: enrollment,
  Login: {},
  Logout: {},
  Register: registration,
  Remove: { id: Schema.String },
  Rename: { displayName: Schema.String },
  RenameKey: key,
})

const saved = Schema.Struct({ account: Session, notice: Schema.String })

export const Outcome = UiSchema.TaggedEnum({
  Authorized: enrollment,
  Done: saved.fields,
})

export const Message = UiSchema.TaggedEnum({
  ConfirmRemove: {},
  Failed: { reason: Schema.String },
  InvitationChanged: { value: Schema.String },
  NameChanged: { value: Schema.String },
  Resolved: { outcome: Outcome },
  Run: { action: Action },
})

export const Model = Schema.Struct({
  confirming: Schema.Boolean,
  errors: Schema.Struct({
    invitation: Schema.optional(Schema.String),
    name: Schema.optional(Schema.String),
    request: Schema.optional(Schema.String),
  }),
  invitation: Schema.String,
  name: Schema.String,
  options: Schema.NullOr(CreationOptions),
  pending: Schema.NullOr(Schema.Literals(Record.keys(Action.cases))),
})

export const findPasskey = (id: string) => (account: typeof Session.Type) =>
  Arr.findFirst(account?.passkeys ?? [], (item) => item.id === id).pipe(Option.getOrUndefined)

export const Accounts = Html.component({
  events: saved,
  message: Message,
  model: Model,
  name: "Throwback Accounts",
  props: Schema.Union([
    Schema.Struct({ account: Schema.Null, notice: Schema.String, route: Guest }),
    Schema.Struct({ account: Account, notice: Schema.String, route: Member }),
  ]),
})
