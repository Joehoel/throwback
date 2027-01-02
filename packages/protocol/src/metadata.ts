import { DateTime, Option, Schema } from "effect"

export const title = Schema.Trimmed.check(Schema.isBetweenLength(1, 512))

export const Day = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u),
  Schema.makeFilter((value) =>
    DateTime.make(value).pipe(Option.exists((date) => DateTime.formatIsoDateUtc(date) === value)),
  ),
)

export const Orientation = Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: 1 }))

export const Location = Schema.Struct({
  latitude: Schema.Finite.check(Schema.isBetween({ maximum: 90, minimum: -90 })),
  longitude: Schema.Finite.check(Schema.isBetween({ maximum: 180, minimum: -180 })),
}).annotate({ identifier: "Location" })

export const Metadata = Schema.Struct({
  location: Schema.NullOr(Location),
  orientation: Schema.NullOr(Orientation),
  title: Schema.NullOr(Schema.String),
}).annotate({ identifier: "Metadata" })

export const Correction = Schema.Struct({
  location: Schema.optionalKey(Location),
  orientation: Schema.optionalKey(Orientation),
  title: Schema.optionalKey(title),
})
  .check(Schema.isMinProperties(1))
  .annotate({ identifier: "Correction" })
