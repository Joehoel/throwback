import { expect, makeMethods } from "@effect/vitest"
import { Effect, String as Str } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

import { migrate, runtimeTest, firstRow, singleText } from "./database.fixture.ts"
import { createAccount } from "./sessions.fixture.ts"

const test = makeMethods(runtimeTest)

test.live(
  "upgrades an existing OneDrive connection, its partial scan and corrections and keeps the source after unlinking",
  ({ onTestFinished, runtime }) =>
    Effect.gen(function* () {
      const id = Str.repeat("k", 43)
      const credentials = Str.repeat("ciphertext", 6)

      const { db } = yield* migrate({
        before: Effect.fnUntraced(function* (path: string) {
          const previous = yield* SqlClient

          if (Str.endsWith(path, "0005_sync_recovery.sql")) {
            yield* previous.batch([
              previous`INSERT INTO photos (photo_key,source_id,remote_id,name,captured_at,original,correction)
                SELECT n,id,cast(n AS text),n||'.jpg','','{"title":null}','{"title":"Zomer"}'
                FROM photo_sources CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2)`,
              previous`INSERT INTO catalog_photos(catalog_id,photo_key)
                SELECT c.id,p.photo_key FROM photo_catalogs c CROSS JOIN photos p`,
              previous`UPDATE photo_catalogs SET phase='scanning', continuation='page-2'`,
              previous`INSERT INTO photo_scan_pages(catalog_id,page_key,photo_keys)
                SELECT id,'first','[2]' FROM photo_catalogs`,
              previous`INSERT INTO photo_sync_runs(catalog_id,id,connection_id,initial_checkpoint,restart,status,pages)
                SELECT id,lower(hex(randomblob(16))),connection_id,checkpoint,0,'running',1 FROM photo_catalogs`,
            ])
          }

          if (!Str.endsWith(path, "0003_photo_library.sql")) {
            return
          }

          const { accountId } = yield* createAccount("a")

          yield* previous`INSERT INTO photo_sources (id,account_id,provider,external_id,credentials,expires_at,collection_id,collection_name)
      VALUES (${id},${accountId},'onedrive','drive',${credentials},unixepoch()+60,'camera','Camera-album')`
        }),
        onCleanup: onTestFinished,
        runtime,
      })

      const connection = yield* firstRow(db`SELECT id, credentials, collection_id FROM photo_connections`)

      expect(connection).toEqual({
        collection_id: "camera",
        credentials,
        id,
      })

      const sourceId = yield* singleText(
        db`SELECT source_id FROM connected_sources WHERE connection_id=${id}`,
      )

      expect(sourceId).toMatch(/^[a-f0-9]{32}$/)
      expect(sourceId).not.toBe(id)

      const collectionId = yield* singleText(db`SELECT collection_id FROM photo_catalogs`)

      expect(collectionId).toBe("camera")

      const progress = yield* firstRow(db`SELECT scan_page, pending_count, continuation, pages, part,
        recoveries, started_at = updated_at AS started
        FROM photo_catalogs c JOIN photo_sync_runs r ON r.catalog_id = c.id`)

      expect(progress).toEqual({
        continuation: "page-2",
        pages: 1,
        part: 0,
        pending_count: 1,
        recoveries: 0,
        scan_page: 1,
        started: 1,
      })

      const photos = yield* db`SELECT p.photo_key, pending, metadata, missing_title
        FROM library_photos p JOIN catalog_photos m USING (catalog_id,photo_key) ORDER BY p.photo_key`

      expect(photos).toEqual([
        { metadata: '{"title":"Zomer"}', missing_title: 0, pending: 1, photo_key: 1 },
        { metadata: '{"title":"Zomer"}', missing_title: 0, pending: 0, photo_key: 2 },
      ])

      yield* db`DELETE FROM photo_connections`

      const catalog = yield* firstRow(db`SELECT * FROM photo_catalogs`)

      expect(catalog).toBeNull()

      const retained = yield* singleText(db`SELECT id FROM photo_sources`)

      expect(retained).toBe(sourceId)

      yield* db`DELETE FROM accounts`

      const removed = yield* firstRow(db`SELECT id FROM photo_sources`)

      expect(removed).toBeNull()

      const orphan = yield* firstRow(db`PRAGMA foreign_key_check`)

      expect(orphan).toBeNull()
    }),
)
