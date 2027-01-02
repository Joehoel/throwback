import { Effect, Redacted, Schema } from "effect"
import { HttpApiError } from "effect/http-api"
import { SqlSchema } from "effect/sql"
import { SqlClient } from "effect/sql/SqlClient"

import { authorized } from "../data/database.ts"
import { accessToken, authenticateOAuth } from "../oauth/access.ts"
import { PersonalToken, secret } from "../protocol/tokens.ts"
import { hash } from "./crypto.ts"

export const isCredential = Schema.is(Schema.Union([secret, accessToken]))
const valid = Schema.is(secret)

const lookup = SqlSchema.findOne({
  execute: Effect.fnUntraced(function* (digest) {
    const sql = yield* SqlClient

    return yield* sql`SELECT id, scopes FROM personal_tokens WHERE token_hash = ${digest} AND expires_at > unixepoch()`
  }),
  Request: Schema.Uint8Array,
  Result: Schema.Struct({
    id: PersonalToken.fields.id,
    scopes: Schema.fromJsonString(PersonalToken.fields.scopes),
  }),
})

export const authenticatePersonal = Effect.fn("Tokens.authenticate")(function* (
  token: Redacted.Redacted<string>,
) {
  const value = Redacted.value(token)

  if (!valid(value)) {
    return yield* HttpApiError.Unauthorized.make({})
  }

  const digest = yield* hash(value)
  const { id, scopes } = yield* lookup(digest).pipe(authorized)

  const account = Effect.gen(function* () {
    const sql = yield* SqlClient

    return sql`SELECT account_id FROM personal_tokens WHERE id = ${id} AND token_hash = ${digest}
       AND expires_at > unixepoch()`
  })

  return { id, principal: { account, scopes } }
})

export const authenticate = Effect.fn("Bearer.authenticate")(function* (token: Redacted.Redacted<string>) {
  if (token.pipe(Redacted.value, valid)) {
    return yield* authenticatePersonal(token)
  }

  return yield* authenticateOAuth(token)
})
