import { Array as Arr, Clock, Duration, Effect, Result, Schema, Struct, String as Str } from "effect"
import { HttpApiError } from "effect/http-api"

import { connectionsFor, type Link } from "../sources/links.ts"
import type { SourceSession } from "../sources/session.ts"
import { sealed } from "../sources/vault.ts"
import { authenticated, CurrentDrive, forBrowser } from "./graph.ts"
import { camera, children, folder } from "./items.ts"
import { capture, isPhoto } from "./metadata.ts"
import { thumbnail } from "./thumbnail.ts"

const positions = sealed(
  Schema.Struct({
    expires: Schema.Int,
    offset: Schema.Natural,
    url: Schema.NullOr(Schema.String),
  }),
)

const pointer = Effect.fn("OneDrive.pointer")(function* (context: string, cursor: string | null) {
  if (cursor === null) {
    return { offset: 0, url: null }
  }

  const page = yield* positions
    .open(context, cursor)
    .pipe(Effect.mapError(() => HttpApiError.Conflict.make({})))

  if (page.expires <= (yield* Clock.currentTimeMillis)) {
    return yield* HttpApiError.Conflict.make({})
  }

  return page
})

const continuation = Effect.fn("OneDrive.continuation")(function* (
  context: string,
  url: string | null,
  offset = 0,
) {
  if (url === null && offset === 0) {
    return null
  }

  const expires = (yield* Clock.currentTimeMillis) + Duration.toMillis("30 minutes")

  return yield* positions.seal(context, { expires, offset, url })
})

const folderPage = Effect.fn("OneDrive.folderPage")(function* (id: string | null, cursor: string | null) {
  const link = yield* CurrentDrive
  const resolved = id === null ? null : yield* folder(id)
  const current = resolved === null ? null : Struct.pick(resolved, ["id", "name"])
  const location = current?.id ?? null
  const context = Arr.join(["folders", link.id, location ?? ""], ":")
  const { url } = yield* pointer(context, cursor)
  const page = yield* children(location, url, "folders")
  const suggestion = current === null ? yield* camera(link.externalId) : null

  return {
    camera: suggestion,
    current,
    folders: Arr.filterMap(page.items, (item) =>
      item.folder === undefined ? Result.failVoid : Result.succeed(Struct.pick(item, ["id", "name"])),
    ),
    next: yield* continuation(context, page.next),
    parent: resolved?.parent ?? null,
  }
})

export const selectedFolder = ({
  collectionId: id,
  collectionName: name,
}: Pick<Link, "collectionId" | "collectionName">) => (id === null || name === null ? null : { id, name })

const previewLimit = 6

const photoPage = Effect.fn("OneDrive.photoPage")(function* (month: string | null, cursor: string | null) {
  const link = yield* CurrentDrive
  const selected = selectedFolder(link)

  if (selected === null) {
    return yield* HttpApiError.Conflict.make({})
  }

  const context = Arr.join(["photos", link.id, selected.id, month ?? ""], ":")
  let { offset, url } = yield* pointer(context, cursor)
  const matches: Array<{ date: string | null; id: string; name: string }> = []

  for (let pages = 0; pages < 4; pages++) {
    const page = yield* children(selected.id, url, "preview")

    for (; offset < page.items.length && matches.length < previewLimit; offset++) {
      const item = page.items[offset]

      if (!isPhoto(item)) {
        continue
      }

      const { capturedAt } = capture(item)
      const date = capturedAt === null ? null : Str.takeLeft(capturedAt, 10)

      if (month !== null && (date === null || !Str.startsWith(date, month))) {
        continue
      }

      matches.push({ date, id: item.id, name: item.name })
    }

    if (offset >= page.items.length) {
      url = page.next

      offset = 0
    }

    if (url === null || matches.length === previewLimit) {
      break
    }
  }

  const next = yield* continuation(context, url, offset)

  const photos = yield* Effect.forEach(
    matches,
    ({ id, ...file }) =>
      Effect.map(thumbnail(id).pipe(Effect.orElseSucceed(() => null)), (image) => ({
        ...file,
        image,
      })),
    { concurrency: 3 },
  )

  return { folder: selected, month, next, photos }
})

export const browse =
  ({ cursor, id }: { cursor: string | null; id: string | null }) =>
  (session: SourceSession) =>
    authenticated(session, folderPage(id, cursor)).pipe(forBrowser)

const select = Effect.fn("OneDrive.select")(function* (session: SourceSession, id: string) {
  const link = yield* CurrentDrive
  const selected = yield* folder(id)

  if (selected === null) {
    return yield* HttpApiError.NotFound.make({})
  }

  const connections = yield* connectionsFor(session)

  yield* connections.select(link, selected)
})

export const choose = (id: string) => (session: SourceSession) =>
  authenticated(session, select(session, id)).pipe(forBrowser)

export const preview =
  ({ cursor, month }: { cursor: string | null; month: string | null }) =>
  (session: SourceSession) =>
    authenticated(session, photoPage(month, cursor)).pipe(forBrowser)
