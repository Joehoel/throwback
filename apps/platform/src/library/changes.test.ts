import { expect, makeMethods } from "@effect/vitest"
import { Duration, Effect, Schedule, MutableRef, Array as Arr, String as Str } from "effect"

import { encode } from "../api.fixture.ts"
import { firstRow, checkRows } from "../data/database.fixture.ts"
import { folder, picture } from "../onedrive/drive.fixture.ts"
import { RequestCount } from "./budget.ts"
import { libraryTest } from "./library.fixture.ts"
import { processBatch, retrySchedule } from "./workflow.ts"

const path = "/items/camera/delta"
const children = "/items/camera/children"
const endpoint = "https://graph.microsoft.com/v1.0/me/drive" + path
const url = (token: string) => endpoint + "?token=" + token

const done = (token: string, value: ReadonlyArray<unknown> = []) =>
  Response.json({ "@odata.deltaLink": url(token), value })

const next = (token: string, value: ReadonlyArray<unknown> = []) =>
  Response.json({ "@odata.nextLink": url(token), value })

const token = (request: Request) => new URL(request.url).searchParams.get("token")
const status = (code: number) => new Response(null, { status: code })

const it = makeMethods(
  libraryTest.extend("feed", ({ db, drive, library }) => {
    const calls: Array<string | null> = []

    const respond = (answer: (value: string | null) => Response) =>
      drive.responders.set(path, (request) => {
        const current = token(request)

        calls.push(current)

        return answer(current)
      })

    respond((current) => (current === "latest" ? done("baseline-private") : done("ready-private")))

    const cursor = () => firstRow(db`SELECT change_cursor,continuation,mode FROM photo_catalogs`)

    const start = Effect.gen(function* () {
      yield* library.checkScan({ changed: 1, complete: false })

      yield* library.checkScan({ changed: 0, complete: true })

      expect(calls).toEqual(["latest", "baseline-private"])

      calls.length = 0
    })

    return { calls, cursor, respond, start }
  }),
)

it.live(
  "takes a folder checkpoint before the crawl and applies concurrent changes within the same job",
  ({ drive, feed, library, withDatabase }) =>
    Effect.gen(function* () {
      const order: Array<string> = []

      drive.responders.set(children, () => {
        order.push("list")

        return Response.json({ value: [picture(1)] })
      })

      drive.responders.set("/items/image-2", () => Response.json(picture(2)))

      feed.respond((current) => {
        order.push(current ?? "")

        return current === "latest" ? done("before-private") : done("after-private", [picture(2)])
      })

      const { id } = yield* library.start()

      const finished = yield* drive.provide(processBatch(id))

      expect(finished.complete).toBe(true)

      expect(order).toEqual(["latest", "list", "before-private"])

      yield* library.checkStatus({ changed: 2, pages: 2, received: 2, status: "completed" })

      expect((yield* library.sources)[0].lastSync?.photos).toBe(2)

      yield* checkRows("photo_scan_pages", 0)

      const storedCursor = yield* feed.cursor().pipe(Effect.flatMap(encode))

      expect(storedCursor).not.toContain("private")

      const publicStatus = yield* library.status.pipe(Effect.flatMap(encode))

      expect(publicStatus).not.toContain("private")

      const calls = drive.calls.length

      feed.respond(() => done("after-private"))

      yield* library.checkScan({ changed: 0, complete: true, received: 0, removed: 0 })

      expect(Arr.map(drive.calls.slice(calls), (request) => request.url)).toEqual([url("after-private")])

      expect((yield* library.sources)[0].lastSync?.photos).toBe(2)

      const afterStep = yield* library.status

      expect(afterStep).toBeNull()
    }).pipe(withDatabase),
)

