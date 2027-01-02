import { expect } from "@effect/vitest"
import { Effect, String as Str, Array as Arr } from "effect"

import { json } from "../api.fixture.ts"
import { checkRows, singleText } from "../data/database.fixture.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { folder, picture } from "../onedrive/drive.fixture.ts"
import { it } from "./library.fixture.ts"

it.live(
  "isolates accounts across all read and write operations, including direct IDs and mixed membership",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const { api } = library

      const other = yield* createAccount("b")

      yield* library.scan()

      const [photo] = (yield* library.photos()).photos

      const input = { photoIds: [photo.id], requestId: yield* library.uuid, title: "Vakantie" }

      const group = yield* library.createGroup(input)

      const path = "/photos/" + photo.id
      const calls = drive.calls.length

      const foreign = (url: string, method = "GET", payload?: unknown) =>
        api(url, method, payload, other.cookie)

      expect((yield* api("/photos", "GET", undefined, "")).status).toBe(401)

      expect(
        (yield* api(library.syncPath, "POST", { checkpoint: library.source.checkpoint }, "")).status,
      ).toBe(401)

      const foreignSources = yield* foreign("/sources").pipe(Effect.flatMap(json))

      expect(foreignSources).toEqual([])

      const bySource = yield* foreign("/photos?sourceId=" + library.source.id).pipe(Effect.flatMap(json))

      expect(bySource).toEqual({
        next: null,
        photos: [],
      })

      const byGroup = yield* foreign("/photos?groupId=" + group.id).pipe(Effect.flatMap(json))

      expect(byGroup).toEqual({
        next: null,
        photos: [],
      })

      const foreignGroups = yield* foreign("/groups").pipe(Effect.flatMap(json))

      expect(foreignGroups).toEqual({ groups: [], next: null })

      expect(
        (yield* foreign(library.syncPath, "POST", { checkpoint: library.source.checkpoint })).status,
      ).toBe(404)

      expect((yield* foreign(path)).status).toBe(404)

      expect((yield* foreign(path + "/preview?revision=1")).status).toBe(404)

      expect(
        (yield* foreign(path + "/correction", "PATCH", { changes: { title: "Overgenomen" }, revision: 1 }))
          .status,
      ).toBe(404)

      expect((yield* foreign("/groups", "POST", input)).status).toBe(404)

      expect(
        (yield* foreign("/groups/" + group.id, "PATCH", { revision: 1, title: input.title })).status,
      ).toBe(404)

      expect((yield* foreign("/groups/" + group.id + "?revision=1", "DELETE")).status).toBe(404)

      expect(drive.calls).toHaveLength(calls)

      expect((yield* library.photos()).photos).toEqual([photo])

      expect((yield* library.groups()).groups).toEqual([group])
    }).pipe(withDatabase),
)

it.live(
  "hides inactive folders and recovers local work only when the same drive is linked and indexed again",
  ({ db, drive, library, withDatabase }) =>
    Effect.gen(function* () {
      yield* library.scan()

      const [photo] = (yield* library.photos()).photos

      yield* library.correct(photo.id, 1, { title: "Haven" })

      const group = yield* library.createGroup({ photoIds: [photo.id], title: "Oude stad" })

      drive.responders.set("/items/trip", () => Response.json(folder({ id: "trip", name: "Vakantie" })))

      expect((yield* drive.request("/folder", "POST", { id: "trip" })).status).toBe(204)

      expect((yield* library.photos()).photos).toEqual([])

      expect((yield* library.groups()).groups).toEqual([{ ...group, photos: 0 }])

      expect((yield* library.correct(photo.id, 2, null)).status).toBe(404)

      expect((yield* library.preview(photo.id, 2)).status).toBe(404)

      expect((yield* library.api("/photos/" + photo.id)).status).toBe(404)

      expect((yield* drive.request("/folder", "POST", { id: "camera" })).status).toBe(204)

      expect((yield* drive.link()).headers.get("Location")).toBe("/account/onedrive?result=linked")

      yield* library.scan()

      const [source] = yield* library.sources

      expect(source.id).toBe(library.source.id)

      const originalDetails = yield* library.details(photo.id)

      expect(originalDetails).toMatchObject({
        metadata: { title: "Haven" },
        sourceId: source.id,
      })

      expect((yield* library.groups()).groups).toEqual([group])

      expect((yield* drive.request("", "DELETE")).status).toBe(204)

      expect((yield* library.api("/photos/" + photo.id)).status).toBe(404)

      const remainingSources = yield* library.sources

      expect(remainingSources).toEqual([])

      yield* checkRows("photo_catalogs", 0)

      yield* checkRows("photo_connections", 0)

      yield* checkRows("catalog_photos", 0)

      yield* checkRows("library_photos", 0)

      const removedGroup = yield* library.group(group.id)

      expect(removedGroup).toMatchObject({ photoIds: [], photos: 0, unavailable: 1 })

      yield* drive.link()

      expect((yield* library.sources)[0].id).toBe(source.id)

      expect((yield* library.photos()).photos).toEqual([])

      yield* library.scan()

      const restoredDetails = yield* library.details(photo.id)

      expect(restoredDetails).toMatchObject({
        metadata: { title: "Haven" },
        needsReview: false,
        revision: 2,
      })

      const restoredGroup = yield* library.group(group.id)

      expect(restoredGroup).toMatchObject({
        photoIds: [photo.id],
        photos: 1,
        unavailable: 0,
      })

      yield* db`DELETE FROM accounts`

      for (const table of [
        "photos",
        "photo_sources",
        "photo_groups",
        "photo_group_members",
        "photo_group_requests",
        "photo_connections",
      ]) {
        yield* checkRows(table, 0)
      }
    }).pipe(withDatabase),
)

