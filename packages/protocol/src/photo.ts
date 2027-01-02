import { DateTime, Option, Schema, String } from "effect"

import { Correction, Day, Metadata } from "./metadata.ts"

export const id = Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/u))
export const revision = Schema.Int.check(Schema.isGreaterThan(0))

const isDay = Schema.is(Day)

const captureTime = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})?)?$/u),
  Schema.makeFilter((time) => isDay(String.slice(time, 0, 10)) && Option.isSome(DateTime.make(time))),
)

const dimension = Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0)))

export const Photo = Schema.Struct({
  capturedAt: Schema.NullOr(captureTime),
  captureSource: Schema.NullOr(Schema.Literals(["provider", "filename"])),
  height: dimension,
  id,
  metadata: Metadata,
  name: Schema.NonEmptyString.check(Schema.isMaxLength(1024)),
  needsReview: Schema.Boolean,
  revision,
  sourceId: id,
  width: dimension,
}).annotate({ identifier: "Photo" })

export const PhotoDetails = Schema.Struct({
  ...Photo.fields,
  correction: Schema.NullOr(Correction),
  original: Metadata,
}).annotate({ identifier: "PhotoDetails" })

export const Thumbnail = Schema.NullOr(
  Schema.String.check(
    Schema.isMaxLength(262_168),
    Schema.isPattern(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/u),
  ),
)