it.live(
  "rechecks every changed file, removes only selected members and preserves local corrections",
  ({ drive, feed, library }) =>
    Effect.gen(function* () {
      yield* feed.start

      const [original] = (yield* library.photos()).photos

      expect((yield* library.correct(original.id, 1, { title: "Hvar" })).status).toBe(200)

      drive.responders.set("/items/image-1", () => Response.json({ ...picture(1), eTag: "new" }))

      drive.responders.set("/items/image-2", () => Response.json(picture(2, "day")))

      drive.responders.set("/items/day", () =>
        Response.json(folder({ id: "day", name: "Dag", parent: "camera" })),
      )

      drive.responders.set("/items/image-3", () => Response.json(picture(3, "outside")))

      drive.responders.set("/items/outside", () => Response.json(folder({ id: "outside", name: "Other" })))

      feed.respond((current) =>
        current === "ready-private"
          ? next("second-private", [picture(1), picture(1), picture(2), picture(3)])
          : done("third-private", [picture(2)]),
      )

      yield* library.checkScan({ changed: 2, complete: false, received: 2, removed: 0 })

      expect((yield* library.sources)[0].lastSync?.photos).toBe(1)

      const publicCursor = yield* feed.cursor().pipe(Effect.flatMap(encode))

      expect(publicCursor).not.toContain("private")

      yield* library.checkScan({ changed: 0, complete: true, received: 1, removed: 0 })

      expect((yield* library.sources)[0].lastSync?.photos).toBe(2)

      const firstDetails = yield* library.details(original.id)

      expect(firstDetails).toMatchObject({
        correction: { title: "Hvar" },
        needsReview: true,
        revision: 3,
      })

      drive.responders.set("/items/image-1", () => status(404))

      drive.responders.set("/items/image-2", () => Response.json(picture(2, "outside")))

      feed.respond(() => done("fourth-private", [{ deleted: {}, id: "image-1" }, picture(2)]))

      const { id } = yield* library.start((yield* library.sources)[0].checkpoint)

      yield* drive.provide(processBatch(id))

      yield* library.checkStatus({ changed: 0, removed: 2, status: "completed" })

      expect((yield* library.sources)[0].lastSync?.photos).toBe(0)

      expect((yield* library.photos()).photos).toEqual([])

      expect(feed.calls).toEqual(["ready-private", "second-private", "third-private"])

      drive.responders.set("/items/image-1", () => Response.json({ ...picture(1), eTag: "new" }))

      feed.respond(() => done("fifth-private", [picture(1)]))

      yield* library.checkScan({ changed: 0, complete: true, received: 1, removed: 0 })

      expect((yield* library.sources)[0].lastSync?.photos).toBe(1)

      const restoredDetails = yield* library.details(original.id)

      expect(restoredDetails).toMatchObject({
        correction: { title: "Hvar" },
        needsReview: true,
        revision: 3,
      })
    }),
)

it.live(
  "splits large change pages, keeps the cursor on a transient error and resumes without another listing",
  ({ drive, feed, library, withDatabase }) =>
    Effect.gen(function* () {
      yield* feed.start

      const photos = Array.from({ length: 11 }, (_, n) => picture(n + 2))

      for (const item of photos) {
        drive.responders.set("/items/" + item.id, () => Response.json(item))
      }

      let blocked = true

      feed.respond((current) =>
        current === "ready-private"
          ? next("next-private", photos)
          : blocked
            ? status(429)
            : done("final-private"),
      )

      yield* library.checkScan({ changed: 8, complete: false })

      yield* library.checkScan({ changed: 3, complete: false })

      expect(feed.calls).toEqual(["ready-private"])

      const saved = yield* feed.cursor()

      const [source] = yield* library.sources

      expect((yield* library.sync()).status).toBe(503)

      const afterFailure = yield* feed.cursor()

      expect(afterFailure).toEqual(saved)

      expect((yield* library.sources)[0]).toEqual(source)

      blocked = false

      yield* library.checkScan({ changed: 0, complete: true })

      expect(feed.calls).toEqual(["ready-private", "next-private", "next-private"])

      expect((yield* library.sources)[0].lastSync?.photos).toBe(12)

      yield* checkRows("photo_scan_pages", 0)

      expect(Arr.filter(drive.calls, (call) => Str.includes(call.url, children))).toHaveLength(1)
    }).pipe(withDatabase),
)

it.live(
  "updates metadata without reinserting members and counts empty scheduled changes as zero",
  ({ db, drive, feed, library, withDatabase }) =>
    Effect.gen(function* () {
      yield* feed.start

      drive.responders.set("/items/image-1", () => Response.json({ ...picture(1), eTag: "new" }))

      feed.respond(() => done("edited", [picture(1)]))

      yield* Effect.acquireUseRelease(
        db`CREATE TRIGGER reject_duplicate BEFORE INSERT ON catalog_photos
           BEGIN SELECT RAISE(ABORT,'unexpected membership insert'); END`,
        () => library.checkScan({ changed: 1, complete: true, received: 1, removed: 0 }),
        () => db`DROP TRIGGER reject_duplicate`.pipe(Effect.orDie),
      )

      feed.respond(() => done("edited"))

      const [before] = yield* library.sources

      const job = yield* library.start(before.checkpoint)

      const completed = yield* drive.provide(processBatch(job.id))

      expect(completed.complete).toBe(true)

      yield* library.checkStatus({
        changed: 0,
        pages: 1,
        received: 0,
        removed: 0,
        status: "completed",
      })

      expect((yield* library.sources)[0].lastSync?.photos).toBe(1)
    }).pipe(withDatabase),
)

