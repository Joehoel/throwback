import { Schema } from "effect"

import { Location, Orientation, title } from "./metadata.ts"
import { revision } from "./photo.ts"

export const CorrectPhoto = Schema.Struct({
  changes: Schema.NullOr(
    Schema.Struct({
      location: Location.pipe(Schema.NullOr, Schema.optionalKey),
      orientation: Orientation.pipe(Schema.NullOr, Schema.optionalKey),
      title: title.pipe(Schema.NullOr, Schema.optionalKey),
    }).check(Schema.isMinProperties(1)),
  ),
  reviewed: Schema.optionalKey(Schema.Boolean),
  revision,
}).annotate({ identifier: "CorrectPhoto" })
