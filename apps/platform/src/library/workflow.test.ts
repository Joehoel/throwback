import { expect, makeMethods } from "@effect/vitest"
import { Fiber, Effect, Layer, Array as Arr } from "effect"
import { WorkflowEngine } from "effect/workflow"

import { firstRow, checkRows } from "../data/database.fixture.ts"
import { owner } from "../data/database.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { folder, picture } from "../onedrive/drive.fixture.ts"
import { CurrentPrincipal } from "./access.ts"
import { libraryTest } from "./library.fixture.ts"
import { library as core } from "./operations.ts"
import { failSync } from "./runs.ts"
import { executeSync, PhotoSync, processBatch } from "./workflow.ts"

const path = "/items/camera/children"
const token = (index: number) => "https://graph.microsoft.com/v1.0/me/drive" + path + "?$skiptoken=" + index
const offset = (request: Request) => Number(new URL(request.url).searchParams.get("$skiptoken") ?? "1")

const it = makeMethods(
  libraryTest.extend("work", ({ drive }) => {
    const live = PhotoSync.toLayer(executeSync).pipe(Layer.provideMerge(WorkflowEngine.layerMemory))

    const run = Effect.fnUntraced(
      function* (runId: string) {
        const context = yield* Layer.build(live)

        yield* PhotoSync.execute({ part: 0, runId }).pipe(Effect.provideContext(context))
      },
      Effect.scoped,
      drive.provide,
    )

    const batch = (id: string) => drive.provide(processBatch(id))

    return { batch, run }
  }),
)

it.live(
  "starts one workflow per checkpoint and finishes all pages independently",
  ({ drive, library, withDatabase, work }) =>
    Effect.gen(function* () {
      const pages: Array<number> = []

      drive.responders.set(path, (request) => {
        const i = offset(request)

        pages.push(i)

        return Response.json({ "@odata.nextLink": i < 10 ? token(i + 1) : undefined, value: [picture(i)] })
      })

      const initialStatus = yield* library.status

      expect(initialStatus).toBeNull()

      const [first, again] = yield* Effect.all([library.start(), library.start()], {
        concurrency: "unbounded",
      })

      expect(first).toEqual(again)
      expect(first.status).toBe("queued")
      expect(new Set(drive.launches)).toEqual(new Set([first.id]))
      expect(pages).toEqual([])

      expect((yield* library.sync()).status).toBe(409)

      expect((yield* library.sources)[0].syncing).toBe(true)

      yield* work.run(first.id)

      expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])

      yield* library.checkStatus({
        changed: 10,
        error: null,
        id: first.id,
        pages: 10,
        received: 10,
        removed: 0,
        status: "completed",
      })

      const [source] = yield* library.sources

      expect(source.syncing).toBe(false)
      expect(source.lastSync?.photos).toBe(10)

      const started = yield* library.start()
      const currentStatus = yield* library.status

      expect(started).toEqual(currentStatus)

      yield* work.run(first.id)

      expect(pages).toHaveLength(10)

      const next = yield* library.start(source.checkpoint)

      expect(next.id).not.toBe(first.id)

      yield* checkRows("photos", 10)
    }).pipe(withDatabase),
)

it.live(
  "passes the checkpoint to another workflow before its cumulative Graph requests exceed the free limit",
  ({ db, drive, library, work }) =>
    Effect.gen(function* () {
      drive.responders.set(path, (request) => {
        const i = offset(request)

        return Response.json({ "@odata.nextLink": i < 60 ? token(i + 1) : undefined, value: [picture(i)] })
      })

      const { id } = yield* library.start()

      yield* work.run(id)

      const run = yield* firstRow(db`SELECT part FROM photo_sync_runs WHERE id = ${id}`)

      expect(run).toEqual({ part: 1 })
    }),
)

it.live("finishes a job after the caller's session is gone", ({ db, library, withDatabase, work }) =>
  Effect.gen(function* () {
    const first = yield* library.scan()

    const next = yield* library.start(first.checkpoint)

    yield* db`DELETE FROM sessions`

    yield* work.run(next.id)

    const stored = yield* firstRow(db`SELECT status,changed,received FROM photo_sync_runs`)

    expect(stored).toEqual({
      changed: 0,
      received: 1,
      status: "completed",
    })

    yield* checkRows("photos", 1)

    expect((yield* library.api(library.runPath)).status).toBe(401)
  }).pipe(withDatabase),
)

it.live(
  "resumes a committed batch without refetching earlier pages when its acknowledgement is lost",
  ({ drive, library, work }) =>
    Effect.gen(function* () {
      const pages: Array<number> = []

      drive.responders.set(path, (request) => {
        const i = offset(request)

        pages.push(i)

        return Response.json({ "@odata.nextLink": i < 9 ? token(i + 1) : undefined, value: [picture(i)] })
      })

      const { id } = yield* library.start()

      const firstBatch = yield* work.batch(id)

      expect(firstBatch.complete).toBe(false)

      yield* library.checkStatus({ changed: 8, pages: 8, status: "running" })

      yield* work.run(id)

      const lastBatch = yield* work.batch(id)

      expect(lastBatch.complete).toBe(true)

      expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])

      yield* library.checkStatus({ changed: 9, pages: 9, status: "completed" })
    }),
)