it.live(
  "atomically rolls back the cursor, job counters and metadata when a membership write fails",
  ({ db, drive, feed, library, withDatabase }) =>
    Effect.gen(function* () {
      yield* feed.start

      drive.responders.set("/items/image-2", () => Response.json(picture(2)))

      feed.respond(() => done("new", [picture(2)]))

      const [before] = yield* library.sources

      const saved = yield* feed.cursor()

      const job = yield* library.start(before.checkpoint)

      const process = processBatch(job.id)

      const failure = yield* Effect.acquireUseRelease(
        db`CREATE TRIGGER stop_membership BEFORE INSERT ON catalog_photos
           BEGIN SELECT RAISE(ABORT,'insert failed'); END`,
        () => drive.provide(Effect.flip(process)),
        () => db`DROP TRIGGER stop_membership`.pipe(Effect.orDie),
      )

      expect(failure).toMatchObject({ reason: "Unavailable" })

      const currentStatus = yield* library.status

      expect(currentStatus).toEqual(job)

      const afterRollback = yield* feed.cursor()

      expect(afterRollback).toEqual(saved)

      expect((yield* library.sources)[0].checkpoint).toBe(before.checkpoint)

      yield* checkRows("photos", 1)

      const recovered = yield* drive.provide(process)

      expect(recovered.complete).toBe(true)

      yield* library.checkStatus({ changed: 1, received: 1, status: "completed" })

      expect((yield* library.sources)[0].lastSync?.photos).toBe(2)
    }).pipe(withDatabase),
)

it.live(
  "falls back to the selected directory for unsupported feeds and never follows broader links",
  ({ drive, feed, library }) =>
    Effect.gen(function* () {
      for (const code of [400, 404, 405, 410, 501]) {
        feed.respond(() => status(code))

        yield* library.checkScan({ complete: true, received: 1 })
      }

      for (const link of [
        "https://graph.microsoft.com/v1.0/me/drive/root/delta?token=outside",
        Str.replace(url("wrong"), "/camera/", "/other/"),
        Str.replace(url("wrong"), "/me/drive/", "/drives/other/"),
        Str.replace(url("wrong"), "graph.microsoft.com", "other.test"),
        Str.replace(url("wrong"), "graph.", "user@graph."),
        url("wrong") + "#fragment",
      ]) {
        feed.respond(() => Response.json({ "@odata.deltaLink": link, value: [] }))

        yield* library.checkScan({ complete: true, received: 1 })
      }

      expect(
        Arr.every(
          Arr.filter(drive.calls, (call) => Str.includes(call.url, "delta")),
          (call) => call.url === url("latest"),
        ),
      ).toBe(true)

      const afterReset = yield* feed.cursor()

      expect(afterReset).toEqual({ change_cursor: null, continuation: null, mode: "full" })
    }),
)

it.live(
  "recovers expired cursors, folder moves and ambiguous tombstones with a new selected-folder scan",
  ({ drive, feed, library }) =>
    Effect.gen(function* () {
      yield* feed.start

      const resets = [
        () => status(410),
        () => done("x", [folder({ id: "other", name: "New", parent: "camera" })]),
        () => done("x", [{ deleted: {}, id: "unknown" }]),
        () => done("x", [{ ...picture(1), remoteItem: {} }]),
        () => done("x", [{ ...picture(1), parentReference: { driveId: "other" } }]),
        () =>
          Response.json({ "@odata.nextLink": Str.replace(url("wrong"), "camera", "unrelated"), value: [] }),
      ]

      for (const reset of resets) {
        feed.respond((current) =>
          current === "latest" ? done("before") : current === "before" ? done("ready") : reset(),
        )

        yield* library.checkScan({ complete: false, received: 1 })

        yield* library.checkScan({ complete: true, received: 0 })

        expect((yield* library.sources)[0].lastSync?.photos).toBe(1)
      }

      expect(
        Arr.some(
          drive.calls,
          (call) => Str.includes(call.url, "unrelated") || Str.includes(call.url, "root/delta"),
        ),
      ).toBe(false)
    }),
)

it.live(
  "bounds fallback when a provider repeatedly rejects catch-up and recovers after a loop",
  ({ feed, library, withDatabase }) =>
    Effect.gen(function* () {
      feed.respond((current) => (current === "latest" ? done("expired") : status(410)))

      yield* library.checkScan({ complete: false })

      yield* library.checkScan({ complete: true })

      expect(feed.calls).toEqual(["latest", "expired"])

      const afterExpiry = yield* feed.cursor()

      expect(afterExpiry).toEqual({ change_cursor: null, continuation: null, mode: "full" })

      feed.respond((current) => (current === "latest" ? done("a") : next(current === "a" ? "b" : "a")))

      yield* library.checkScan({ complete: false })

      yield* library.checkScan({ complete: false })

      yield* library.checkScan({ complete: false })

      yield* library.checkScan({ complete: true })

      yield* checkRows("photo_scan_pages", 0)
    }).pipe(withDatabase),
)

