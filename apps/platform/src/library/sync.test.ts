import { expect } from "@effect/vitest"
import { Fiber, Effect } from "effect"
import { String as Str, Array as Arr, Order, Option } from "effect"

import { checkRows, singleText } from "../data/database.fixture.ts"
import { folder, picture } from "../onedrive/drive.fixture.ts"
import { it } from "./library.fixture.ts"

const path = "/items/camera/children"
const nextLink = "https://graph.microsoft.com/v1.0/me/drive" + path + "?$skiptoken=private-next"
const nextPage = (request: Request) => new URL(request.url).searchParams.has("$skiptoken")

it.live(
  "keeps the previous index when Graph returns an empty, unsafe or repeating link",
  ({ drive, library }) =>
    Effect.gen(function* () {
      yield* library.scan()

      const first = yield* library.photos()

      for (const link of [
        "",
        "https://example.test/drive",
        "https://graph.microsoft.com/v1.0/me/drive/items/outside/children?$skiptoken=other",
        Str.replace(nextLink, "me/drive", "drives/other"),
        Str.replace(nextLink, "https://", "https://user@"),
        nextLink + "#fragment",
      ]) {
        drive.responders.set(path, () => Response.json({ "@odata.nextLink": link, value: [] }))

        expect((yield* library.sync()).status).toBe(503)
      }

      drive.responders.set(path, (request) => Response.json({ "@odata.nextLink": request.url, value: [] }))

      expect((yield* library.sync()).status).toBe(503)

      const unchanged = yield* library.photos()

      expect(unchanged).toEqual(first)

      expect((yield* library.sources)[0].syncing).toBe(false)
    }),
)

it.live(
  "scans only the selected directory and its descendants and seals pending provider links",
  ({ db, drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const trip = folder({ id: "trip", name: "Augustus", parent: "camera" })
      const day = folder({ id: "day", name: "15", parent: "trip" })

      drive.responders.set(path, (request) =>
        nextPage(request)
          ? Response.json({ value: [picture(3)] })
          : Response.json({
              "@odata.nextLink": nextLink,
              value: [
                picture(1),
                trip,
                { ...picture(4), remoteItem: {} },
                { ...picture(5), package: {} },
                { ...picture(6), file: { mimeType: "video/mp4" } },
                picture(7, "elsewhere"),
                { ...picture(8), parentReference: { driveId: "unknown", id: "camera" } },
              ],
            }),
      )

      drive.responders.set("/items/trip", () => Response.json(trip))

      drive.responders.set("/items/day", () => Response.json(day))

      drive.responders.set("/items/trip/children", () => Response.json({ value: [day] }))

      drive.responders.set("/items/day/children", () => Response.json({ value: [picture(2, "day")] }))

      drive.responders.set("/items/image-2", () => Response.json(picture(2, "day")))

      yield* library.checkScan({ changed: 1, complete: false, received: 1, removed: 0 })

      const sources = yield* library.sources

      expect(sources).toEqual([{ ...library.source, checkpoint: expect.any(String), syncing: true }])

      const continuation = yield* singleText(db`SELECT continuation FROM photo_catalogs`)

      expect(continuation).not.toContain("private-next")

      yield* library.checkScan({ complete: false, received: 0 })

      yield* library.checkScan({ complete: false, received: 1 })

      yield* library.checkScan({ changed: 1, complete: true, received: 1, removed: 0 })

      expect((yield* library.sources)[0].lastSync).toMatchObject({ photos: 3 })

      const { photos } = yield* library.photos()

      expect(
        Arr.sort(
          Arr.map(photos, (photo) => photo.name),
          Order.String,
        ),
      ).toEqual(Arr.map([1, 2, 3], (n) => picture(n).name))

      const file = Option.getOrThrow(Arr.findFirst(photos, (photo) => photo.name === picture(2).name))

      expect((yield* library.preview(file.id, 1)).status).toBe(200)

      drive.responders.set("/items/trip", () =>
        Response.json(folder({ id: "trip", name: "Augustus", parent: "elsewhere" })),
      )

      expect((yield* library.preview(file.id, 1)).status).toBe(404)

      yield* checkRows("photo_scan_pages", 0)
    }).pipe(withDatabase),
)

