import { expect, expectTypeOf, makeMethods } from "@effect/vitest"
import { pipe, Context, Effect, Ref, Struct, String as Str, Array as Arr, Option, Order } from "effect"
import { SecureRandom } from "effect/crypto"
import type { SqlClient } from "effect/sql/SqlClient"

import { firstRow } from "../data/database.fixture.ts"
import { libraryTest } from "./library.fixture.ts"
import { libraryFor, StartSync, type Asset, type Provider } from "./service.ts"

const sourceId = Str.repeat("f", 32)
const image = "data:image/jpeg;base64,/9j/2Q=="

const file: Asset = {
  capturedAt: "2024-08-15",
  captureSource: "provider",
  height: null,
  name: "Another source.jpg",
  original: { location: null, orientation: null, title: null },
  remoteId: "image-1",
  version: null,
  width: null,
}

const example: Provider<never> = {
  lookup: () => Effect.succeed(null),
  page: () => Effect.succeed({ key: "root", next: null, photos: [file] }),
  preview: (source, asset) =>
    Effect.succeed(source.sourceId === sourceId && asset.remoteId === "image-1" ? image : null),
}

const it = makeMethods(
  libraryTest.extend("second", ({ db, drive }) => {
    const { accountId, sessionHash: token } = drive.account
    const connectionId = Str.repeat("c", 43)

    const seed = db.batch([
      db`INSERT INTO photo_connections (id,account_id,provider,external_id,credentials,expires_at,collection_id,collection_name)
      VALUES (${connectionId},${accountId},'example','album',${Str.repeat("sealed", 8)},unixepoch()+60,'camera','Example')`,
      db`INSERT INTO photo_sources(id,account_id,provider,external_id) VALUES (${sourceId},${accountId},'example','album')`,
      db`INSERT INTO photo_catalogs(connection_id,collection_id) VALUES (${connectionId},'camera')`,
    ])

    const using = <R>(adapter: Provider<R>) =>
      pipe({ accountId, token }, libraryFor(new Map([["example", adapter]])))

    const lib = using(example)

    const checkpoint = Effect.map(
      lib.sources,
      (sources) => Option.getOrThrow(Arr.findFirst(sources, (source) => source.id === sourceId)).checkpoint!,
    )

    const step = (provider: Provider<never>) =>
      Effect.flatMap(checkpoint, (value) => using(provider).syncStep(sourceId, { checkpoint: value }))

    const scan = (asset: Asset) =>
      step({ ...example, page: () => Effect.succeed({ key: "root", next: null, photos: [asset] }) })

    return seed.pipe(Effect.as({ checkpoint, lib, scan, step, using }), Effect.runPromise)
  }),
)

const uuid = SecureRandom.SecureRandom.use((random) => random.uuidV4())

class Album extends Context.Service<Album, { readonly image: string; readonly photo: Asset }>()(
  "@throwback/platform/library/provider.test/Album",
) {}

it.live(
  "uses the supplied provider services for each call and keeps local reads independent",
  ({ second, withDatabase }) =>
    Effect.gen(function* () {
      const lib = second.using<Album>({
        ...example,
        page: () => Album.pipe(Effect.map(({ photo }) => ({ key: "initial", next: null, photos: [photo] }))),
        preview: () => Album.pipe(Effect.map(Struct.get("image"))),
      })

      const album = { image, photo: { ...file, name: "Album.jpg" } }

      const scan = lib.syncStep(sourceId, { checkpoint: yield* second.checkpoint })

      expectTypeOf<Effect.Services<typeof scan>>().toEqualTypeOf<Album | SqlClient>()

      yield* scan.pipe(Effect.provideService(Album, album))

      const local = lib.photos({ sourceId })

      expectTypeOf<Effect.Services<typeof local>>().toEqualTypeOf<SqlClient>()

      const [photo] = (yield* local).photos

      expect(photo.name).toBe("Album.jpg")

      const preview = lib.preview(photo.id, photo.revision)
      const other = "data:image/jpeg;base64,AQ=="

      expectTypeOf<Effect.Services<typeof preview>>().toEqualTypeOf<Album | SqlClient>()

      const images = yield* Effect.all(
        [
          preview.pipe(Effect.provideService(Album, album)),
          preview.pipe(Effect.provideService(Album, { ...album, image: other })),
        ],
        { concurrency: 2 },
      )

      expect(images).toEqual([{ image }, { image: other }])
    }).pipe(withDatabase),
)

