import { D1Client } from "@effect/sql-d1"
import { type Cause, Effect, Layer, Schema, SchemaGetter, Array as Arr } from "effect"
import { HttpApiError } from "effect/http-api"
import { SqlClient } from "effect/sql/SqlClient"
import type { SqlError } from "effect/sql/SqlError"

export const databaseError = Effect.mapError((_: SqlError | Schema.SchemaError) =>
  HttpApiError.ServiceUnavailable.make({}),
)

export const authorized = Effect.mapError((error: SqlError | Schema.SchemaError | Cause.NoSuchElementError) =>
  error._tag === "NoSuchElementError"
    ? HttpApiError.Unauthorized.make({})
    : HttpApiError.ServiceUnavailable.make({}),
)

const isArrayBuffer = Schema.is(Schema.instanceOf(ArrayBuffer))

export const bytes = Schema.Array(Schema.Int.check(Schema.isBetween({ maximum: 255, minimum: 0 }))).pipe(
  Schema.decodeTo(Schema.Uint8Array, {
    decode: SchemaGetter.transform((values) => new Uint8Array(values)),
    encode: SchemaGetter.transform((data) => Arr.fromIterable(data)),
  }),
  Schema.refine((value): value is Uint8Array<ArrayBuffer> => isArrayBuffer(value.buffer)),
)

export const decodeRow = <S extends Schema.Decoder<unknown>>(schema: S) => {
  const decode = Schema.decodeUnknownEffect(schema)

  return (value: unknown) => decode(value).pipe(databaseError)
}

export const database = (db: D1Client.D1ClientConfig["db"]) => D1Client.layer({ db }).pipe(Layer.orDie)

export const owner = Effect.fnUntraced(function* (token: Uint8Array) {
  const sql = yield* SqlClient

  return sql`SELECT p.account_id FROM sessions s JOIN passkeys p ON p.credential_id = s.credential_id
    WHERE s.token_hash = ${token} AND s.expires_at > unixepoch()`
})