it.live(
  "rejects a changed item, a moved item, a wrong drive and mismatched IDs before requesting its thumbnail",
  ({ drive, library }) =>
    Effect.gen(function* () {
      yield* library.scan()

      const [photo] = (yield* library.photos()).photos

      drive.responders.set("/items/image-1", () => Response.json({ ...picture(1), eTag: "changed" }))

      expect((yield* library.preview(photo.id, 1)).status).toBe(409)

      for (const item of [
        picture(2),
        picture(1, "outside"),
        { ...picture(1), parentReference: { driveId: "other", id: "camera" } },
        { ...picture(1), remoteItem: {} },
      ]) {
        drive.responders.set("/items/image-1", () => Response.json(item))

        expect((yield* library.preview(photo.id, 1)).status).toBe(404)
      }

      expect(Arr.some(drive.calls, (request) => Str.includes(request.url, "thumbnails"))).toBe(false)
    }),
)

it.live("discards a thumbnail if the link is revoked during download", ({ drive, library }) =>
  Effect.gen(function* () {
    yield* library.scan()

    const [photo] = (yield* library.photos()).photos

    drive.responders.set("/preview", () =>
      drive
        .request("", "DELETE")
        .pipe(
          Effect.as(
            new Response(new Uint8Array([255, 216, 255, 217]), { headers: { "Content-Type": "image/jpeg" } }),
          ),
        ),
    )

    expect((yield* library.preview(photo.id, 1)).status).toBe(409)
  }),
)

it.live("rejects a response for a folder that was changed while a page was in flight", ({ drive, library }) =>
  Effect.gen(function* () {
    drive.responders.set("/items/trip", () => Response.json(folder({ id: "trip", name: "Vakantie" })))

    drive.responders.set("/items/camera/children", () =>
      drive
        .request("/folder", "POST", { id: "trip" })
        .pipe(Effect.as(Response.json({ value: [picture(1)] }))),
    )

    expect((yield* library.sync()).status).toBe(409)

    expect((yield* drive.request("/folder", "POST", { id: "camera" })).status).toBe(204)

    expect((yield* library.photos()).photos).toEqual([])
  }),
)

it.live(
  "keeps local work on the same photo when narrowing the root from a parent to a subfolder",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const trip = folder({ id: "trip", name: "Kroatië", parent: "camera" })

      drive.responders.set("/items/trip", () => Response.json(trip))

      drive.responders.set("/items/camera/children", () => Response.json({ value: [trip] }))

      drive.responders.set("/items/trip/children", () => Response.json({ value: [picture(1, "trip")] }))

      yield* library.scan()

      yield* library.scan()

      const [file] = (yield* library.photos()).photos

      yield* library.correct(file.id, 1, { orientation: 6, title: "Haven" })

      const group = yield* library.createGroup({ photoIds: [file.id], title: "Reis" })

      const expected = yield* library.details(file.id)

      const before = (yield* library.sources)[0]

      expect((yield* drive.request("/folder", "POST", { id: "trip" })).status).toBe(204)

      expect((yield* library.photos()).photos).toEqual([])

      expect((yield* library.api(library.syncPath, "POST", { checkpoint: before.checkpoint })).status).toBe(
        409,
      )

      yield* library.scan()

      const keptDetails = yield* library.details(file.id)

      expect(keptDetails).toEqual(expected)

      const keptGroup = yield* library.group(group.id)

      expect(keptGroup).toMatchObject({ photoIds: [file.id], unavailable: 0 })

      yield* checkRows("photos", 1)
    }).pipe(withDatabase),
)