it.live(
  "reports an unavailable dispatcher and can retry the same checkpoint",
  ({ drive, library, post, work }) =>
    Effect.gen(function* () {
      const response = yield* post(
        "/api/library" + library.runPath,
        { checkpoint: library.source.checkpoint },
        drive.account.cookie,
      )

      expect(response.status).toBe(503)

      const rejected = yield* library.status

      expect(rejected).toMatchObject({ error: "Unavailable", pages: 0, status: "failed" })

      expect((yield* library.sources)[0]).toEqual(library.source)

      const accepted = yield* library.start()

      expect(accepted.id).not.toBe(rejected?.id)

      yield* work.run(accepted.id)

      yield* library.checkStatus({ changed: 1, status: "completed" })
    }),
)

it.live("lets overlapping attempts converge on the latest committed checkpoint", ({ drive, library, work }) =>
  Effect.gen(function* () {
    const pending = yield* drive.defer(path)

    const { id } = yield* library.start()

    const late = yield* Effect.forkChild(work.batch(id))

    yield* pending.started

    drive.responders.set(path, (request) => {
      const page = offset(request)

      return Response.json({
        "@odata.nextLink": page < 9 ? token(page + 1) : undefined,
        value: [picture(page)],
      })
    })

    const inProgress = yield* work.batch(id)

    expect(inProgress.complete).toBe(false)

    yield* pending.resolve(Response.json({ value: [picture(42)] }))

    const joined = yield* Fiber.join(late)

    expect(joined.complete).toBe(true)

    yield* library.checkStatus({ changed: 9, pages: 9, received: 9, status: "completed" })

    expect(Arr.map((yield* library.photos()).photos, (p) => p.name)).not.toContain(picture(42).name)
  }),
)

it.live(
  "rejects foreign starts, status reads and stale checkpoints before scheduling",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const other = yield* createAccount("b")

      const input = { checkpoint: library.source.checkpoint }
      const submit = (cookie: string) => library.api(library.runPath, "POST", input, cookie)

      expect((yield* submit("")).status).toBe(401)

      expect((yield* submit(other.cookie)).status).toBe(404)

      expect((yield* library.api(library.runPath, "GET", undefined, other.cookie)).status).toBe(404)

      yield* library.scan()

      expect((yield* submit(drive.account.cookie)).status).toBe(409)

      expect(drive.launches).toEqual([])
    }).pipe(withDatabase),
)

it.live(
  "invalidates scheduled and in-flight work on a changed selection, new credentials and disconnect",
  ({ drive, library, withDatabase, work }) =>
    Effect.gen(function* () {
      const first = yield* library.start()

      yield* drive.link()

      yield* work.run(first.id)

      const afterChange = yield* library.status

      expect(afterChange).toBeNull()

      const second = yield* library.start()

      drive.responders.set("/items/trip", () => Response.json(folder({ id: "trip", name: "Trip" })))

      drive.responders.set(path, () =>
        drive
          .request("/folder", "POST", { id: "trip" })
          .pipe(Effect.as(Response.json({ value: [picture(1)] }))),
      )

      yield* work.run(second.id)

      const afterDisconnect = yield* library.status

      expect(afterDisconnect).toBeNull()

      yield* checkRows("photos", 0)

      const [source] = yield* library.sources

      const third = yield* library.start(source.checkpoint)

      yield* drive.request("", "DELETE")

      const calls = drive.calls.length

      yield* work.run(third.id)

      expect(drive.calls).toHaveLength(calls)

      yield* checkRows("photo_sync_runs", 0)

      yield* checkRows("photos", 0)
    }).pipe(withDatabase),
)

it.live(
  "reports terminal provider errors without exposing opaque links and allows a deliberate restart",
  ({ drive, library, work }) =>
    Effect.gen(function* () {
      drive.responders.set(path, (req) =>
        offset(req) === 1
          ? Response.json({ "@odata.nextLink": token(2), value: [picture(1)] })
          : new Response(null, { status: 410 }),
      )

      const first = yield* library.start()

      const error = yield* Effect.flip(work.run(first.id))

      expect(error).toBe("RestartRequired")

      yield* library.checkStatus({ error, pages: 1, status: "failed" })

      const [source] = yield* library.sources

      expect(source.syncing).toBe(false)

      drive.responders.delete(path)

      const second = yield* library.start(source.checkpoint, true)

      yield* work.run(second.id)

      yield* library.checkStatus({ changed: 0, error: null, pages: 1, status: "completed" })
    }),
)

it.live(
  "restarts a scan from the root after a provider invalidated its continuation",
  ({ drive, library, work }) =>
    Effect.gen(function* () {
      const start = core.sync(library.source.id).pipe(
        Effect.provideService(CurrentPrincipal, {
          account: owner(drive.account.sessionHash),
          scopes: ["library:read", "sync:write"],
        }),
        drive.provide,
      )

      drive.responders.set(path, (request) =>
        offset(request) === 1
          ? Response.json({ "@odata.nextLink": token(2), value: [picture(1)] })
          : new Response(null, { status: 410 }),
      )

      const first = yield* start

      const error = yield* Effect.flip(work.run(first.id))

      expect(error).toBe("RestartRequired")

      drive.responders.set(path, (request) =>
        offset(request) === 1 ? Response.json({ value: [picture(1)] }) : new Response(null, { status: 410 }),
      )

      const second = yield* start

      expect(second.id).not.toBe(first.id)

      yield* failSync({ part: 0, runId: second.id }, "Unavailable", "launch").pipe(drive.provide)

      const retry = yield* start

      yield* work.run(retry.id)

      yield* library.checkStatus({ error: null, status: "completed" })
    }),
)
