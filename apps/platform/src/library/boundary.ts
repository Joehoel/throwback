import { Effect, Schema, flow } from "effect"
import type { SqlError } from "effect/sql/SqlError"

import { SyncFailure } from "../protocol/sync.ts"

type Reason = typeof SyncFailure.Type

export class LibraryError extends Schema.TaggedError<LibraryError, { readonly brand: unique symbol }>()(
  "LibraryError",
  { reason: SyncFailure, retryAfterSeconds: Schema.optionalKey(Schema.Natural) },
) {}

export const failure = (reason: Reason) => LibraryError.make({ reason })

export const databaseError = Effect.mapError((_: SqlError | Schema.SchemaError) => failure("Unavailable"))

export const json = flow(Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown)), databaseError)

export const decode = <S extends Schema.Decoder<unknown>>(schema: S) => {
  const parse = Schema.decodeUnknownEffect(schema)

  return (value: unknown) => parse(value).pipe(databaseError)
}

export const input = <S extends Schema.Decoder<unknown>>(schema: S) => {
  const parse = Schema.decodeUnknownEffect(schema, { onExcessProperty: "error" })

  return (value: S["Type"]) => parse(value).pipe(Effect.mapError(() => failure("InvalidInput")))
}
