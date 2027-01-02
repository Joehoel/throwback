import { Photo, Thumbnail } from "@throwback/protocol/photo"
import { Array as Arr, Context, Effect, Schema, Struct, HashSet } from "effect"

import { decode, failure, type LibraryError } from "./boundary.ts"

export const Selection = Schema.Struct({
  accountId: Schema.NonEmptyString,
  collectionId: Schema.NonEmptyString,
  connectionId: Schema.NonEmptyString,
  provider: Schema.NonEmptyString,
  sourceId: Photo.fields.sourceId,
})

export type Selection = typeof Selection.Type

const remoteId = Schema.NonEmptyString.check(Schema.isMaxLength(1024))

const asset = Schema.Struct({
  capturedAt: Photo.fields.capturedAt,
  captureSource: Photo.fields.captureSource,
  height: Photo.fields.height,
  name: Photo.fields.name,
  original: Photo.fields.metadata,
  remoteId,
  version: Schema.NullOr(Schema.NonEmptyString.check(Schema.isMaxLength(1024))),
  width: Photo.fields.width,
}).check(Schema.makeFilter((value) => (value.capturedAt === null) === (value.captureSource === null)))

export type Asset = typeof asset.Type

export type Reference = Pick<Asset, "remoteId" | "version">

const cursor = Schema.NonEmptyString.check(Schema.isMaxLength(1_500_000))
const key = Schema.NonEmptyString.check(Schema.isMaxLength(32_768))

const changeLimit = 8

const unique = Schema.makeFilter(
  (items: ReadonlyArray<{ readonly remoteId: string }>) =>
    HashSet.size(HashSet.fromIterable(Arr.map(items, Struct.get("remoteId")))) === items.length,
)

const changes = Schema.Struct({
  cursor,
  entries: Schema.Array(Schema.Struct({ deleted: Schema.optionalKey(Schema.Boolean), remoteId })).check(
    Schema.isMaxLength(changeLimit),
    unique,
  ),
  key,
  more: Schema.Boolean,
})

const page = Schema.Struct({
  key,
  next: Schema.NullOr(cursor),
  photos: Schema.Array(asset).check(Schema.isMaxLength(1000), unique),
})

type Page = typeof page.Type

export interface Provider<R> {
  readonly changes?: {
    readonly begin: (source: Selection) => Effect.Effect<string | null, LibraryError, R>
    readonly read: (
      source: Selection,
      cursor: string,
      limit: number,
    ) => Effect.Effect<typeof changes.Type | null, LibraryError, R>
  }
  readonly lookup: (source: Selection, remoteId: string) => Effect.Effect<Asset | null, LibraryError, R>
  readonly lookupMany?: (
    source: Selection,
    remoteIds: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<Asset | null>, LibraryError, R>
  readonly page: (source: Selection, continuation: string | null) => Effect.Effect<Page, LibraryError, R>
  readonly preview: (source: Selection, asset: Reference) => Effect.Effect<string | null, LibraryError, R>
}

type Providers<R> = ReadonlyMap<string, Provider<R>>

const parseCursor = decode(Schema.NullOr(cursor))
const parseChanges = decode(Schema.NullOr(changes))
const parsePage = decode(page)
const parseAssets = decode(Schema.Array(Schema.NullOr(asset)))
const parseImage = decode(Thumbnail)

const make = Effect.fnUntraced(function* <R>(adapters: Providers<R>) {
  const context = yield* Effect.context<R>()
  const provide = Effect.provideContext(context)

  return Effect.fn("Library.provider")(function* (source: Selection) {
    const provider = adapters.get(source.provider)

    if (provider === undefined) {
      return yield* failure("Unavailable")
    }

    const feed = provider.changes

    const lookup = Effect.fn("Library.lookup")(function* (ids: ReadonlyArray<string>) {
      if (Arr.isReadonlyArrayEmpty(ids)) {
        return []
      }

      const request =
        provider.lookupMany === undefined
          ? Effect.forEach(ids, (id) => provider.lookup(source, id), { concurrency: 2 })
          : provider.lookupMany(source, ids)

      const items = yield* request.pipe(provide, Effect.flatMap(parseAssets))

      if (
        items.length !== ids.length ||
        Arr.some(items, (item, i) => item !== null && item.remoteId !== ids[i])
      ) {
        return yield* failure("Unavailable")
      }

      return items
    })

    return {
      begin: () =>
        feed === undefined
          ? Effect.succeed(null)
          : feed.begin(source).pipe(provide, Effect.flatMap(parseCursor)),
      changes: (cursor: string) =>
        feed === undefined
          ? Effect.succeed(null)
          : feed.read(source, cursor, changeLimit).pipe(provide, Effect.flatMap(parseChanges)),
      lookup,
      page: (next: string | null) => provider.page(source, next).pipe(provide, Effect.flatMap(parsePage)),
      preview: (file: Reference) => provider.preview(source, file).pipe(provide, Effect.flatMap(parseImage)),
    }
  })
})

export class PhotoSources extends Context.Service<PhotoSources>()(
  "@throwback/platform/library/provider/PhotoSources",
  { make },
) {}
