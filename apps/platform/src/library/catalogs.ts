import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

import { owner } from "../data/database.ts"
import { Source } from "../protocol/library.ts"
import type { AccountSession } from "../sources/session.ts"
import { decode, failure, databaseError } from "./boundary.ts"
import { Selection } from "./provider.ts"

const decodeSources = decode(
  Schema.Array(
    Schema.Struct({
      ...Source.fields,
      lastSync: Source.fields.lastSync.pipe(Schema.fromJsonString, Schema.NullOr),
      syncing: Schema.BooleanFromBit,
    }),
  ),
)

export const connectedCatalogs = Effect.gen(function* () {
  const sql = yield* SqlClient

  return sql`FROM connected_sources s LEFT JOIN photo_catalogs c
  ON c.connection_id = s.connection_id AND c.collection_id = s.collection_id
  LEFT JOIN photo_sync_runs r ON r.catalog_id = c.id AND r.connection_id = c.connection_id`
})

export const sources = Effect.fn("Library.sources")(function* ({ token }: AccountSession) {
  const sql = yield* SqlClient
  const account = yield* owner(token)

  const results = yield* sql`SELECT s.source_id AS id, c.checkpoint, s.provider, s.collection_name AS folder,
            CASE WHEN r.status IN ('queued','running') THEN 1
                 WHEN r.status = 'failed' THEN 0
                 ELSE c.phase IS NOT NULL AND c.phase <> 'idle' END AS syncing,
            CASE WHEN c.completed_at IS NOT NULL THEN
              json_object('completedAt',c.completed_at,'photos',c.completed_count) END AS lastSync
          ${yield* connectedCatalogs} WHERE s.account_id = (${account}) ORDER BY s.provider`.pipe(
    databaseError,
  )

  return yield* decodeSources(results)
})

const decodeCatalog = decode(
  Schema.Struct({
    ...Selection.fields,
    changeCursor: Schema.NullOr(Schema.NonEmptyString),
    checkpoint: Schema.String,
    continuation: Schema.NullOr(Schema.NonEmptyString),
    id: Schema.Int,
    part: Schema.Natural,
    phase: Schema.Literals(["idle", "scanning", "verifying", "changes", "catchup"]),
    restart: Schema.BooleanFromBit,
    runId: Schema.NullOr(Schema.NonEmptyString),
    scanPage: Schema.Natural,
  }),
)

const fields = Effect.gen(function* () {
  const sql = yield* SqlClient

  return sql`SELECT s.account_id AS accountId, s.source_id AS sourceId, s.provider,
    s.connection_id AS connectionId, s.collection_id AS collectionId, c.id, c.checkpoint, c.continuation, c.scan_page AS scanPage,
    CASE WHEN c.mode = 'full' THEN c.phase ELSE c.mode END AS phase, c.change_cursor AS changeCursor,
    coalesce(r.part,0) AS part, CASE WHEN r.status IN ('queued','running') THEN r.id END AS runId,
    CASE WHEN r.status = 'queued' AND r.restart THEN 1 ELSE 0 END AS restart
    ${yield* connectedCatalogs}`
})

const read = Effect.fn("Library.readCatalog")(function* (row: unknown, token: Uint8Array | null) {
  const { accountId, collectionId, connectionId, provider, sourceId, ...scan } = yield* decodeCatalog(row)

  return {
    ...scan,
    source: { accountId, collectionId, connectionId, provider, sourceId },
    token,
  }
})

export type Catalog = Effect.Success<ReturnType<typeof read>>

export const catalog = Effect.fn("Library.catalog")(function* (session: AccountSession, sourceId: string) {
  const sql = yield* SqlClient
  const account = yield* owner(session.token)

  const [row] =
    yield* sql`${yield* fields} WHERE s.account_id = (${account}) AND s.source_id = ${sourceId}`.pipe(
      databaseError,
    )

  if (row === undefined) {
    return yield* failure("Missing")
  }

  if (row.collectionId === null) {
    return yield* failure("Stale")
  }

  return yield* read(row, session.token)
})

export const scheduledCatalog = Effect.fn("Library.scheduledCatalog")(function* (
  runId: string,
  part: number,
) {
  const sql = yield* SqlClient

  const [row] = yield* sql`${yield* fields} WHERE r.id = ${runId} AND r.part = ${part}
    AND r.status IN ('queued','running')`.pipe(databaseError)

  return row === undefined ? null : yield* read(row, null)
})
