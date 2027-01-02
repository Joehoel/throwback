import { Array as Arr, Effect, Predicate, Schema, MutableHashMap } from "effect"

import { ItemId } from "../protocol/onedrive.ts"
import { sealed } from "../sources/vault.ts"
import { endpoint, pageKey } from "./endpoint.ts"
import { CurrentDrive, get } from "./graph.ts"
import { remoteOrPackage } from "./metadata.ts"

const url = Schema.String.check(Schema.isBetweenLength(1, 16_384))

const change = Schema.Struct({
  deleted: Schema.optionalKey(Schema.Unknown),
  file: Schema.optionalKey(Schema.Unknown),
  folder: Schema.optionalKey(Schema.Unknown),
  id: ItemId,
  package: Schema.optionalKey(Schema.Unknown),
  parentReference: Schema.optionalKey(Schema.Struct({ driveId: Schema.optionalKey(Schema.String) })),
  remoteItem: Schema.optionalKey(Schema.Unknown),
})

const page = Schema.Struct({
  "@odata.deltaLink": Schema.optionalKey(url),
  "@odata.nextLink": Schema.optionalKey(url),
  value: Schema.Array(change).check(Schema.isMaxLength(1000)),
})

const entry = Schema.Struct({ deleted: Schema.Boolean, remoteId: ItemId })

const cursors = sealed(
  Schema.Struct({
    pending: Schema.optionalKey(
      Schema.Struct({
        entries: Schema.Array(entry),
        more: Schema.Boolean,
        offset: Schema.Natural,
        origin: url,
      }),
    ),
    url,
  }),
)

const feed = Effect.fnUntraced(function* (root: string) {
  const { accountId, externalId } = yield* CurrentDrive

  return {
    ...endpoint({ driveId: externalId, path: "items/" + root + "/delta" }),
    externalId,
    root,
    scope: Arr.join(["changes", accountId, externalId, root], ":"),
  }
})

const request = (address: URL) =>
  get(address, page, "delta").pipe(Effect.catchTag(["Conflict", "NotFound"], () => Effect.succeed(null)))

export const begin = Effect.fn("OneDrive.beginChanges")(function* (root: string) {
  const { first, parse, scope } = yield* feed(root)

  first.searchParams.set("token", "latest")

  const initial = yield* request(first)

  if (
    initial === null ||
    initial["@odata.nextLink"] !== undefined ||
    Arr.isReadonlyArrayNonEmpty(initial.value)
  ) {
    return null
  }

  const target = initial["@odata.deltaLink"]

  if (target === undefined || parse(target) === null || target === first.href) {
    return null
  }

  return yield* cursors.seal(scope, { url: target })
})

const read = Effect.fn("OneDrive.readChanges")(function* (
  { externalId, parse, root }: Effect.Success<ReturnType<typeof feed>>,
  current: string,
) {
  const address = parse(current)

  if (address === null) {
    return null
  }

  const result = yield* request(address)

  if (result === null) {
    return null
  }

  const next = result["@odata.nextLink"]
  const delta = result["@odata.deltaLink"]
  const target = next ?? delta

  if (
    target === undefined ||
    (next !== undefined && delta !== undefined) ||
    next === current ||
    parse(target) === null
  ) {
    return null
  }

  const items = MutableHashMap.empty<string, typeof entry.Type>()

  for (const item of result.value) {
    const driveId = item.parentReference?.driveId

    if (remoteOrPackage(item) || (driveId !== undefined && driveId !== externalId)) {
      return null
    }

    const folder = Predicate.isTruthy(item.folder)
    const deleted = Predicate.isTruthy(item.deleted)

    if (item.id === root && folder && !deleted) {
      continue
    }

    if (folder || (!Predicate.isTruthy(item.file) && !deleted)) {
      return null
    }

    MutableHashMap.set(items, item.id, { deleted, remoteId: item.id })
  }

  return {
    entries: items.pipe(MutableHashMap.values, Arr.fromIterable),
    more: next !== undefined,
    offset: 0,
    origin: current,
    url: target,
  }
})

export const changes = Effect.fn("OneDrive.changes")(function* (root: string, cursor: string, limit: number) {
  const position = yield* feed(root)
  const { scope } = position

  const saved = yield* cursors.open(scope, cursor).pipe(Effect.orElseSucceed(() => null))

  if (saved === null) {
    return null
  }

  const received =
    saved.pending === undefined ? yield* read(position, saved.url) : { ...saved.pending, url: saved.url }

  if (received === null) {
    return null
  }

  const { entries, more, offset, origin, url: target } = received
  const [batch, rest] = Arr.splitAt(entries, limit)

  const pending = Arr.isArrayNonEmpty(rest)
    ? { entries: rest, more, offset: offset + batch.length, origin }
    : undefined

  return {
    cursor: yield* cursors.seal(scope, pending === undefined ? { url: target } : { pending, url: target }),
    entries: batch,
    key: yield* pageKey([origin, offset]),
    more: pending !== undefined || more,
  }
})
