import { Array as Arr, Effect, Schema, Struct } from "effect"
import { SqlClient } from "effect/sql/SqlClient"
import type { Fragment } from "effect/sql/Statement"

import { identifier } from "../auth/crypto.ts"
import { owner } from "../data/database.ts"
import { failure, databaseError, decode, json } from "./boundary.ts"
import type { Catalog } from "./catalogs.ts"
import type { Asset } from "./provider.ts"
import { logOutcome } from "./telemetry.ts"

const candidates = decode(Schema.Array(Schema.Struct({ key: Schema.Int, remoteId: Schema.String })))

export const pending = Effect.fn("Library.pending")(function* (catalogId: number) {
  const sql = yield* SqlClient

  return yield* sql`SELECT m.photo_key AS key,p.remote_id AS remoteId
          FROM catalog_photos m CROSS JOIN photos p ON p.photo_key = m.photo_key
          WHERE m.catalog_id = ${catalogId} AND m.pending = 1 LIMIT 4`.pipe(
    databaseError,
    Effect.flatMap(candidates),
  )
})

export const members = Effect.fn("Library.members")(function* (scan: Catalog, ids: ReadonlyArray<string>) {
  if (Arr.isReadonlyArrayEmpty(ids)) {
    return []
  }

  const sql = yield* SqlClient

  return yield* sql`SELECT m.photo_key AS key,p.remote_id AS remoteId
      FROM photos p CROSS JOIN catalog_photos m
      WHERE p.source_id = ${scan.source.sourceId} AND p.remote_id IN ${sql.in(ids)}
        AND m.catalog_id = ${scan.id} AND m.photo_key = p.photo_key`.pipe(
    databaseError,
    Effect.flatMap(candidates),
  )
})

const merge = Effect.fnUntraced(function* (
  current: Fragment,
  sourceId: string,
  photos: ReadonlyArray<Asset>,
) {
  const sql = yield* SqlClient

  const records = yield* json(photos)

  return sql`INSERT INTO photos
    (source_id, remote_id, remote_version, name, captured_at, capture_source, width, height, original)
  SELECT ${sourceId}, json_extract(j.value, '$.remoteId'), json_extract(j.value, '$.version'),
         json_extract(j.value, '$.name'), COALESCE(json_extract(j.value, '$.capturedAt'), ''),
         json_extract(j.value, '$.captureSource'), json_extract(j.value, '$.width'),
         json_extract(j.value, '$.height'), json_extract(j.value, '$.original')
    FROM json_each(${records}) j WHERE ${current} IS NOT NULL
  ON CONFLICT(source_id, remote_id) DO UPDATE SET
    remote_version = excluded.remote_version, name = excluded.name,
    captured_at = excluded.captured_at, capture_source = excluded.capture_source,
    width = excluded.width, height = excluded.height, original = excluded.original,
    revision = revision + 1, needs_review = correction IS NOT NULL
  WHERE (remote_version, name, captured_at, capture_source, width, height, original)
     IS NOT (excluded.remote_version, excluded.name, excluded.captured_at, excluded.capture_source,
             excluded.width, excluded.height, excluded.original) RETURNING 1`
})

type Step =
  | {
      readonly cursor: string | null
      readonly key: string
      readonly kind: "page"
      readonly next: string | null
      readonly photos: ReadonlyArray<Asset>
      readonly restart: boolean
    }
  | {
      readonly added: ReadonlyArray<string>
      readonly cursor: string
      readonly key: string
      readonly kind: "changes"
      readonly more: boolean
      readonly photos: ReadonlyArray<Asset>
      readonly removed: ReadonlyArray<number>
    }
  | {
      readonly kind: "verify"
      readonly photos: ReadonlyArray<Asset>
      readonly removed: ReadonlyArray<number>
      readonly retained: ReadonlyArray<number>
    }

const pageNumber = (scan: Catalog, page: Extract<Step, { kind: "page" }>) =>
  page.restart || scan.phase !== "scanning" ? 1 : scan.scanPage + 1

