import { GrantedScopes } from "@throwback/protocol/security"
import { Array as Arr, Effect, Redacted, Schema, String as Str } from "effect"
import { HttpApiError } from "effect/http-api"
import { SqlSchema } from "effect/sql"
import { SqlClient } from "effect/sql/SqlClient"

import { authorized, decodeRow } from "../data/database.ts"
import { issuer } from "./server.ts"

export const accessToken = Schema.String.check(
  Schema.isPattern(/^[a-f0-9]{32}:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]{32}$/),
)

const decode = decodeRow(Schema.fromJsonString(GrantedScopes))

export const authenticateOAuth = Effect.fn("OAuth.authenticate")(function* (
  credential: Redacted.Redacted<string>,
) {
  const server = yield* issuer
  const token = Redacted.value(credential)
  const validated = yield* server.validate(token)

  if (validated === null) {
    return yield* HttpApiError.Unauthorized.make({})
  }

  const { clientId, expiresAt, scope, userId } = validated
  const grantId = Str.split(token, ":")[1]
  const sql = yield* SqlClient

  const active = sql`id=${userId} AND grant_id=${grantId} AND client_id=${clientId}
        AND expires_at>unixepoch() AND ${expiresAt}>unixepoch()`

  const lookup = SqlSchema.findOne({
    execute: () => sql`SELECT scopes FROM oauth_connections WHERE ${active}`,
    Request: Schema.Void,
    Result: Schema.Struct({ scopes: Schema.String }),
  })

  const row = yield* lookup().pipe(authorized)
  const granted = yield* decode(row.scopes)
  const scopes = Arr.filter(granted, (right) => Arr.contains(scope, right))

  const account = Effect.succeed(
    sql`SELECT account_id FROM oauth_connections WHERE ${active} AND scopes=${row.scopes}`,
  )

  return { id: userId, principal: { account, scopes } }
})