it.live(
  "lets a standalone client schedule a sync without requiring the provider at launch",
  ({ second, withDatabase }) =>
    Effect.gen(function* () {
      const client = second.using<Album>(example)

      const checkpoint = yield* second.checkpoint

      const start = client.sync(sourceId, { checkpoint })

      expectTypeOf<Effect.Services<typeof start>>().toEqualTypeOf<SqlClient | StartSync>()

      const job = yield* Ref.make<string | null>(null)
      const queued = yield* start.pipe(Effect.provideService(StartSync, (id) => Ref.set(job, id)))
      const dispatched = yield* Ref.get(job)

      expect(queued.status).toBe("queued")
      expect(dispatched).toBe(queued.id)

      const status = yield* client.syncStatus(sourceId)

      expect(status).toEqual(queued)
    }).pipe(withDatabase),
)

it.live(
  "uses the owner of the authenticated catalog for provider previews",
  ({ drive, second, withDatabase }) =>
    Effect.gen(function* () {
      yield* second.scan(file)

      const [photo] = (yield* second.lib.photos({ sourceId })).photos

      const adapter = {
        ...example,
        preview: (source) => Effect.succeed(source.accountId === drive.account.accountId ? image : null),
      } satisfies Provider<never>

      const client = libraryFor(
        { accountId: "outdated", token: drive.account.sessionHash },
        new Map([["example", adapter]]),
      )

      const thumbnail = yield* client.preview(photo.id, photo.revision)

      expect(thumbnail).toEqual({ image })
    }).pipe(withDatabase),
)

it.live(
  "keeps the same remote ID in two sources independent within one group",
  ({ drive, library, second: adapter, withDatabase }) =>
    Effect.gen(function* () {
      yield* library.scan()

      const [first] = (yield* library.photos()).photos

      const calls = drive.calls.length

      const imported = yield* adapter.step(example)

      expect(imported).toMatchObject({ changed: 1, complete: true })

      const [second] = (yield* library.photos("?sourceId=" + sourceId)).photos

      expect(second.id).not.toBe(first.id)
      expect(second.name).toBe("Another source.jpg")

      const otherThumbnail = yield* adapter.lib.preview(second.id, 1)

      expect(otherThumbnail).toEqual({ image })

      expect((yield* library.correct(second.id, 1, { title: "Overtocht" })).status).toBe(200)

      expect((yield* library.details(first.id)).metadata.title).toBeNull()

      const group = yield* library.createGroup({ photoIds: [first.id, second.id], title: "Augustus" })

      const filter = "?groupId=" + group.id + "&limit=1"

      const page = yield* library.photos(filter)

      const next = yield* library.photos(filter + "&after=" + page.next)

      expect(Arr.map([...page.photos, ...next.photos], (photo) => photo.id)).toEqual(
        Arr.sort([first.id, second.id], Order.String),
      )

      expect(next.next).toBeNull()
      expect(drive.calls).toHaveLength(calls)

      yield* drive.request("", "DELETE")

      expect((yield* library.groups()).groups).toEqual([{ ...group, photos: 1 }])

      expect((yield* library.photos(filter)).photos).toEqual([
        { ...second, metadata: { ...second.metadata, title: "Overtocht" }, revision: 2 },
      ])
    }).pipe(withDatabase),
)

