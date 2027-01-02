import { CorrectPhoto } from "@throwback/protocol/correction"
import { Correction, Metadata } from "@throwback/protocol/metadata"
import { Photo, id as photoId } from "@throwback/protocol/photo"
import { Array as Arr, Effect, Schema } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

import { owner } from "../data/database.ts"
import { PhotoQuery } from "../protocol/library.ts"
import type { AccountSession } from "../sources/session.ts"
import { decode, failure, input, databaseError, json } from "./boundary.ts"

const search = input(PhotoQuery)
const readId = input(photoId)
const correction = input(Schema.Struct({ id: photoId, patch: CorrectPhoto }))

const stored = Schema.Struct({
  ...Photo.fields,
  metadata: Schema.fromJsonString(Metadata),
  needsReview: Schema.BooleanFromBit,
})

const decodePhotos = decode(Schema.Array(stored))

const decodePhoto = decode(
  Schema.Struct({
    ...stored.fields,
    correction: Correction.pipe(Schema.fromJsonString, Schema.NullOr),
    original: Schema.fromJsonString(Metadata),
  }),
)

const cursorSchema = Schema.StringFromBase64Url.pipe(
  Schema.decodeTo(Schema.fromJsonString(Schema.Tuple([Photo.fields.capturedAt, photoId]))),
)

const decodeCursor = Schema.decodeEffect(cursorSchema)
const encodeCursor = Schema.encodeEffect(cursorSchema)

export const photosFor = Effect.fnUntraced(function* ({ token }: AccountSession) {
  const sql = yield* SqlClient
  const account = yield* owner(token)

  const fields = sql`id, source_id AS sourceId, name, revision, nullif(captured_at, '') AS capturedAt,
  capture_source AS captureSource, height, width, metadata, needs_review AS needsReview`

  const details = (id: string) => sql`SELECT ${fields}, original, correction FROM library_photos
      WHERE account_id = (${account}) AND id = ${id}`

  const list = Effect.fn("Library.photos")(function* (query: typeof PhotoQuery.Type) {
    const filters = yield* search(query)
    const { after, before, from, groupId, limit = 50, needsReview, sourceId } = filters

    const cursor =
      after === undefined
        ? null
        : yield* decodeCursor(after).pipe(Effect.mapError(() => failure("InvalidInput")))

    const table =
      groupId !== undefined
        ? sql`photo_group_members JOIN library_photos ON photo_id = id`
        : sql`library_photos`

    const conditions = [sql`account_id = (${account})`, sql`captured_at >= ${from ?? ""}`]

    if (cursor !== null) {
      conditions.push(sql`(captured_at, id) > (${cursor[0] ?? ""}, ${cursor[1]})`)
    }

    if (before !== undefined) {
      conditions.push(sql`captured_at > '' AND captured_at < ${before}`)
    }

    if (sourceId !== undefined) {
      conditions.push(sql`source_id = ${sourceId}`)
    }

    if (groupId !== undefined) {
      conditions.push(
        sql`group_id = (SELECT id FROM photo_groups WHERE account_id = (${account}) AND id = ${groupId})`,
      )
    }

    if (filters.missing !== undefined) {
      const missing = {
        date: sql`captured_at = ''`,
        location: sql`missing_location = 1`,
        orientation: sql`missing_orientation = 1`,
        title: sql`missing_title = 1`,
      }

      conditions.push(missing[filters.missing])
    }

    if (needsReview !== undefined) {
      conditions.push(sql`needs_review = ${Number(needsReview)}`)
    }

    const results = yield* sql`SELECT ${fields} FROM ${table} WHERE ${sql.and(conditions)}
               ORDER BY captured_at, id LIMIT ${limit + 1}`.pipe(databaseError)

    const items = yield* decodePhotos(results)

    const last = items[limit - 1]

    const next =
      items.length > limit ? yield* encodeCursor([last.capturedAt, last.id]).pipe(databaseError) : null

    return { next, photos: Arr.take(items, limit) }
  })

  const get = Effect.fn("Library.photo")(function* (id: string) {
    const key = yield* readId(id)
    const [row] = yield* details(key).pipe(databaseError)

    if (row === undefined) {
      return yield* failure("Missing")
    }

    return yield* decodePhoto(row)
  })

  const correct = Effect.fn("Library.correct")(function* (key: string, changeset: typeof CorrectPhoto.Type) {
    const {
      id,
      patch: { changes, reviewed, revision },
    } = yield* correction({ id: key, patch: changeset })

    const patch = changes === null ? null : yield* json(changes)

    const [update, [row]] = yield* sql
      .batch([
        sql`UPDATE photos SET correction = NULLIF(json_patch(COALESCE(correction, '{}'), ${patch}), '{}'),
            needs_review = 0, revision = revision + 1
          WHERE id = ${id} AND revision = ${revision} AND (needs_review = 0 OR ${patch} IS NULL OR ${Number(reviewed ?? false)} = 1)
            AND EXISTS (SELECT 1 FROM library_photos WHERE account_id = (${account}) AND id = ${id})
          RETURNING 1`,
        details(id),
      ])
      .pipe(databaseError)

    if (row === undefined) {
      return yield* failure("Missing")
    }

    if (Arr.isReadonlyArrayEmpty(update)) {
      return yield* failure("Stale")
    }

    return yield* decodePhoto(row)
  })

  return { correct, get, list }
})
