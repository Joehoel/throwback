import { Schema } from "effect"

import { id } from "./photo.ts"

export const SyncFailure = Schema.Literals([
  "AccessDenied",
  "InvalidInput",
  "Missing",
  "RestartRequired",
  "Stale",
  "Unavailable",
])

export const SyncRun = Schema.Struct({
  changed: Schema.Natural,
  error: Schema.NullOr(SyncFailure),
  id,
  pages: Schema.Natural,
  received: Schema.Natural,
  removed: Schema.Natural,
  status: Schema.Literals(["queued", "running", "completed", "failed"]),
  updatedAt: Schema.Int,
}).annotate({ identifier: "SyncRun" })