it.live(
  "defers removals until the last page, keeps progress after a failed request and retains corrections when an unchanged photo returns",
  ({ drive, library }) =>
    Effect.gen(function* () {
      yield* library.scan()

      const [photo] = (yield* library.photos()).photos

      yield* library.correct(photo.id, 1, { title: "Terugblik" })

      let failed = true

      drive.responders.set(path, (request) => {
        if (!nextPage(request)) {
          return Response.json({ "@odata.nextLink": nextLink, value: [picture(2)] })
        }

        return failed ? new Response(null, { status: 503 }) : Response.json({ value: [picture(3)] })
      })

      yield* library.checkScan({ complete: false, removed: 0 })

      expect((yield* library.sync()).status).toBe(503)

      expect((yield* library.photos()).photos).toHaveLength(2)

      expect((yield* library.details(photo.id)).metadata.title).toBe("Terugblik")

      failed = false

      drive.responders.set("/items/image-1", () => new Response(null, { status: 404 }))

      yield* library.checkScan({ changed: 1, complete: false, received: 1, removed: 0 })

      yield* library.checkScan({ changed: 0, complete: true, received: 0, removed: 1 })

      expect((yield* library.api("/photos/" + photo.id)).status).toBe(404)

      expect(
        Arr.sort(
          Arr.map((yield* library.photos()).photos, (p) => p.name),
          Order.String,
        ),
      ).toEqual([picture(2).name, picture(3).name])

      drive.responders.delete(path)

      yield* library.checkScan({ changed: 0, complete: false, removed: 0 })

      yield* library.checkScan({ changed: 0, complete: true, removed: 2 })

      const details = yield* library.details(photo.id)

      expect(details).toMatchObject({
        correction: { title: "Terugblik" },
        needsReview: false,
        revision: 2,
      })
    }),
)

it.live(
  "counts each photo once across reordered, overlapping and shortened pages and verifies omissions",
  ({ drive, library }) =>
    Effect.gen(function* () {
      const index = Effect.fnUntraced(function* (pages: ReadonlyArray<ReadonlyArray<number>>) {
        drive.responders.set(path, (request) => {
          const i = Number(new URL(request.url).searchParams.get("$skiptoken") ?? 0)

          return Response.json({
            "@odata.nextLink":
              i + 1 < pages.length ? Str.replace(nextLink, "private-next", String(i + 1)) : undefined,
            value: Arr.map(pages[i], (n) => picture(n)),
          })
        })

        for (let i = 1; i < pages.length; i++) {
          yield* library.checkScan({ complete: false, removed: 0 })
        }

        return yield* library.scan()
      })

      const initial = yield* index([[1, 2], [3, 4], [5]])

      expect(initial.complete).toBe(true)

      const first = (yield* library.photos()).photos
      const corrected = Option.getOrThrow(Arr.findFirst(first, (photo) => photo.name === picture(2).name))

      yield* library.correct(corrected.id, 1, { title: "Terugblik" })

      const reordered = yield* index([
        [5, 3],
        [3, 1],
        [4, 2],
      ])

      expect(reordered.complete).toBe(true)
      expect((yield* library.sources)[0].lastSync).toMatchObject({ photos: 5 })
      expect((yield* library.details(corrected.id)).metadata.title).toBe("Terugblik")

      const shorter = yield* index([[5, 3, 2]])

      expect(shorter.complete).toBe(false)
      expect((yield* library.photos()).photos).toHaveLength(5)

      yield* library.checkScan({ complete: true, received: 1, removed: 1 })

      expect((yield* library.sources)[0].lastSync).toMatchObject({ photos: 4 })
      expect((yield* library.photos()).photos).toHaveLength(4)
      expect((yield* library.details(corrected.id)).metadata.title).toBe("Terugblik")
    }),
)

