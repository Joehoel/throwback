import { expect } from "@effect/vitest"
import { Array as Arr, Order, Effect } from "effect"

import { json } from "../api.fixture.ts"
import { picture } from "../onedrive/drive.fixture.ts"
import { it } from "./library.fixture.ts"

const august = "?from=2024-08-01&before=2024-09-01"
const location = { latitude: 42.64, longitude: 18.11 }

const dubrovnik = {
  ...picture(1),
  description: "Haven",
  eTag: "private-version-1",
  image: { height: 3000, width: 4000 },
  location,
  photo: { orientation: 6, takenDateTime: "2024-08-01T00:01:00+02:00" },
}

it.live(
  "indexes a selected folder and reads the actual picture without leaking provider URLs, IDs or credentials",
  ({ drive, library }) =>
    Effect.gen(function* () {
      const { photos, source } = library

      expect(source).toMatchObject({
        folder: "Camera-album",
        lastSync: null,
        provider: "onedrive",
        syncing: false,
      })

      drive.responders.set("/items/camera/children", () => Response.json({ value: [dubrovnik] }))

      drive.responders.set("/items/image-1", () => Response.json(dubrovnik))

      yield* library.checkScan({ changed: 1, complete: true, received: 1, removed: 0 })

      const sources = yield* library.sources

      expect(sources).toEqual([
        {
          ...source,
          checkpoint: expect.any(String),
          lastSync: { completedAt: expect.any(Number), photos: 1 },
        },
      ])

      const {
        next,
        photos: [photo],
      } = yield* photos(august + "&sourceId=" + source.id)

      expect(next).toBeNull()

      expect(photo).toEqual({
        capturedAt: dubrovnik.photo.takenDateTime,
        captureSource: "provider",
        height: 3000,
        id: expect.any(String),
        metadata: { location, orientation: 6, title: "Haven" },
        name: dubrovnik.name,
        needsReview: false,
        revision: 1,
        sourceId: source.id,
        width: 4000,
      })

      const details = yield* library.details(photo.id)

      expect(details).toEqual({
        ...photo,
        correction: null,
        original: photo.metadata,
      })

      const preview = yield* library.preview(photo.id, photo.revision)

      expect(preview.status).toBe(200)

      const image = yield* json(preview)

      expect(image).toEqual({ image: "data:image/jpeg;base64,/9j/2Q==" })

      yield* library.checkScan({ changed: 0, complete: true, received: 1, removed: 0 })

      expect((yield* photos()).photos).toEqual([photo])
    }),
)

it.live(
  "applies corrections locally, retains the original and pauses them after a source change",
  ({ drive, library }) =>
    Effect.gen(function* () {
      const changes = { location: { latitude: 0, longitude: 0 }, orientation: 1, title: "Oude stad" }
      const list = "/items/camera/children"

      drive.responders.set(list, () => Response.json({ value: [dubrovnik] }))

      yield* library.scan()

      const [photo] = (yield* library.photos()).photos

      const calls = drive.calls.length

      const update = yield* library.correct(photo.id, 1, changes)

      expect(update.status).toBe(200)

      const corrected = yield* json(update)

      expect(corrected).toEqual({
        ...photo,
        correction: changes,
        metadata: changes,
        original: photo.metadata,
        revision: 2,
      })

      expect((yield* library.correct(photo.id, 1, null)).status).toBe(409)

      expect((yield* library.preview(photo.id, 1)).status).toBe(409)

      expect(drive.calls).toHaveLength(calls)

      yield* library.checkScan({ changed: 0 })

      expect((yield* library.photos("?needsReview=true")).photos).toEqual([])

      drive.responders.set(list, () =>
        Response.json({ value: [{ ...dubrovnik, eTag: "private-version-2" }] }),
      )

      yield* library.checkScan({ changed: 1 })

      expect((yield* library.photos("?needsReview=true")).photos).toEqual([
        { ...photo, needsReview: true, revision: 3 },
      ])

      expect((yield* library.details(photo.id)).correction).toEqual(changes)

      expect((yield* library.correct(photo.id, 2, changes)).status).toBe(409)

      expect((yield* library.correct(photo.id, 3, { title: "Haven van Dubrovnik" })).status).toBe(409)

      expect(
        (yield* library.correct(
          photo.id,
          3,
          { location: null, orientation: null, title: "Haven van Dubrovnik" },
          true,
        )).status,
      ).toBe(200)

      expect((yield* library.details(photo.id)).metadata).toEqual({
        ...photo.metadata,
        title: "Haven van Dubrovnik",
      })

      expect((yield* library.correct(photo.id, 4, null)).status).toBe(200)

      const refreshed = yield* library.details(photo.id)

      expect(refreshed).toEqual({
        ...photo,
        correction: null,
        original: photo.metadata,
        revision: 5,
      })

      expect(
        Arr.every(
          Arr.filter(drive.calls, (call) => new URL(call.url).hostname === "graph.microsoft.com"),
          (call) => call.method === "GET",
        ),
      ).toBe(true)
    }),
)

it.live("changes only supplied fields and can restore one provider value at a time", ({ drive, library }) =>
  Effect.gen(function* () {
    drive.responders.set("/items/camera/children", () => Response.json({ value: [dubrovnik] }))

    yield* library.scan()

    const [{ id }] = (yield* library.photos()).photos

    expect((yield* library.correct(id, 1, { orientation: 3, title: "Haven bij nacht" })).status).toBe(200)

    const point = { latitude: 42.7, longitude: 18.2 }

    const addition = yield* library.correct(id, 2, { location: point })

    const merged = yield* json(addition)

    expect(merged).toMatchObject({
      metadata: { location: point, orientation: 3, title: "Haven bij nacht" },
      revision: 3,
    })

    const reset = yield* library.correct(id, 3, { orientation: null })

    const cleared = yield* json(reset)

    expect(cleared).toMatchObject({ metadata: { location: point, orientation: 6 }, revision: 4 })

    expect((yield* library.details(id)).correction).toEqual({ location: point, title: "Haven bij nacht" })

    const done = yield* library.correct(id, 4, { location: null, title: null })

    const reviewed = yield* json(done)

    expect(reviewed).toMatchObject({
      correction: null,
      metadata: { location, orientation: 6, title: "Haven" },
      revision: 5,
    })
  }),
)

it.live("rejects a stale correction without applying any part of it", ({ library }) =>
  Effect.gen(function* () {
    yield* library.scan()

    const [{ id }] = (yield* library.photos()).photos

    const responses = yield* Effect.all(
      [library.correct(id, 1, { title: "Reis" }), library.correct(id, 1, { orientation: 3 })],
      { concurrency: "unbounded" },
    )

    expect(
      Arr.sort(
        Arr.map(responses, (response) => response.status),
        Order.Number,
      ),
    ).toEqual([200, 409])

    const current = yield* library.details(id)

    expect(current.revision).toBe(2)
    expect(current.correction).toEqual(responses[0].ok ? { title: "Reis" } : { orientation: 3 })
  }),
)