it.live(
  "never inherits another drive's corrections for a matching file and folder identifier",
  ({ drive, library }) =>
    Effect.gen(function* () {
      yield* library.scan()

      const [first] = (yield* library.photos()).photos

      yield* library.correct(first.id, 1, { title: "Privé" })

      const group = yield* library.createGroup({ photoIds: [first.id], title: "Reis" })

      yield* drive.request("", "DELETE")

      const driveId = "drive-b"

      drive.responders.set("", () => Response.json({ driveType: "personal", id: driveId }))

      drive.responders.set("/special/cameraroll", () =>
        Response.json({
          ...folder({ id: "camera", name: "Andere camera" }),
          parentReference: { driveId, id: "root" },
        }),
      )

      drive.responders.set("/items/camera/children", () =>
        Response.json({ value: [{ ...picture(1), parentReference: { driveId, id: "camera" } }] }),
      )

      yield* drive.link()

      const [other] = yield* library.sources

      expect(other.id).not.toBe(library.source.id)

      expect((yield* library.sync()).status).toBe(404)

      expect(
        (yield* library.api("/sources/" + other.id + "/sync/step", "POST", { checkpoint: other.checkpoint }))
          .status,
      ).toBe(200)

      const [second] = (yield* library.photos()).photos

      expect(second.id).not.toBe(first.id)
      expect(second.metadata.title).toBeNull()

      expect((yield* library.api("/photos/" + first.id)).status).toBe(404)

      const unavailableGroup = yield* library.group(group.id)

      expect(unavailableGroup).toMatchObject({ photoIds: [], photos: 0, unavailable: 1 })
    }),
)

it.live("rejects a changed version or folder after downloading the thumbnail", ({ drive, library }) =>
  Effect.gen(function* () {
    yield* library.scan()

    const [file] = (yield* library.photos()).photos

    for (const [item, status] of [
      [{ ...picture(1), eTag: "new" }, 409],
      [picture(1, "elsewhere"), 404],
    ] as const) {
      drive.responders.set("/items/image-1", () => Response.json(picture(1)))

      drive.responders.set("/preview", () => {
        drive.responders.set("/items/image-1", () => Response.json(item))

        return new Response(new Uint8Array([255, 216, 255, 217]), {
          headers: { "Content-Type": "image/jpeg" },
        })
      })

      expect((yield* library.preview(file.id, 1)).status).toBe(status)
    }
  }),
)

it.live("distinguishes a missing image from temporary thumbnail failures", ({ drive, library }) =>
  Effect.gen(function* () {
    yield* library.scan()

    const [file] = (yield* library.photos()).photos

    for (const endpoint of ["/items/image-1/thumbnails/0", "/preview"]) {
      for (const status of [429, 503]) {
        drive.responders.set(endpoint, () => new Response(null, { status }))

        expect((yield* library.preview(file.id, 1)).status).toBe(503)
      }

      drive.responders.set(endpoint, () => new Response(null, { status: 404 }))

      const result = yield* library.preview(file.id, 1)

      expect(result.status).toBe(200)

      const body = yield* json(result)

      expect(body).toEqual({ image: null })

      drive.responders.delete(endpoint)
    }
  }),
)

it.live(
  "keeps the source stable while rejecting a page fetched with superseded credentials",
  ({ db, drive, library }) =>
    Effect.gen(function* () {
      const current = singleText(db`SELECT id FROM photo_connections`)

      const connection = yield* current

      expect(library.source.id).not.toBe(connection)

      drive.responders.set("/items/camera/children", () =>
        drive.link().pipe(Effect.as(Response.json({ value: [picture(2)] }))),
      )

      expect((yield* library.sync()).status).toBe(409)

      const replacement = yield* current

      expect(replacement).not.toBe(connection)

      expect((yield* library.sources)[0].id).toBe(library.source.id)

      expect((yield* library.photos()).photos).toEqual([])

      drive.responders.delete("/items/camera/children")

      yield* library.checkScan({ changed: 1, complete: true })

      expect(Arr.map((yield* library.photos()).photos, (item) => item.name)).toEqual([picture(1).name])
    }),
)

it.live("discards a thumbnail if the session was revoked during download", ({ db, drive, library }) =>
  Effect.gen(function* () {
    yield* library.scan()

    const [photo] = (yield* library.photos()).photos

    drive.responders.set("/preview", () =>
      db`DELETE FROM sessions`.pipe(
        Effect.orDie,
        Effect.as(
          new Response(new Uint8Array([255, 216, 255, 217]), { headers: { "Content-Type": "image/jpeg" } }),
        ),
      ),
    )

    expect((yield* library.preview(photo.id, photo.revision)).status).toBe(409)
  }),
)

it.live(
  "discards a page if the session was revoked during manual sync",
  ({ db, drive, library, withDatabase }) =>
    Effect.gen(function* () {
      drive.responders.set("/items/camera/children", () =>
        db`DELETE FROM sessions`.pipe(Effect.orDie, Effect.as(Response.json({ value: [picture(2)] }))),
      )

      expect((yield* library.sync()).status).toBe(409)

      yield* checkRows("photos", 0)
    }).pipe(withDatabase),
)
