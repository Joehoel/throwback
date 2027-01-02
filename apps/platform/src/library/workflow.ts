import { id } from "@throwback/protocol/photo"
import { Clock, Duration, Effect, MutableRef, Result, Schedule, Schema } from "effect"
import { Activity, DurableClock, Workflow } from "effect/workflow"

import { SyncFailure } from "../protocol/sync.ts"
import { LibraryError } from "./boundary.ts"
import { handoffAt, RequestCount, requestLimit } from "./budget.ts"
import { scheduledCatalog } from "./catalogs.ts"
import { reserveNextPart } from "./recovery.ts"
import { failSync } from "./runs.ts"
import { advance } from "./sync.ts"
import { syncLog } from "./telemetry.ts"

const pagesPerBatch = 8
const batchBudget = Duration.toNanosUnsafe("30 seconds")
const batchesPerWorkflow = 96
const retries = 3

const retryable = ({ reason, retryAfterSeconds = 0 }: LibraryError) =>
  reason === "Unavailable" && retryAfterSeconds <= Duration.toSeconds("1 day")

export const retrySchedule = Schedule.exponential("2 seconds").pipe(
  Schedule.setInputType<LibraryError>(),
  Schedule.modifyDelay(({ duration, input }) =>
    duration.pipe(Duration.max(Duration.seconds(input.retryAfterSeconds ?? 0)), Effect.succeed),
  ),
)

const payload = Schema.Struct({ part: Schema.Natural, runId: id })
const result = Schema.Struct({ complete: Schema.Boolean, requests: Schema.Natural })
const batchFailure = Schema.Struct({ error: LibraryError, requests: Schema.Natural })

export const PhotoSync = Workflow.make("PhotoSync", {
  error: SyncFailure,
  idempotencyKey: ({ part, runId }) => runId + "-" + part,
  payload,
})

export const processBatch = Effect.fn("Library.processBatch")(function* (runId: string, part = 0) {
  const started = yield* Clock.monotonicTimeNanos
  const requests = (yield* RequestCount) ?? MutableRef.make(0)
  const attempt = yield* Activity.CurrentAttempt

  const finish = (complete: boolean) => ({
    complete,
    requests: requests.current,
  })

  for (let i = 0; i < pagesPerBatch; i++) {
    const scan = yield* scheduledCatalog(runId, part)

    if (scan === null) {
      return finish(true)
    }

    const before = requests.current

    const complete = yield* advance(scan).pipe(
      Effect.provideService(RequestCount, requests),
      Effect.map((step) => step.complete),
      Effect.catchIf(
        () => requests.current > requestLimit && before > 0,
        () => Effect.succeed(false),
      ),
      Effect.tapError((error) =>
        requests.current <= requestLimit && attempt <= retries && retryable(error)
          ? syncLog("Warn", "sync.retry", {
              attempt,
              part,
              provider: scan.source.provider,
              reason: error.reason,
              requests: requests.current,
              retryAfterSeconds: error.retryAfterSeconds,
              runId,
            })
          : Effect.void,
      ),
      Effect.catchIf(
        ({ reason }) => reason === "Stale",
        Effect.fnUntraced(function* (error: LibraryError) {
          const current = yield* scheduledCatalog(runId, part)

          if (current?.checkpoint === scan.checkpoint) {
            return yield* error
          }

          return current === null
        }),
      ),
    )

    if (complete) {
      return finish(true)
    }

    if (requests.current >= handoffAt || (yield* Clock.monotonicTimeNanos) - started >= batchBudget) {
      break
    }
  }

  return finish(false)
})

export const executeSync = Effect.fn("Library.executeSync")(function* ({ part, runId }: typeof payload.Type) {
  let requests = 0

  for (let i = 0; i < batchesPerWorkflow && requests < handoffAt; i++) {
    const name = "index-" + i

    const batch = Effect.gen(function* () {
      if (requests >= handoffAt) {
        return { complete: false, requests }
      }

      // WARNING: Replay restores the count from the activity result, including failed attempts.
      const count = MutableRef.make(requests)

      const outcome = yield* Activity.make({
        error: batchFailure,
        execute: processBatch(runId, part).pipe(
          Effect.provideService(RequestCount, count),
          Effect.mapError((error) => ({ error, requests: count.current })),
        ),
        name,
        success: result,
      }).pipe(Effect.result)

      if (Result.isFailure(outcome)) {
        requests = outcome.failure.requests

        return yield* outcome.failure.error
      }

      return outcome.success
    })

    const done = yield* batch.pipe(
      Activity.retry({
        name,
        schedule: retrySchedule,
        times: retries,
        while: (error) => requests <= requestLimit && retryable(error),
      }),
      Effect.provideService(DurableClock.InMemoryThreshold, Duration.zero),
      Effect.tapError(({ reason }) =>
        Activity.make({
          execute: failSync({ part, runId }, reason, "execution").pipe(Effect.orDie),
          name: "failed",
        }),
      ),
      Effect.mapError(({ reason }) => reason),
    )

    if (done.complete) {
      return
    }

    requests = done.requests
  }

  const reserved = yield* Activity.make({
    execute: reserveNextPart({ part, runId }).pipe(Effect.orDie),
    name: "continue",
    success: Schema.Boolean,
  })

  if (reserved) {
    yield* PhotoSync.execute({ part: part + 1, runId }, { detached: true, discard: true })
  }
})