it.live("discards the partial scan when explicitly restarted", ({ drive, library }) =>
  Effect.gen(function* () {
    drive.responders.set(path, () => Response.json({ "@odata.nextLink": nextLink, value: [picture(2)] }))

    yield* library.scan()

    drive.responders.delete(path)

    yield* library.checkScan({ changed: 1, complete: false, received: 1, removed: 0 }, true)

    yield* library.checkScan({ complete: true, removed: 1 })

    expect(Arr.map((yield* library.photos()).photos, (item) => item.name)).toEqual([picture(1).name])
  }),
)

it.live(
  "keeps a late page from replacing the winning checkpoint or its pending pages",
  ({ drive, library }) =>
    Effect.gen(function* () {
      const pending = yield* drive.defer(path)

      const late = yield* Effect.forkChild(library.sync())

      yield* pending.started

      drive.responders.set(path, () => Response.json({ "@odata.nextLink": nextLink, value: [picture(1)] }))

      yield* library.checkScan({ complete: false })

      yield* pending.resolve(Response.json({ value: [picture(3)] }))

      expect((yield* Fiber.join(late)).status).toBe(409)

      drive.responders.set(path, () => Response.json({ value: [picture(2)] }))

      yield* library.checkScan({ complete: true, removed: 0 })

      expect(
        Arr.sort(
          Arr.map((yield* library.photos()).photos, (item) => item.name),
          Order.String,
        ),
      ).toEqual([picture(1).name, picture(2).name])
    }),
)

it.live("checks folder ancestry again before opening a pending directory", ({ drive, library }) =>
  Effect.gen(function* () {
    drive.responders.set(path, () =>
      Response.json({ value: [folder({ id: "trip", name: "Augustus", parent: "camera" })] }),
    )

    drive.responders.set("/items/trip", () =>
      Response.json(folder({ id: "trip", name: "Augustus", parent: "root" })),
    )

    drive.responders.set("/items/root", () => Response.json({ id: "root", name: "root", root: {} }))

    yield* library.checkScan({ complete: false })

    expect((yield* library.sync()).status).toBe(410)

    expect(Arr.some(drive.calls, (request) => Str.includes(request.url, "trip/children"))).toBe(false)
  }),
)

it.live("will not advance another page or begin a new cycle on a retried checkpoint", ({ drive, library }) =>
  Effect.gen(function* () {
    const initial = { checkpoint: library.source.checkpoint }
    const submit = (body: unknown) => library.api(library.syncPath, "POST", body)

    const completed = yield* library.scan()

    expect(completed.complete).toBe(true)
    expect(completed.checkpoint).not.toBe(initial.checkpoint)

    const calls = drive.calls.length

    expect((yield* submit(initial)).status).toBe(409)

    expect((yield* submit({ ...initial, restart: true })).status).toBe(409)

    expect((yield* submit({})).status).toBe(400)

    expect(drive.calls).toHaveLength(calls)

    expect((yield* submit({ checkpoint: completed.checkpoint })).status).toBe(200)
  }),
)

it.live(
  "signals expired and looping continuations and accepts a deliberate fresh scan",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const a = Str.replace(nextLink, "private-next", "a")
      const b = Str.replace(nextLink, "private-next", "b")

      drive.responders.set(path, (request) =>
        nextPage(request)
          ? new Response(null, { status: 410 })
          : Response.json({ "@odata.nextLink": a, value: [picture(1)] }),
      )

      const initial = yield* library.scan()

      expect((yield* library.sync()).status).toBe(410)

      expect((yield* library.sources)[0].checkpoint).toBe(initial.checkpoint)

      drive.responders.set(path, (request) => {
        const token = new URL(request.url).searchParams.get("$skiptoken")

        return Response.json({ "@odata.nextLink": token === "a" ? b : a, value: [picture(1)] })
      })

      yield* library.checkScan({ complete: false }, true)

      yield* library.checkScan({ complete: false })

      yield* library.checkScan({ complete: false })

      expect((yield* library.sync()).status).toBe(410)

      yield* checkRows("photo_scan_pages", 3)

      drive.responders.delete(path)

      yield* library.checkScan({ complete: true, removed: 0 }, true)

      yield* checkRows("photo_scan_pages", 0)
    }).pipe(withDatabase),
)