const checkpointUpdate = Effect.fnUntraced(function* (scan: Catalog, step: Step) {
  const sql = yield* SqlClient

  if (step.kind === "changes") {
    const total = sql`COALESCE(pending_count,completed_count) + ${step.added.length - step.removed.length}`

    if (!step.more) {
      return sql`phase = 'idle', mode = 'full', continuation = NULL, change_cursor = ${step.cursor},
        pending_count = NULL, completed_at = unixepoch(), completed_count = CASE WHEN ${total} >= 0 THEN ${total} END`
    }

    return sql`phase = 'scanning', mode = ${scan.phase === "catchup" ? "catchup" : "changes"},
      continuation = ${step.cursor}, pending_count = ${total}`
  }

  if (step.kind === "verify") {
    return sql`pending_count = pending_count + ${step.retained.length}`
  }

  const number = pageNumber(scan, step)

  return sql`phase = ${step.next === null ? "verifying" : "scanning"}, mode = 'full', continuation = ${step.next},
      scan_page = ${number}, pending_count = ${number === 1 ? 0 : sql`pending_count`},
      change_cursor = ${step.cursor}`
})

const membership = Effect.fnUntraced(function* (current: Fragment, scan: Catalog, step: Step) {
  const sql = yield* SqlClient

  const keys = (ids: ReadonlyArray<number>) =>
    sql`WHERE catalog_id = ${current} AND photo_key IN ${sql.in(ids)}`

  const writes = []

  if (step.kind !== "page" && Arr.isReadonlyArrayNonEmpty(step.removed)) {
    const guard = step.kind === "verify" ? sql`AND pending = 1` : sql``

    writes.push(sql`DELETE FROM catalog_photos ${keys(step.removed)} ${guard}`)
  }

  if (step.kind === "verify") {
    if (Arr.isReadonlyArrayNonEmpty(step.retained)) {
      writes.push(sql`UPDATE catalog_photos SET pending = 0 ${keys(step.retained)} AND pending = 1`)
    }

    return writes
  }

  const clear = sql`DELETE FROM photo_scan_pages WHERE catalog_id = ${current}`

  if (step.kind === "changes") {
    if (Arr.isReadonlyArrayNonEmpty(step.added)) {
      writes.push(sql`INSERT INTO catalog_photos (catalog_id,photo_key)
        SELECT c.id,p.photo_key FROM ${current} c CROSS JOIN photos p
          WHERE p.source_id = ${scan.source.sourceId} AND p.remote_id IN ${sql.in(step.added)}
        ON CONFLICT(catalog_id,photo_key) DO NOTHING`)
    }

    if (step.more) {
      writes.push(sql`INSERT INTO photo_scan_pages(catalog_id,page_key,photo_keys)
        SELECT id,${step.key},'[]' FROM ${current}`)
    } else if (scan.phase !== "idle") {
      writes.push(clear)
    }

    return writes
  }

  if (step.restart) {
    writes.push(clear)
  }

  const number = pageNumber(scan, step)
  const ids = yield* json(Arr.map(step.photos, Struct.get("remoteId")))

  const listed = sql`SELECT p.photo_key FROM json_each(${ids}) j CROSS JOIN photos p
    WHERE p.source_id = ${scan.source.sourceId} AND p.remote_id = j.value`

  const keysOnPage = sql`SELECT j.value FROM photo_scan_pages page CROSS JOIN json_each(page.photo_keys) j
    WHERE page.catalog_id = ${current} AND page.page_key = ${step.key}`

  writes.push(
    sql`INSERT INTO photo_scan_pages(catalog_id,page_key,photo_keys)
        SELECT id,${step.key},(SELECT json_group_array(photo_key) FROM (${listed}))
        FROM ${current}`,
    sql`UPDATE catalog_photos INDEXED BY catalog_page SET pending = 1
        WHERE catalog_id = ${current} AND listed_on = ${number} AND pending = 0
          AND photo_key NOT IN (${keysOnPage})`,
    sql`INSERT INTO catalog_photos (catalog_id,photo_key,listed_on)
        SELECT ${current},value,${number} FROM (${keysOnPage}) WHERE true
        ON CONFLICT(catalog_id,photo_key) DO UPDATE SET pending = 0, listed_on = excluded.listed_on
        WHERE pending = 1 OR listed_on > excluded.listed_on`,
    // WARNING: A repeated photo counts only on the first page where it appeared.
    sql`UPDATE photo_catalogs SET pending_count = pending_count + (
          SELECT count(*) FROM catalog_photos INDEXED BY catalog_page
          WHERE catalog_id = ${current} AND listed_on = ${number} AND pending = 0)
        WHERE id = ${current}`,
  )

  if (step.next === null) {
    writes.push(
      sql`UPDATE catalog_photos INDEXED BY catalog_page SET pending = 1
          WHERE catalog_id = ${current} AND listed_on > ${number} AND pending = 0`,
      clear,
    )
  }

  return writes
})