it.live(
  "supports an optional change feed independently of Microsoft and validates its checkpoints",
  ({ drive, second, withDatabase }) =>
    Effect.gen(function* () {
      const before = drive.calls.length
      const cursors: Array<string> = []
      const updated = { ...file, name: "Updated.jpg" }

      const provider: Provider<never> = {
        ...example,
        changes: {
          begin: () => Effect.succeed("initial"),
          read: (selection, cursor, limit) => {
            expect(selection.provider).toBe("example")
            expect(limit).toBeGreaterThan(0)

            cursors.push(cursor)

            return Effect.succeed({
              cursor: "next",
              entries: cursor === "initial" ? [] : [{ remoteId: file.remoteId }],
              key: cursor,
              more: false,
            })
          },
        },
        lookup: () => Effect.succeed(updated),
      }

      const firstPage = yield* second.step(provider)

      expect(firstPage).toMatchObject({ changed: 1, complete: false })

      const secondPage = yield* second.step(provider)

      expect(secondPage).toMatchObject({ changed: 0, complete: true })

      const checkpoint = yield* second.checkpoint

      const invalidCursor = yield* Effect.flip(
        second.step({
          ...provider,
          changes: {
            begin: () => Effect.succeed(null),
            read: () => Effect.succeed({ cursor: "", entries: [], key: "invalid", more: false }),
          },
        }),
      )

      expect(invalidCursor).toMatchObject({ reason: "Unavailable" })

      const unchanged = yield* second.checkpoint

      expect(unchanged).toBe(checkpoint)

      for (const invalid of [[], [updated, null], [{ ...updated, remoteId: "another-photo" }]]) {
        const malformed = yield* Effect.flip(
          second.step({ ...provider, lookupMany: () => Effect.succeed(invalid) }),
        )

        const afterFailure = yield* second.checkpoint

        expect(malformed.reason).toBe("Unavailable")
        expect(afterFailure).toBe(checkpoint)
      }

      const delta = yield* second.step(provider)

      expect(delta).toMatchObject({ changed: 1, complete: true })

      expect(cursors).toEqual(["initial", "next", "next", "next", "next"])

      expect((yield* second.lib.photos({ sourceId })).photos[0].name).toBe("Updated.jpg")

      const fullScan = yield* second.step(example)

      expect(fullScan).toMatchObject({ changed: 1, complete: true })

      expect(drive.calls).toHaveLength(before)
    }).pipe(withDatabase),
)

it.live(
  "rejects malformed data from a typed provider without advancing or poisoning a mixed library",
  ({ db, library, second, withDatabase }) =>
    Effect.gen(function* () {
      yield* library.scan()

      const original = yield* library.photos()

      const initial = yield* second.checkpoint

      for (const invalid of [
        { ...file, original: { ...file.original, orientation: 9 } },
        { ...file, original: { ...file.original, location: { latitude: 100, longitude: 10 } } },
        { ...file, capturedAt: "2024-02-31" },
        { ...file, capturedAt: null },
        { ...file, remoteId: "" },
        { ...file, width: -1 },
      ]) {
        const invalidAsset = yield* Effect.flip(second.scan(invalid))

        expect(invalidAsset).toMatchObject({ reason: "Unavailable" })
      }

      const duplicate = yield* Effect.flip(
        second.step({
          ...example,
          page: () => Effect.succeed({ key: "root", next: "more", photos: [file, file] }),
        }),
      )

      expect(duplicate).toMatchObject({ reason: "Unavailable" })

      const retained = yield* second.checkpoint

      expect(retained).toBe(initial)

      const counted = yield* firstRow(db`SELECT count(*) AS n FROM photos WHERE source_id=${sourceId}`)

      expect(counted).toEqual({
        n: 0,
      })

      const pageAfter = yield* library.photos()

      expect(pageAfter).toEqual(original)
    }).pipe(withDatabase),
)

