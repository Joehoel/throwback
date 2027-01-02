import { id } from "@throwback/protocol/photo"
import { Context, Effect, Schema } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

import { databaseError, decode, type LibraryError } from "./boundary.ts"
import { failSync, inactivity, type SyncPart } from "./runs.ts"
import { syncLog } from "./telemetry.ts"

export class SyncEngine extends Context.Service<
  SyncEngine,
  {
    readonly inspect: (task: SyncPart) => Effect.Effect<"absent" | "active" | "ended", LibraryError>
    readonly start: (task: SyncPart) => Effect.Effect<void, LibraryError>
  }
>()("@throwback/platform/library/recovery/SyncEngine") {}

const attempt = Schema.Struct({
  overdue: Schema.BooleanFromBit,
  part: Schema.Natural,
  recoveries: Schema.Natural,
  runId: id,
  status: Schema.Literals(["queued", "running"]),
})

const readAttempts = decode(Schema.Array(attempt))
const maxRecoveries = 3

const dispatch = Effect.fn("Library.dispatchSync")(function* (run: typeof attempt.Type) {
  const { part, runId } = run
  const task = { part, runId }
  const engine = yield* SyncEngine

  if (!run.overdue) {
    if (run.status === "queued") {
      yield* engine.start(task)
    }

    return
  }

  const state = yield* engine.inspect(task)

  if (state !== "active" && run.recoveries >= maxRecoveries) {
    return yield* failSync(task, "Unavailable", "recovery")
  }

  const sql = yield* SqlClient
  const next = state === "ended" ? part + 1 : part

  const [claimed] = yield* sql`UPDATE photo_sync_runs SET part=${next}, updated_at=unixepoch(),
        recoveries=recoveries+${Number(state !== "active")}
      WHERE id=${runId} AND part=${part} AND status IN ('queued','running')
        AND updated_at <= unixepoch()-${inactivity} RETURNING 1`.pipe(databaseError)

  if (claimed !== undefined && state !== "active") {
    yield* syncLog("Warn", "sync.recovering", { attempt: run.recoveries + 1, part: next, runId, state })

    yield* engine.start({ part: next, runId })
  }
})

export const dispatchSync = Effect.fn("Library.dispatch")(function* (runId?: string) {
  const sql = yield* SqlClient
  const due = sql`r.updated_at <= unixepoch()-${inactivity}`
  const filter = runId === undefined ? due : sql`r.id = ${runId}`

  const runs = yield* sql`SELECT r.id AS runId, r.part, r.recoveries, r.status, ${due} AS overdue
    FROM photo_sync_runs r JOIN photo_catalogs c ON c.id = r.catalog_id AND c.connection_id = r.connection_id
    WHERE r.status IN ('queued','running') AND ${filter}
    ORDER BY r.updated_at LIMIT 12`.pipe(databaseError, Effect.flatMap(readAttempts))

  yield* Effect.forEach(
    runs,
    (run) =>
      runId === undefined
        ? dispatch(run).pipe(
            Effect.catch(({ reason }) =>
              syncLog("Error", "sync.recovery_error", { reason, runId: run.runId }),
            ),
          )
        : dispatch(run),
    { concurrency: 2, discard: true },
  )
})

export const reserveNextPart = Effect.fn("Library.reserveNextPart")(function* ({ part, runId }: SyncPart) {
  const sql = yield* SqlClient
  const active = sql`id=${runId} AND status IN ('queued','running')`

  const [, next] = yield* sql
    .batch([
      sql`UPDATE photo_sync_runs SET part=part+1, updated_at=unixepoch() WHERE ${active} AND part=${part}`,
      sql`SELECT 1 FROM photo_sync_runs WHERE ${active} AND part=${part + 1}`,
    ])
    .pipe(databaseError)

  return next.length === 1
})
