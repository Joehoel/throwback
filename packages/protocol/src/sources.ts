import { Schema } from "effect"

import { id } from "./photo.ts"

export const Source = Schema.Struct({
  folder: Schema.NullOr(Schema.String),
  id,
  lastSync: Schema.NullOr(Schema.Struct({ completedAt: Schema.Int, photos: Schema.Natural })),
  provider: Schema.String,
  syncing: Schema.Boolean,
}).annotate({ identifier: "Source" })
