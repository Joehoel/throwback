import { Array as Arr, Effect, Predicate, Result, Struct, HashSet } from "effect"
import { Base64Url } from "effect/encoding"

import { hash } from "../auth/crypto.ts"
import type { SyncInput } from "../protocol/sync.ts"
import type { AccountSession } from "../sources/session.ts"
import { failure } from "./boundary.ts"
import { catalog, type Catalog } from "./catalogs.ts"
import { PhotoSources } from "./provider.ts"
import { pending, members, persist } from "./scan.ts"

const pageKey = (key: string) => Effect.map(hash(key), Base64Url.encode)

type Source = Effect.Success<ReturnType<typeof PhotoSources.Service>>

type Members = Effect.Success<ReturnType<typeof pending>>

const reconcile = Effect.fn("Library.reconcile")(function* (
  lookup: Source["lookup"],
  ids: ReadonlyArray<string>,
  existing: Members,
) {
  const checked = yield* lookup(ids)
  const photos = Arr.filter(checked, Predicate.isNotNull)
  const found = HashSet.fromIterable(Arr.map(photos, Struct.get("remoteId")))

  const [retained, removed] = Arr.partition(existing, ({ key, remoteId }) =>
    HashSet.has(found, remoteId) ? Result.succeed(key) : Result.fail(key),
  )

  return { photos, removed, retained }
})

const verify = Effect.fn("Library.verifyMissing")(function* (scan: Catalog, lookup: Source["lookup"]) {
  const missing = yield* pending(scan.id)
  const checked = yield* reconcile(lookup, Arr.map(missing, Struct.get("remoteId")), missing)

  return yield* persist(scan, { kind: "verify", ...checked })
})

const applyChanges = Effect.fn("Library.applyChanges")(function* (
  scan: Catalog,
  { changes, lookup }: Source,
  cursor: string,
) {
  const page = yield* changes(cursor)

  if (page === null) {
    return null
  }

  const ids = Arr.map(page.entries, Struct.get("remoteId"))

  const existing = yield* members(scan, ids)
  const known = HashSet.fromIterable(Arr.map(existing, Struct.get("remoteId")))

  if (Arr.some(page.entries, ({ deleted, remoteId }) => deleted === true && !HashSet.has(known, remoteId))) {
    return null
  }

  const { photos, removed } = yield* reconcile(lookup, ids, existing)

  const added = Arr.filterMap(photos, ({ remoteId }) =>
    HashSet.has(known, remoteId) ? Result.failVoid : Result.succeed(remoteId),
  )

  return yield* persist(scan, {
    added,
    cursor: page.cursor,
    key: yield* pageKey(page.key),
    kind: "changes",
    more: page.more,
    photos,
    removed,
  })
})

export const advance = Effect.fn("Library.advance")(function* (scan: Catalog) {
  const { restart } = scan
  const resolve = yield* PhotoSources
  const provider = yield* resolve(scan.source)

  if (scan.phase === "verifying" && !restart) {
    return yield* verify(scan, provider.lookup)
  }

  const incremental =
    scan.phase === "idle" ? scan.changeCursor : scan.phase === "scanning" ? null : scan.continuation

  if (!restart && incremental !== null) {
    const result = yield* applyChanges(scan, provider, incremental).pipe(
      Effect.catchIf(
        ({ reason }) => reason === "RestartRequired",
        () => Effect.succeed(null),
      ),
    )

    if (result !== null) {
      return result
    }
  }

  const reset = restart || incremental !== null
  const continuation = reset ? null : scan.continuation
  const canTrack = restart || scan.phase !== "catchup"
  const cursor = continuation !== null ? scan.changeCursor : canTrack ? yield* provider.begin() : null
  const page = yield* provider.page(continuation)

  return yield* persist(scan, {
    cursor,
    key: yield* pageKey(page.key),
    kind: "page",
    next: page.next,
    photos: page.photos,
    restart: reset,
  })
})

export const syncStep = Effect.fn("Library.syncStep")(function* (
  session: AccountSession,
  sourceId: string,
  { checkpoint, restart = false }: typeof SyncInput.Type,
) {
  const scan = yield* catalog(session, sourceId)

  if (scan.runId !== null || checkpoint !== scan.checkpoint) {
    return yield* failure("Stale")
  }

  return yield* advance({ ...scan, restart })
})