export const persist = Effect.fn("Library.persist")(function* (scan: Catalog, step: Step) {
  const { checkpoint, id, runId, source, token } = scan
  const nonce = yield* identifier
  const completeDelta = step.kind === "changes" && !step.more
  const key = step.kind === "verify" || (step.kind === "page" && step.restart) ? null : step.key

  const finishScan = step.kind === "verify" || (step.kind === "page" && step.next === null)
  const catchUp = (step.kind === "page" ? step.cursor : scan.changeCursor) !== null

  const removed = step.kind === "page" ? 0 : step.removed.length

  const sql = yield* SqlClient

  const active = sql`SELECT id FROM photo_sync_runs WHERE catalog_id = ${id}
      AND connection_id = ${source.connectionId} AND status IN ('queued','running')`

  const grant =
    token !== null
      ? sql`account_id = (${yield* owner(token)}) AND NOT EXISTS (${active})`
      : sql`account_id = ${source.accountId} AND (${active} AND part = ${scan.part}) = ${runId}`

  const update = yield* checkpointUpdate(scan, step)

  const advance = sql`UPDATE photo_catalogs SET checkpoint = ${nonce}, ${update}
      WHERE id = ${id} AND checkpoint = ${checkpoint} AND connection_id = ${source.connectionId} AND collection_id = ${source.collectionId}
        AND EXISTS (SELECT 1 FROM connected_sources WHERE ${grant}
          AND connection_id = ${source.connectionId} AND collection_id = ${source.collectionId} AND source_id = ${source.sourceId})
        AND NOT EXISTS (SELECT 1 FROM photo_scan_pages WHERE catalog_id = ${id} AND page_key = ${key})
      RETURNING 1`

  const committed = sql`id = ${id} AND checkpoint = ${nonce}`
  const current = sql`(SELECT id FROM photo_catalogs WHERE ${committed})`
  const writes = [advance]

  const hasPhotos = Arr.isReadonlyArrayNonEmpty(step.photos)

  if (hasPhotos) {
    const upsert = yield* merge(current, source.sourceId, step.photos)

    writes.push(upsert)
  }

  if (runId !== null) {
    // WARNING: SQLite changes() must observe the merge directly, never the checkpoint update.
    const changed = hasPhotos ? sql`changes()` : 0

    writes.push(sql`UPDATE photo_sync_runs SET status=${completeDelta ? "completed" : "running"}, pages=pages+1, updated_at=unixepoch(), recoveries=0,
          received=received+${step.photos.length}, changed=changed+${changed},
          removed=removed+${removed}
          WHERE id=${runId} AND catalog_id=${current}`)
  }

  if (token !== null) {
    writes.push(sql`DELETE FROM photo_sync_runs WHERE catalog_id = ${current}`)
  }

  const changes = yield* membership(current, scan, step)

  writes.push(...changes)

  if (finishScan) {
    const finish = catchUp
      ? sql`phase = 'scanning', mode = 'catchup', continuation = change_cursor`
      : sql`phase = 'idle', completed_at = unixepoch(), completed_count = pending_count, pending_count = NULL`

    writes.push(sql`UPDATE photo_catalogs SET ${finish}
          WHERE ${committed} AND phase = 'verifying'
            AND NOT EXISTS (SELECT 1 FROM catalog_photos WHERE catalog_id = ${id} AND pending = 1)
          RETURNING 1`)
  }

  if (runId !== null && finishScan && !catchUp) {
    writes.push(sql`UPDATE photo_sync_runs SET status='completed' WHERE id=${runId} AND catalog_id=${current}
          AND EXISTS (SELECT 1 FROM photo_catalogs WHERE id=${id} AND phase='idle') RETURNING 1`)
  }

  const results = yield* sql.batch(writes).pipe(databaseError)

  if (Arr.isReadonlyArrayEmpty(results[0])) {
    const [repeated] = yield* sql`SELECT 1 FROM photo_scan_pages WHERE page_key = ${key} AND catalog_id = (
          SELECT id FROM photo_catalogs WHERE id = ${id} AND checkpoint = ${checkpoint})`.pipe(databaseError)

    return yield* failure(repeated === undefined ? "Stale" : "RestartRequired")
  }

  const complete = completeDelta || (finishScan && !catchUp && results.at(-1)?.length === 1)

  if (complete && runId !== null) {
    yield* logOutcome(runId, "execution")
  }

  return {
    changed: hasPhotos ? results[1].length : 0,
    checkpoint: nonce,
    complete,
    received: step.photos.length,
    removed,
  }
})
