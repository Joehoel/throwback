import { Context, Duration, Effect, Schedule, Schema } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

import { identifier } from "../auth/crypto.ts"
import { owner } from "../data/database.ts"
import { SyncRun, type SyncInput, type SyncFailure } from "../protocol/sync.ts"
import type { AccountSession } from "../sources/session.ts"
import { decode, failure, databaseError, type LibraryError } from "./boundary.ts"
import { connectedCatalogs } from "./catalogs.ts"
import { logOutcome, syncLog } from "./telemetry.ts"

export const inactivity = Duration.toSeconds("5 minutes")

export class StartSync extends Context.Service<
  StartSync,
  ((id: string) => Effect.Effect<void, LibraryError>) | null
>()("@throwback/platform/library/runs/StartSync") {}

const readRun = decode(SyncRun)

const readCurrent = decode(
  Schema.Struct({
    ...SyncRun.fields,
    checkpoint: Schema.String,
    initial: Schema.String,
    overdue: Schema.BooleanFromBit,
    restart: Schema.BooleanFromBit,
  }),
)

const latest = Effect.fnUntraced(function* (token: Uint8Array, sourceId: string) {
  const sql = yield* SqlClient
  const account = yield* owner(token)

  return sql`SELECT r.id, r.initial_checkpoint AS initial, c.checkpoint, r.restart, r.status, r.error, r.pages, r.changed,
             r.updated_at <= unixepoch()-${inactivity} AS overdue,
             r.received, r.removed, r.updated_at AS updatedAt
      ${yield* connectedCatalogs}
      WHERE s.account_id = (${account}) AND s.source_id = ${sourceId}`
})

export const syncStatus = Effect.fn("Library.syncStatus")(function* (
  { token }: AccountSession,
  sourceId: string,
) {
  const status = yield* latest(token, sourceId)
  const [row] = yield* status.pipe(databaseError)

  if (row === undefined) {
    return yield* failure("Missing")
  }

  return row.id === null ? null : yield* readRun(row)
})

export const startSync = Effect.fn("Library.startSync")(function* (
  session: AccountSession,
  sourceId: string,
  { checkpoint, restart = false }: typeof SyncInput.Type,
) {
  const id = yield* identifier

  const sql = yield* SqlClient
  const account = yield* owner(session.token)

  const [, [row]] = yield* sql
    .batch([
      sql`INSERT INTO photo_sync_runs (catalog_id,id,connection_id,initial_checkpoint,restart,status,started_at)
        SELECT c.id, ${id}, c.connection_id, c.checkpoint, ${Number(restart)}, 'queued', unixepoch()
        FROM photo_catalogs c JOIN connected_sources s
          ON s.connection_id = c.connection_id AND s.collection_id = c.collection_id
        WHERE c.checkpoint = ${checkpoint} AND s.source_id = ${sourceId}
          AND s.account_id = (${account})
        ON CONFLICT(catalog_id) DO UPDATE SET id = excluded.id, connection_id = excluded.connection_id,
          initial_checkpoint = excluded.initial_checkpoint, restart = excluded.restart, status = 'queued',
          error = NULL, updated_at = unixepoch(), started_at = unixepoch(), part = 0, recoveries = 0,
          pages = 0, changed = 0, received = 0, removed = 0
        WHERE connection_id <> excluded.connection_id OR status IN ('failed','completed')
          OR (excluded.restart AND (initial_checkpoint <> excluded.initial_checkpoint OR NOT restart))`,
      yield* latest(session.token, sourceId),
    ])
    .pipe(databaseError)

  if (row === undefined) {
    return yield* failure("Missing")
  }

  if (row.id === null) {
    return yield* failure("Stale")
  }

  const {
    checkpoint: latestCheckpoint,
    initial,
    overdue,
    restart: requestedRestart,
    ...current
  } = yield* readCurrent(row)

  const resume = overdue && current.status === "running" && checkpoint === latestCheckpoint && !restart

  if (!resume && (initial !== checkpoint || requestedRestart !== restart)) {
    return yield* failure("Stale")
  }

  if (current.status === "queued" || (overdue && current.status === "running")) {
    const launch = yield* StartSync

    if (launch === null) {
      if (current.id === id) {
        yield* failSync({ part: 0, runId: id }, "Unavailable", "launch")
      }

      return yield* failure("Unavailable")
    }

    // WARNING: An RPC timeout can follow a successful launch. Only fail a confirmed rejection.
    yield* launch(current.id).pipe(
      Effect.retry({
        schedule: Schedule.spaced("200 millis"),
        times: 1,
        while: ({ reason }) => reason === "Unavailable",
      }),
      Effect.tapError(({ reason }) =>
        syncLog("Warn", "sync.dispatch_unconfirmed", { reason, runId: current.id }),
      ),
    )
  }

  return current
})

export interface SyncPart {
  readonly part: number
  readonly runId: string
}

export const failSync = Effect.fn("Library.failSync")(function* (
  { part, runId }: SyncPart,
  reason: typeof SyncFailure.Type,
  stage: "launch" | "execution" | "recovery",
) {
  const sql = yield* SqlClient
  const active = stage === "launch" ? sql`status = 'queued'` : sql`status IN ('queued','running')`
  const due = stage === "recovery" ? sql`AND updated_at <= unixepoch()-${inactivity}` : sql``

  const [failed] =
    yield* sql`UPDATE photo_sync_runs SET status='failed', error=${reason}, updated_at=unixepoch()
        WHERE id=${runId} AND part=${part} AND ${active} ${due} RETURNING 1`.pipe(databaseError)

  if (failed !== undefined) {
    yield* logOutcome(runId, stage)
  }
})