it.live(
  "discards the contents of a directory moved outside the selection during a read",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const trip = folder({ id: "trip", name: "Reis", parent: "camera" })

      drive.responders.set(path, () => Response.json({ value: [trip] }))

      drive.responders.set("/items/trip", () => Response.json(trip))

      drive.responders.set("/items/trip/children", () => {
        drive.responders.set("/items/trip", () =>
          Response.json(folder({ id: "trip", name: "Reis", parent: "outside" })),
        )

        return Response.json({ value: [{ ...picture(2, "trip"), description: "Privé" }] })
      })

      const start = yield* library.scan()

      expect((yield* library.sync()).status).toBe(410)

      expect((yield* library.sources)[0].checkpoint).toBe(start.checkpoint)

      yield* checkRows("photos", 0)

      expect((yield* library.photos()).photos).toEqual([])
    }).pipe(withDatabase),
)

it.live(
  "confirms a move into a previously visited directory before reconciling a missing photo",
  ({ drive, library }) =>
    Effect.gen(function* () {
      const folders = [
        folder({ id: "left", name: "A", parent: "camera" }),
        folder({ id: "right", name: "B", parent: "camera" }),
      ]

      let home = "right"

      drive.responders.set(path, () => Response.json({ value: folders }))

      for (const dir of folders) {
        drive.responders.set("/items/" + dir.id, () => Response.json(dir))

        drive.responders.set("/items/" + dir.id + "/children", () =>
          Response.json({ value: home === dir.id ? [picture(1, home)] : [] }),
        )
      }

      drive.responders.set("/items/image-1", () => Response.json(picture(1, home)))

      yield* library.scan()

      yield* library.scan()

      yield* library.checkScan({ complete: true })

      const [file] = (yield* library.photos()).photos

      yield* library.correct(file.id, 1, { title: "Stadsmuur" })

      yield* library.scan()

      yield* library.scan()

      home = "left"

      yield* library.checkScan({ complete: false, removed: 0 })

      yield* library.checkScan({ changed: 0, complete: true, removed: 0 })

      const moved = yield* library.details(file.id)

      expect(moved).toMatchObject({
        metadata: { title: "Stadsmuur" },
        needsReview: false,
        revision: 2,
      })

      expect((yield* library.sources)[0].lastSync).toMatchObject({ photos: 1 })
    }),
)

it.live(
  "bounds verification work, retains the old selection on an outage and resumes safely",
  ({ drive, library }) =>
    Effect.gen(function* () {
      drive.responders.set(path, () =>
        Response.json({ value: Array.from({ length: 6 }, (_, index) => picture(index + 1)) }),
      )

      yield* library.scan()

      drive.responders.set(path, () => Response.json({ value: [] }))

      const pending = yield* library.scan()

      expect(pending.complete).toBe(false)

      for (let index = 1; index <= 6; index++) {
        drive.responders.set("/items/image-" + index, () => new Response(null, { status: 503 }))
      }

      expect((yield* library.sync()).status).toBe(503)

      expect((yield* library.sources)[0].checkpoint).toBe(pending.checkpoint)

      expect((yield* library.photos()).photos).toHaveLength(6)

      for (let index = 1; index <= 6; index++) {
        drive.responders.set("/items/image-" + index, () => new Response(null, { status: 404 }))
      }

      yield* library.checkScan({ complete: false, removed: 4 })

      expect((yield* library.sources)[0].lastSync).toMatchObject({ photos: 6 })

      yield* library.checkScan({ complete: true, removed: 2 })

      expect((yield* library.photos()).photos).toHaveLength(0)

      expect((yield* library.sources)[0].lastSync).toMatchObject({ photos: 0 })
    }),
)
