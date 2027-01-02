import { Array as Arr, Cache, Effect, Predicate, Schema, MutableHashSet } from "effect"
import { HttpApiError } from "effect/http-api"

import { failure, LibraryError } from "../library/boundary.ts"
import type { Reference, Selection } from "../library/provider.ts"
import { ItemId } from "../protocol/onedrive.ts"
import { sealed } from "../sources/vault.ts"
import { begin, changes } from "./delta.ts"
import { pageKey } from "./endpoint.ts"
import { authenticated, CurrentDrive, type RemoteFailure } from "./graph.ts"
import { children, folder, photoItem } from "./items.ts"
import { asset, isPhoto } from "./metadata.ts"
import { thumbnail } from "./thumbnail.ts"

const directory = Schema.Struct({ id: ItemId, next: Schema.NullOr(Schema.String) })
const pending = directory.pipe(Schema.NonEmptyArray, sealed)

const inScope = Effect.fn("OneDrive.inScope")(function* (
  root: string,
  parent: string | null | undefined,
  resolve: typeof folder = folder,
) {
  const visited = MutableHashSet.empty<string>()
  let current = parent

  while (current !== root) {
    if (Predicate.isNullish(current) || MutableHashSet.has(visited, current)) {
      return yield* HttpApiError.NotFound.make({})
    }

    if (MutableHashSet.size(visited) >= 32) {
      return yield* HttpApiError.ServiceUnavailable.make({})
    }

    MutableHashSet.add(visited, current)

    current = (yield* resolve(current))?.parent
  }

  return visited
})

const read = Effect.fn("OneDrive.readPage")(function* (root: string, continuation: string | null) {
  const { accountId, externalId } = yield* CurrentDrive
  const context = Arr.join(["library", accountId, externalId, root], ":")

  const [current, ...rest] =
    continuation !== null
      ? yield* pending.open(context, continuation).pipe(Effect.mapError(() => HttpApiError.Conflict.make({})))
      : [{ id: root, next: null }]

  const parents = yield* inScope(root, current.id)

  const page = yield* children(current.id, current.next, "library")

  yield* inScope(root, current.id)

  const remaining: Array<typeof directory.Type> = []

  const photos = []

  for (const item of page.items) {
    if (item.folder !== undefined && item.id !== root && !MutableHashSet.has(parents, item.id)) {
      remaining.push({ id: item.id, next: null })
    }

    if (isPhoto(item)) {
      photos.push(asset(item))
    }
  }

  if (page.next !== null) {
    remaining.push({ id: current.id, next: page.next })
  }

  const queue = [...remaining, ...rest]

  return {
    key: yield* pageKey([current.id, current.next]),
    next: Arr.isArrayNonEmpty(queue) ? yield* pending.seal(context, queue) : null,
    photos,
  }
})

const reasons = {
  Conflict: "Stale",
  Forbidden: "AccessDenied",
  NotFound: "Missing",
  ServiceUnavailable: "Unavailable",
} as const

const run = <A, R>(source: Selection, operation: Effect.Effect<A, RemoteFailure, R>) =>
  authenticated(
    source,
    Effect.gen(function* () {
      const link = yield* CurrentDrive

      if (link.id !== source.connectionId || link.collectionId !== source.collectionId) {
        return yield* HttpApiError.Conflict.make({})
      }

      return yield* operation
    }),
  ).pipe(
    Effect.mapError((error) =>
      error._tag === "Throttled"
        ? LibraryError.make({ reason: "Unavailable", retryAfterSeconds: error.retryAfterSeconds })
        : failure(reasons[error._tag]),
    ),
  )

const page = (source: Selection, continuation: string | null) =>
  run(source, read(source.collectionId, continuation)).pipe(
    Effect.mapError((error) =>
      continuation !== null && (error.reason === "Stale" || error.reason === "Missing")
        ? failure("RestartRequired")
        : error,
    ),
  )

const file = Effect.fn("OneDrive.file")(function* (root: string, id: string) {
  const item = yield* photoItem(id)

  yield* inScope(root, item.parentReference?.id)

  return item
})

const missing = <A, R>(request: Effect.Effect<A, RemoteFailure, R>) =>
  request.pipe(Effect.catchTag("NotFound", () => Effect.succeed(null)))

const lookupMany = (source: Selection, ids: ReadonlyArray<string>) =>
  run(
    source,
    Effect.gen(function* () {
      const items = yield* Effect.forEach(ids, (id) => photoItem(id).pipe(missing), { concurrency: 2 })
      const parents = yield* Cache.make({ capacity: 256, lookup: folder })

      return yield* Effect.forEach(
        items,
        (item) =>
          item === null
            ? Effect.succeed(null)
            : inScope(source.collectionId, item.parentReference?.id, (id) => Cache.get(parents, id)).pipe(
                Effect.as(asset(item)),
                missing,
              ),
        { concurrency: 2 },
      )
    }),
  )

const image = Effect.fn("OneDrive.image")(function* (root: string, photo: Reference) {
  const current = file(root, photo.remoteId).pipe(
    Effect.filterOrFail(
      (item) => (item.eTag ?? null) === photo.version,
      () => HttpApiError.Conflict.make({}),
    ),
  )

  yield* current

  const result = yield* thumbnail(photo.remoteId)

  yield* current

  return result
})

export const oneDriveProvider = {
  changes: {
    begin: (source: Selection) => run(source, begin(source.collectionId)),
    read: (source: Selection, cursor: string, limit: number) =>
      run(source, changes(source.collectionId, cursor, limit)),
  },
  lookup: (source: Selection, id: string) =>
    run(source, file(source.collectionId, id).pipe(Effect.map(asset), missing)),
  lookupMany,
  page,
  preview: (source: Selection, photo: Reference) => run(source, image(source.collectionId, photo)),
}