it.live(
  "keeps a good cursor and index when access is denied and accepts an explicit full restart",
  ({ drive, feed, library }) =>
    Effect.gen(function* () {
      yield* feed.start

      const before = yield* feed.cursor()

      feed.respond(() => status(403))

      expect((yield* library.sync()).status).toBe(403)

      const afterDenial = yield* feed.cursor()

      expect(afterDenial).toEqual(before)

      expect((yield* library.photos()).photos).toHaveLength(1)

      expect(Arr.filter(drive.calls, (call) => Str.includes(call.url, children))).toHaveLength(1)

      feed.respond(() => status(405))

      yield* library.checkScan({ complete: true }, true)

      const afterRestart = yield* feed.cursor()

      expect(afterRestart).toEqual({ change_cursor: null, continuation: null, mode: "full" })
    }),
)

it.live(
  "records the provider delay and uses exponential backoff if it is absent or invalid",
  ({ drive, feed, library }) =>
    Effect.gen(function* () {
      yield* feed.start

      const [source] = yield* library.sources
      const job = yield* library.start(source.checkpoint)
      const retry = yield* Schedule.toStep(retrySchedule)

      for (const [retryAfter, expected] of [
        ["60", 60],
        ["broken", 4],
        [null, 8],
      ] as const) {
        feed.respond(
          () =>
            new Response(null, {
              headers: retryAfter === null ? {} : { "Retry-After": retryAfter },
              status: 429,
            }),
        )

        const error = yield* drive.provide(Effect.flip(processBatch(job.id)))
        const [, delay] = yield* retry(0, error)

        expect(error.reason).toBe("Unavailable")
        expect(Duration.toSeconds(delay)).toBe(expected)

        yield* library.checkStatus({ pages: 0, status: "queued" })
      }

      feed.respond(() => done("new-private"))

      const finished = yield* drive.provide(processBatch(job.id))

      expect(finished.complete).toBe(true)

      yield* library.checkStatus({ pages: 1, status: "completed" })
    }),
)

it.live(
  "stops before the last external calls and resumes an unfinished page without partial writes",
  ({ drive, feed, library }) =>
    Effect.gen(function* () {
      yield* feed.start

      const [source] = yield* library.sources
      const { id } = yield* library.start(source.checkpoint)
      const before = drive.calls.length
      const item = picture(2, "sub9")

      feed.respond(() => done("after", [item]))

      drive.responders.set("/items/" + item.id, () => Response.json(item))

      for (const n of Arr.range(1, 9)) {
        const key = "sub" + n

        drive.responders.set("/items/" + key, () =>
          Response.json(folder({ id: key, name: key, parent: n === 1 ? "camera" : "sub" + (n - 1) })),
        )
      }

      const limited = yield* drive.provide(
        processBatch(id).pipe(Effect.provideService(RequestCount, MutableRef.make(39))),
      )

      expect(limited.complete).toBe(false)
      expect(drive.calls.length - before).toBe(9)

      yield* library.checkStatus({ pages: 0, received: 0 })

      expect((yield* library.sources)[0].checkpoint).toBe(source.checkpoint)

      const resumed = yield* drive.provide(processBatch(id))

      expect(resumed).toEqual({ complete: true, requests: 11 })

      yield* library.checkStatus({ pages: 1, received: 1, status: "completed" })
    }),
)

it.live(
  "deduplicates parents per change page and yields between pages on the request budget",
  ({ drive, feed, library }) =>
    Effect.gen(function* () {
      yield* feed.start

      const photos = Arr.map(Arr.range(2, 65), picture("sub6"))
      const [source] = yield* library.sources
      const job = yield* library.start(source.checkpoint)
      const before = drive.calls.length

      for (const n of Arr.range(1, 6)) {
        const id = "sub" + n

        drive.responders.set("/items/" + id, () =>
          Response.json(folder({ id, name: id, parent: n === 1 ? "camera" : "sub" + (n - 1) })),
        )
      }

      for (const item of photos) {
        drive.responders.set("/items/" + item.id, () => Response.json(item))
      }

      feed.respond(() => done("after", photos))

      const first = yield* drive.provide(processBatch(job.id))

      expect(first).toEqual({ complete: false, requests: 43 })
      expect(drive.calls.length - before).toBe(first.requests)

      yield* library.checkStatus({ pages: 3, received: 24, status: "running" })

      drive.responders.set("/items/sub1", () => status(404))

      const second = yield* drive.provide(processBatch(job.id))
      const third = yield* drive.provide(processBatch(job.id))

      expect(second).toEqual({ complete: false, requests: 42 })
      expect(third).toEqual({ complete: true, requests: 28 })
      expect(drive.calls.length - before).toBe(113)
      expect(feed.calls).toEqual(["ready-private"])

      yield* library.checkStatus({ pages: 8, received: 24, status: "completed" })
    }),
)
