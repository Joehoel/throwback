import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

import { owner } from "../data/database.ts"
import type { AccountSession } from "../sources/session.ts"
import { decode, failure, databaseError } from "./boundary.ts"
import { PhotoSources, Selection } from "./provider.ts"

const decodeReference = decode(
  Schema.Struct({
    ...Selection.fields,
    catalogId: Schema.Int,
    remoteId: Schema.String,
    revision: Schema.Int,
    version: Schema.NullOr(Schema.String),
  }),
)

export const preview = Effect.fn("Library.preview")(function* (
  session: AccountSession,
  id: string,
  revision: number,
) {
  const sql = yield* SqlClient
  const account = yield* owner(session.token)

  const [row] =
    yield* sql`SELECT account_id AS accountId, provider, source_id AS sourceId, collection_id AS collectionId, connection_id AS connectionId,
        catalog_id AS catalogId, remote_id AS remoteId, remote_version AS version, revision
        FROM library_photos WHERE account_id = (${account}) AND id = ${id}`.pipe(databaseError)

  if (row === undefined) {
    return yield* failure("Missing")
  }

  const {
    catalogId,
    remoteId,
    revision: currentRevision,
    version,
    ...selection
  } = yield* decodeReference(row)

  if (currentRevision !== revision) {
    return yield* failure("Stale")
  }

  const resolve = yield* PhotoSources
  const provider = yield* resolve(selection)
  const image = yield* provider.preview({ remoteId, version })

  const [current] = yield* sql`SELECT 1 FROM library_photos WHERE account_id = (${account}) AND id = ${id}
        AND revision = ${revision} AND connection_id = ${selection.connectionId} AND catalog_id = ${catalogId}`.pipe(
    databaseError,
  )

  if (current === undefined) {
    return yield* failure("Stale")
  }

  return { image }
})
