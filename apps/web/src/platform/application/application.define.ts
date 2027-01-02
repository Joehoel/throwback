import { Session } from "@throwback/platform/contract"
import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"

import { Protected, Routes } from "../routing/routes.define.ts"

export const Message = UiSchema.TaggedEnum({
  Changed: { replaced: Schema.Boolean, route: Routes },
  Offline: {},
  Restored: { account: Session },
  Retry: {},
  Saved: { account: Session, notice: Schema.String },
})

export const Application = Html.component({
  message: Message,
  model: Schema.Struct({
    account: Session,
    notice: Schema.String,
    returnTo: Schema.NullOr(Protected),
    route: Routes,
    status: Schema.Literals(["idle", "checking", "offline", "ready"]),
  }),
  name: "Throwback",
  props: Schema.Struct({ route: Routes }),
})
