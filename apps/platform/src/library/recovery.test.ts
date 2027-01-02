import { expect } from "@effect/vitest"
import { Effect, Array as Arr } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

import { firstRow } from "../data/database.fixture.ts"
import { picture } from "../onedrive/drive.fixture.ts"
import { sessionAuthority } from "../sources/session.ts"
import { CurrentPrincipal } from "./access.ts"
import { failure } from "./boundary.ts"
import { it } from "./library.fixture.ts"
import { library as core } from "./operations.ts"
import { dispatchSync, reserveNextPart, SyncEngine } from "./recovery.ts"
import { failSync, StartSync, type SyncPart } from "./runs.ts"
import { processBatch } from "./workflow.ts"

const expire = Effect.fnUntraced(function* (id: string) {
  const sql = yield* SqlClient

  yield* sql`UPDATE photo_sync_runs SET updated_at=unixepoch()-86400 WHERE id=${id}`
})

const simulate = (state: "absent" | "active" | "ended") => {
  const starts: Array<SyncPart> = []
  const checks: Array<SyncPart> = []

  const engine: typeof SyncEngine.Service = {
    inspect: (task) =>
      Effect.sync(() => {
        checks.push(task)

        return state
      }),
    start: (task) =>
      Effect.sync(() => {
        starts.push(task)
      }),
  }

  return {
    checks,
    dispatch: (id?: string) => dispatchSync(id).pipe(Effect.provideService(SyncEngine, engine)),
    starts,
  }
}

it.live(
  "keeps an accepted job runnable after a competing RPC loses its acknowledgment",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const { accountId, sessionHash: token } = drive.account
      const attempts: Array<string> = []
      const source = library.source

      const rejection = yield* core
        .sync(source.id, {
          checkpoint: source.checkpoint!,
        })
        .pipe(
          Effect.provideService(CurrentPrincipal, sessionAuthority({ accountId, token })),
          Effect.provideService(StartSync, (id) =>
            Effect.gen(function* () {
              attempts.push(id)

              if (attempts.length === 1) {
                yield* library.start().pipe(Effect.orDie)
              }

              return yield* failure("Unavailable")
            }),
          ),
          Effect.flip,
        )

      expect(rejection.reason).toBe("Unavailable")

      const [runId] = drive.launches

      expect(attempts).toEqual([runId, runId])

      yield* library.checkStatus({ id: runId, status: "queued" })

      yield* drive.provide(processBatch(runId))

      yield* library.checkStatus({ changed: 1, status: "completed" })
    }).pipe(withDatabase),
)

it.live(
  "checks only expired runs, leaves active instances alone and recreates missing IDs once",
  ({ library, withDatabase }) =>
    Effect.gen(function* () {
      const { id } = yield* library.start()
      const active = simulate("active")
      const lost = simulate("absent")

      yield* active.dispatch()

      expect(active.checks).toEqual([])

      yield* expire(id)

      yield* active.dispatch()

      expect(active.starts).toEqual([])
      expect(active.checks).toEqual([{ part: 0, runId: id }])

      yield* expire(id)

      yield* Effect.all([lost.dispatch(), lost.dispatch(id)], { concurrency: 2 })

      expect(lost.starts).toEqual([{ part: 0, runId: id }])

      yield* library.checkStatus({ status: "queued" })

      for (let i = 0; i < 3; i++) {
        yield* expire(id)

        yield* lost.dispatch()
      }

      expect(lost.starts).toHaveLength(3)

      yield* library.checkStatus({ error: "Unavailable", status: "failed" })
    }).pipe(withDatabase),
)

it.live(
  "continues an ended part at the last committed page and fences its old worker",
  ({ db, drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const pages: Array<number> = []
      const path = "/items/camera/children"

      drive.responders.set(path, (request) => {
        const n = Number(new URL(request.url).searchParams.get("$skiptoken") ?? 1)

        pages.push(n)

        return Response.json({
          "@odata.nextLink":
            n < 9 ? "https://graph.microsoft.com/v1.0/me/drive" + path + "?$skiptoken=" + (n + 1) : undefined,
          value: [picture(n)],
        })
      })

      const { id } = yield* library.start()

      const partial = yield* drive.provide(processBatch(id))

      expect(partial.complete).toBe(false)

      yield* expire(id)

      const [source] = yield* library.sources
      const resumed = yield* library.start(source.checkpoint)

      expect(resumed.id).toBe(id)

      const expired = simulate("ended")

      yield* Effect.all([expired.dispatch(id), expired.dispatch()], { concurrency: 2 })

      expect(expired.starts).toEqual([{ part: 1, runId: id }])

      yield* failSync({ part: 0, runId: id }, "Unavailable", "execution")

      const superseded = yield* drive.provide(processBatch(id, 0))

      expect(superseded.complete).toBe(true)

      yield* library.checkStatus({ pages: 8, status: "running" })

      const completed = yield* drive.provide(processBatch(id, 1))

      expect(completed.complete).toBe(true)

      expect(pages).toEqual(Arr.range(1, 9))

      yield* library.checkStatus({ changed: 9, pages: 9, status: "completed" })

      const resumedRow = yield* firstRow(db`SELECT recoveries FROM photo_sync_runs`)

      expect(resumedRow).toEqual({ recoveries: 0 })
    }).pipe(withDatabase),
)

it.live(
  "reserves a continuation once and ignores stale work after disconnect",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const { id } = yield* library.start()
      const next = reserveNextPart({ part: 0, runId: id })

      const reserved = yield* next

      expect(reserved).toBe(true)

      const replayed = yield* next

      expect(replayed).toBe(true)

      const lost = simulate("absent")

      yield* expire(id)

      yield* lost.dispatch()

      expect(lost.starts).toEqual([{ part: 1, runId: id }])

      yield* expire(id)

      yield* drive.request("", "DELETE")

      yield* lost.dispatch()

      expect(lost.checks).toHaveLength(1)

      const disconnected = yield* next

      expect(disconnected).toBe(false)
    }).pipe(withDatabase),
)
