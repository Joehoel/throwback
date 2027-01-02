import { expect } from "@effect/vitest"
import { Effect, Schema, Array as Arr } from "effect"

import { picture } from "../onedrive/drive.fixture.ts"
import { it } from "./library.fixture.ts"

it.live(
  "filters by capture day with a stable tie breaker, date provenance and no invented data",
  ({ drive, library }) =>
    Effect.gen(function* () {
      const { photos } = library
      const missing = { location: null, orientation: null, title: null }

      const undated = {
        ...picture(4),
        location: { latitude: 0, longitude: 190 },
        name: "20240231_9.jpg",
        photo: { orientation: 12, takenDateTime: "2024-02-31T12:00:00Z" },
      }

      drive.responders.set("/items/camera/children", () =>
        Response.json({
          value: [
            picture(1),
            picture(2),
            picture(3),
            undated,
            { ...picture(5), name: "2024-09-01.jpg" },
            { ...picture(6), name: "2024-07-31.jpg" },
          ],
        }),
      )

      yield* library.scan()

      const filter = "?from=2024-08-01&before=2024-09-01"

      const all = yield* photos(filter)

      expect(all.photos).toHaveLength(3)

      expect(all.photos[0]).toMatchObject({
        capturedAt: "2024-08-15",
        captureSource: "filename",
        metadata: missing,
      })

      const first = yield* photos(filter + "&limit=2")

      const second = yield* photos(filter + "&limit=2&after=" + first.next)

      expect(first.next).toBeTruthy()
      expect(second.next).toBeNull()
      expect([...first.photos, ...second.photos]).toEqual(all.photos)

      const unknown = yield* photos("?missing=date")

      expect(unknown.photos).toHaveLength(1)

      expect(unknown.photos[0]).toMatchObject({
        capturedAt: null,
        captureSource: null,
        metadata: missing,
        name: undated.name,
      })

      expect(Arr.map((yield* photos("?before=2024-08-01")).photos, (item) => item.name)).toEqual([
        "2024-07-31.jpg",
      ])

      const changes = { location: { latitude: 0, longitude: 0 }, orientation: 8, title: "Avond" }

      expect((yield* library.correct(all.photos[1].id, 1, changes)).status).toBe(200)

      for (const field of ["location", "title", "orientation"]) {
        expect((yield* photos(filter + "&missing=" + field + "&needsReview=false")).photos).toEqual([
          all.photos[0],
          all.photos[2],
        ])
      }
    }),
)

it.live("rejects invalid calendar days, ranges, cursors and nonsensical correction values", ({ library }) =>
  Effect.gen(function* () {
    yield* library.scan()

    const [photo] = (yield* library.photos()).photos

    for (const query of [
      "from=2023-02-29",
      "before=2024-13-01",
      "from=2024-02-01&before=2024-02-01",
      "after=bogus",
      "limit=0",
      "limit=101",
      "limit=1.5",
      "missing=secret",
    ]) {
      expect((yield* library.api("/photos?" + query)).status, query).toBe(400)
    }

    for (const changes of [
      {},
      { orientation: 0 },
      { orientation: 9 },
      { title: "  " },
      { location: { latitude: 91, longitude: 0 } },
      { location: { latitude: 0 } },
    ]) {
      expect((yield* library.correct(photo.id, 1, changes)).status).toBe(400)
    }

    expect((yield* library.photos()).photos).toEqual([photo])
  }),
)

it.live(
  "continues after a disappearing anchor, including when the anchor had no date",
  ({ drive, library }) =>
    Effect.gen(function* () {
      const path = "/items/camera/children"
      const items = [{ ...picture(4), name: "no-date.jpg" }, picture(2), picture(3)]

      drive.responders.set(path, () => Response.json({ value: items }))

      yield* library.scan()

      const all = yield* library.photos()

      const first = yield* library.photos("?limit=1")

      expect(first.photos[0].capturedAt).toBeNull()

      drive.responders.set(path, () => Response.json({ value: items.slice(1) }))

      yield* library.scan()

      yield* library.scan()

      expect((yield* library.api("/photos/" + first.photos[0].id)).status).toBe(404)

      const next = yield* library.photos("?after=" + first.next)

      expect(next.photos).toEqual(all.photos.slice(1))
      expect(next.next).toBeNull()
    }),
)

it.live("uses bounded date and membership lookups across connected sources", ({ db, drive, library }) =>
  Effect.gen(function* () {
    const { source } = library
    const n = 2500

    yield* db.batch([
      db`WITH RECURSIVE items(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM items WHERE x < ${n})
        INSERT INTO photos (source_id,remote_id,name,captured_at,capture_source,original)
        SELECT ${source.id},cast(x AS text),x||'.jpg','2024-08-15','filename',
          CASE WHEN x <= 4 THEN '{"location":null,"orientation":null,"title":null}'
               ELSE '{"location":{"latitude":42,"longitude":18},"orientation":6,"title":"Zomer"}' END
          FROM items`,
      db`INSERT INTO catalog_photos(catalog_id,photo_key)
          SELECT c.id,p.photo_key FROM photo_catalogs c CROSS JOIN photos p WHERE p.source_id = ${source.id}`,
      db`UPDATE photos SET correction = '{"location":{"latitude":42,"longitude":18},"orientation":6,"title":"Zomer"}',
          needs_review = (remote_id = '2') WHERE remote_id IN ('1','2')`,
    ])

    const response = yield* db`SELECT id,name,metadata FROM library_photos
    WHERE account_id=${drive.account.accountId} AND captured_at >= ${""} ORDER BY captured_at,id LIMIT 51`.raw

    const readPage = Schema.decodeUnknownEffect(
      Schema.Struct({
        meta: Schema.Struct({ rows_read: Schema.Natural }),
        results: Schema.Array(Schema.Struct({ id: Schema.String })),
      }),
    )

    const { meta, results } = yield* readPage(response)

    expect(results).toHaveLength(51)
    expect(meta.rows_read).toBeLessThan(n)

    const first = yield* library.photos()

    expect(Arr.map(first.photos, (item) => item.id)).toEqual(Arr.map(results.slice(0, 50), (item) => item.id))

    const next = yield* library.photos("?after=" + first.next)

    expect(next.photos[0].id).toBe(results[50].id)

    for (const field of ["title", "orientation", "location"]) {
      const filter = db("missing_" + field)

      const sample = yield* db`SELECT id,metadata FROM library_photos
        WHERE account_id=${drive.account.accountId} AND captured_at >= '' AND ${filter} = 1
        ORDER BY captured_at,id LIMIT 51`.raw

      const page = yield* readPage(sample)

      expect(page.meta.rows_read).toBeLessThan(100)

      const filtered = yield* library.photos("?missing=" + field)

      expect(Arr.map(filtered.photos, (photo) => photo.id)).toEqual(Arr.map(page.results, (row) => row.id))
      expect(Arr.map(filtered.photos, (photo) => photo.name).sort()).toEqual(["2.jpg", "3.jpg", "4.jpg"])
    }
  }),
)
