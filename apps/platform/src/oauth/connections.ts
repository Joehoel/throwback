import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

import { queryAsOwner } from "../account/identity.ts"
import { decodeRow } from "../data/database.ts"
import { Connection } from "../protocol/oauth.ts"
import { issuer } from "./server.ts"

const decodeList = decodeRow(
  Schema.Array(
    Schema.Struct({
      ...Connection.fields,
      scopes: Schema.fromJsonString(Connection.fields.scopes),
    }),
  ),
)

const decodeGrant = decodeRow(Schema.Struct({ grantId: Schema.NullOr(Schema.NonEmptyString) }))

export const listConnections = Effect.fn("Connections.list")(function* () {
  const sql = yield* SqlClient

  const rows = yield* queryAsOwner(
    (account) =>
      sql`SELECT id, name, scopes, created_at AS createdAt, expires_at AS expiresAt,
        renewed_at AS renewedAt, last_used_at AS lastUsedAt FROM oauth_connections
      WHERE account_id = (${account}) AND expires_at > unixepoch() ORDER BY created_at DESC, id`,
  )

  return yield* decodeList(rows)
})

const forget = Effect.fn("Connections.forget")(function* (id: string, grantId: string) {
  const { api } = yield* issuer

  yield* Effect.tryPromise({
    catch: () => "cleanup_failed" as const,
    try: () => api.revokeGrant(grantId, id),
  })
})

export const revokeConnection = Effect.fn("Connections.revoke")(function* (id: string) {
  const sql = yield* SqlClient

  const [removed] = yield* queryAsOwner(
    (account) =>
      sql`DELETE FROM oauth_connections WHERE account_id = (${account}) AND id = ${id} RETURNING grant_id AS grantId`,
  )

  if (removed !== undefined) {
    const { grantId } = yield* decodeGrant(removed)

    if (grantId !== null) {
      yield* forget(id, grantId).pipe(Effect.ignore)
    }
  }
})
