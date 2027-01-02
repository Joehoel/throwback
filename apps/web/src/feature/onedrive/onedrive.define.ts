import { Connection, Folders, Preview, ItemId, Month } from "@throwback/platform/onedrive"
import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"

import { Drive } from "../../platform/routing/routes.define.ts"

const cursor = Schema.NullOr(Schema.String)

export const Action = UiSchema.TaggedEnum({
  Browse: { cursor, id: Schema.NullOr(ItemId) },
  Connect: {},
  Disconnect: {},
  Preview: { cursor, month: Schema.NullOr(Month) },
  Select: { id: ItemId },
  Status: {},
})

export const Outcome = UiSchema.TaggedEnum({
  Connection: { connection: Connection },
  Folders: { folders: Folders },
  Photos: { preview: Preview },
  Redirect: { url: Schema.String },
  Saved: { result: Schema.Literals(["disconnected", "selected"]) },
})

export const Problem = Schema.Literals([
  "expired",
  "consent",
  "missing",
  "changed",
  "busy",
  "offline",
  "month",
])

export const Message = UiSchema.TaggedEnum({
  Failed: { problem: Problem },
  Filter: {},
  MonthChanged: { value: Schema.String },
  Resolved: { outcome: Outcome },
  Run: { action: Action },
})

export const Model = Schema.Struct({
  action: Action,
  busy: Schema.Boolean,
  connection: Schema.NullOr(Connection),
  folders: Schema.NullOr(Folders),
  month: Schema.String,
  pages: Schema.Array(cursor),
  preview: Schema.NullOr(Preview),
  problem: Schema.NullOr(Problem),
})

export const OneDrive = Html.component({
  events: Schema.Struct({ account: Schema.Null, notice: Schema.String }),
  message: Message,
  model: Model,
  name: "OneDrive",
  props: Schema.Struct({ route: Drive }),
})
