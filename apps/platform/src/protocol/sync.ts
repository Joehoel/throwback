import { id } from "@throwback/protocol/photo"
import { Schema } from "effect"

export const SyncInput = Schema.Struct({ checkpoint: id, restart: Schema.optionalKey(Schema.Boolean) })

export const SyncStep = Schema.Struct({
  changed: Schema.Natural,
  checkpoint: id,
  complete: Schema.Boolean,
  received: Schema.Natural,
  removed: Schema.Natural,
})

export { SyncRun, SyncFailure } from "@throwback/protocol/sync"
