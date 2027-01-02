import { Effect, Logger, Schema } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

import { SyncRun } from "../protocol/sync.ts"
import { decode } from "./boundary.ts"

const standard = new Set([Logger.consoleStructured])
const errors = new Set([Logger.withConsoleError(Logger.formatStructured)])

export const syncLog = Effect.fnUntraced(function* (
  level: "Info" | "Warn" | "Error",
  event: `sync.${string}`,
  fields: Readonly<Record<string, string | number | undefined | null>> = {},
) {
  yield* Effect.logWithLevel(level)(event).pipe(
    Effect.annotateLogs(fields),
    Effect.provideService(Logger.CurrentLoggers, level === "Error" ? errors : standard),
  )
})

const readOutcome = decode(
  Schema.Struct({
    ...SyncRun.fields,
    durationSeconds: Schema.Natural,
    part: Schema.Natural,
    provider: Schema.String,
  }),
)

export const logOutcome = Effect.fn("Library.logOutcome")(
  function* (runId: string, stage: "launch" | "execution" | "recovery") {
    const sql = yield* SqlClient

    const [row] = yield* sql`SELECT r.id,r.part,r.status,r.error,r.pages,r.received,r.changed,r.removed,
      r.updated_at AS updatedAt, max(0,r.updated_at - coalesce(r.started_at,r.updated_at)) AS durationSeconds,
      c.provider FROM photo_sync_runs r JOIN photo_connections c ON c.id = r.connection_id
      WHERE r.id = ${runId}`

    if (row === undefined) {
      return
    }

    const { id, ...outcome } = yield* readOutcome(row)

    const fields = { ...outcome, runId: id, stage }

    yield* outcome.status === "failed"
      ? syncLog("Error", "sync.failed", fields)
      : syncLog("Info", "sync.completed", fields)
  },
  (report, runId, stage) =>
    report.pipe(Effect.catch(() => syncLog("Warn", "sync.outcome_unavailable", { runId, stage }))),
)
