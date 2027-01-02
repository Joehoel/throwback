import { Array as Arr, Effect, Schema, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { SqlSchema } from "effect/sql"
import { SqlClient } from "effect/sql/SqlClient"

import { databaseError, owner } from "../data/database.ts"
import type { SourceSession, SourceAccount } from "./session.ts"

const record = Schema.Struct({
  accountId: Schema.String,
  collectionId: Schema.NullOr(Schema.String),
  collectionName: Schema.NullOr(Schema.String),
  credentials: Schema.String,
  expiresAt: Schema.Int,
  externalId: Schema.String,
  id: Schema.String,
  provider: Schema.String,
})

export type Link = typeof record.Type

const connection = SqlSchema.findOneOption({
  execute: Effect.fnUntraced(function* ({ accountId, provider }) {
    const sql = yield* SqlClient

    return yield* sql`SELECT id, account_id AS accountId, provider, external_id AS externalId,
        credentials, expires_at AS expiresAt, collection_id AS collectionId, collection_name AS collectionName
        FROM photo_connections WHERE account_id = ${accountId} AND provider = ${provider}`
  }),
  Request: Schema.Struct({ accountId: Schema.String, provider: Schema.String }),
  Result: record,
})

export const find = Effect.fn("Sources.find")((session: SourceAccount) =>
  connection(session).pipe(databaseError, Effect.map(Option.getOrNull)),
)

export const load = Effect.fn("Sources.load")(function* (session: SourceAccount) {
  const row = yield* find(session)

  if (row === null) {
    return yield* HttpApiError.Conflict.make({})
  }

  return row
})

export const rotate = Effect.fn("Sources.rotate")(function* (
  link: Link,
  credentials: string,
  expiresAt: number,
) {
  const sql = yield* SqlClient

  const rows = yield* sql`UPDATE photo_connections SET credentials = ${credentials}, expires_at = ${expiresAt}
        WHERE account_id = ${link.accountId} AND provider = ${link.provider} AND id = ${link.id}
          AND credentials = ${link.credentials} RETURNING 1`.pipe(databaseError)

  return rows.length === 1
})

export const connectionsFor = Effect.fn("Sources.connectionsFor")(function* (session: SourceSession) {
  const sql = yield* SqlClient
  const account = yield* owner(session.token)

  const ensureCatalog = (
    connectionId: string,
  ) => sql`INSERT INTO photo_catalogs (connection_id, collection_id)
      SELECT id,collection_id FROM photo_connections
      WHERE id = ${connectionId} AND account_id = ${session.accountId} AND collection_id IS NOT NULL
      ON CONFLICT(connection_id) DO NOTHING`

  const select = Effect.fn("Sources.select")(function* (
    link: Pick<Link, "id" | "collectionId">,
    collection: { id: string; name: string },
  ) {
    const [result] = yield* sql
      .batch([
        sql`UPDATE photo_connections SET collection_id = ${collection.id}, collection_name = ${collection.name}
          WHERE account_id = (${account}) AND provider = ${session.provider}
            AND id = ${link.id} AND collection_id IS ${link.collectionId}
          RETURNING 1`,
        sql`DELETE FROM photo_catalogs WHERE connection_id = ${link.id} AND collection_id <> ${collection.id}
          AND EXISTS (SELECT 1 FROM photo_connections WHERE account_id = (${account})
            AND id = ${link.id} AND collection_id = ${collection.id})`,
        ensureCatalog(link.id),
      ])
      .pipe(databaseError)

    if (Arr.isReadonlyArrayEmpty(result)) {
      return yield* HttpApiError.Conflict.make({})
    }
  })

  const unlink = sql
    .batch([
      sql`DELETE FROM source_authorizations WHERE account_id = (${account}) AND provider = ${session.provider}`,
      sql`DELETE FROM photo_connections WHERE account_id = (${account}) AND provider = ${session.provider}`,
    ])
    .pipe(databaseError, Effect.asVoid)

  const finish = Effect.fn("Sources.finish")(function* (digest: Uint8Array, link: Link) {
    const [result] = yield* sql
      .batch([
        sql`INSERT INTO photo_connections (account_id, provider, id, external_id, credentials, expires_at, collection_id, collection_name)
          SELECT account_id, provider, ${link.id}, ${link.externalId}, ${link.credentials}, ${link.expiresAt},
                 ${link.collectionId}, ${link.collectionName} FROM source_authorizations
          WHERE account_id = (${account}) AND provider = ${session.provider}
            AND session_hash = ${session.token} AND state_hash = ${digest}
            AND claimed = 1 AND expires_at > unixepoch()
          ON CONFLICT(account_id, provider) DO UPDATE SET id = excluded.id,
            credentials = excluded.credentials, expires_at = excluded.expires_at
          WHERE photo_connections.external_id = excluded.external_id RETURNING id`,
        sql`INSERT INTO photo_sources (account_id,provider,external_id)
          SELECT account_id,provider,external_id FROM photo_connections
          WHERE id = ${link.id} AND account_id = ${session.accountId} AND provider = ${session.provider}
          ON CONFLICT(account_id,provider,external_id) DO NOTHING`,
        ensureCatalog(link.id),
      ])
      .pipe(databaseError)

    if (Arr.isReadonlyArrayEmpty(result)) {
      return yield* HttpApiError.Conflict.make({})
    }
  })

  return { finish, select, unlink }
})