it.live(
  "validates direct edits and thumbnails without requiring an HTTP request",
  ({ second, withDatabase }) =>
    Effect.gen(function* () {
      yield* second.scan(file)

      const { lib, using } = second

      const [item] = (yield* lib.photos()).photos

      for (const changes of [
        { orientation: 9 },
        { title: "" },
        { location: { latitude: 42, longitude: 181 } },
      ]) {
        const invalidCorrection = yield* Effect.flip(lib.correct(item.id, { changes, revision: 1 }))

        expect(invalidCorrection).toMatchObject({
          reason: "InvalidInput",
        })
      }

      const invalidLimit = yield* Effect.flip(lib.photos({ limit: -1 }))

      expect(invalidLimit).toMatchObject({ reason: "InvalidInput" })

      const invalidGroup = yield* Effect.flip(
        lib.createGroup({ photoIds: [item.id], requestId: yield* uuid, title: "" }),
      )

      expect(invalidGroup).toMatchObject({ reason: "InvalidInput" })

      const corrupt = using({ ...example, preview: () => Effect.succeed("https://example.test/secret.jpg") })

      const invalidPreview = yield* Effect.flip(corrupt.preview(item.id, 1))

      expect(invalidPreview).toMatchObject({ reason: "Unavailable" })

      const unmodified = yield* lib.photo(item.id)

      expect(unmodified).toMatchObject({ correction: null, revision: 1 })

      const groups = yield* lib.groups()

      expect(groups).toEqual({ groups: [], next: null })

      const created = yield* lib.createGroup({ photoIds: [item.id], requestId: yield* uuid, title: "Reis" })

      const createdGroup = yield* lib.group(created.id)

      expect(createdGroup).toMatchObject({ photoIds: [item.id], revision: 1 })
    }).pipe(withDatabase),
)

it.live("does not invalidate a correction when only metadata key order changes", ({ second, withDatabase }) =>
  Effect.gen(function* () {
    yield* second.scan({
      ...file,
      original: { location: { latitude: 42, longitude: 18 }, orientation: 6, title: "Haven" },
    })

    const [item] = (yield* second.lib.photos()).photos

    yield* second.lib.correct(item.id, { changes: { title: "Haven bij nacht" }, revision: 1 })

    const caption = { title: "Haven" }
    const east = { longitude: 18 }
    const original = { ...caption, location: { ...east, latitude: 42 }, orientation: 6 }

    const rescanned = yield* second.scan({ ...file, original })

    expect(rescanned).toMatchObject({ changed: 0, complete: true })

    const corrected = yield* second.lib.photo(item.id)

    expect(corrected).toMatchObject({
      metadata: { title: "Haven bij nacht" },
      needsReview: false,
      revision: 2,
    })
  }).pipe(withDatabase),
)

it.live(
  "passes no Throwback session material to adapters, including on rechecks and previews",
  ({ drive, second, withDatabase }) =>
    Effect.gen(function* () {
      const scopes: Array<unknown> = []

      const provider: Provider<never> = {
        lookup: (source) => {
          scopes.push(source)

          return Effect.succeed(file)
        },
        page: (source) => {
          scopes.push(source)

          return Effect.succeed({ key: "root", next: null, photos: scopes.length === 1 ? [file] : [] })
        },
        preview: (source) => {
          scopes.push(source)

          return Effect.succeed(image)
        },
      }

      yield* second.step(provider)

      const [photo] = (yield* second.lib.photos({ sourceId })).photos

      yield* second.using(provider).preview(photo.id, photo.revision)

      yield* second.step(provider)

      yield* second.step(provider)

      expect(scopes).toHaveLength(4)

      for (const scope of scopes) {
        expect(scope).toEqual({
          accountId: drive.account.accountId,
          collectionId: "camera",
          connectionId: Str.repeat("c", 43),
          provider: "example",
          sourceId,
        })
      }
    }).pipe(withDatabase),
)
