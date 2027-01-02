import { expect } from "@effect/vitest"
import { Array as Arr, Effect, Fiber, Redacted, String as Str } from "effect"
import { HttpClient } from "effect/http"
import { TestClock } from "effect/testing"

import { verifyLibrary } from "../../verify-library.run.ts"
import { origin } from "../api.fixture.ts"
import { it } from "../library/library.fixture.ts"
import { picture } from "../onedrive/drive.fixture.ts"
import { grant, transport } from "./public.fixture.ts"

const range = { before: "2024-09-01", from: "2024-08-01" }

it.live(
  "cross-checks all pages, a date slice and private previews with only read permissions",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const { token } = yield* grant(drive.account.accountId, "a", ["library:read", "previews:read"])
      const gallery = Arr.makeBy(101, (i) => picture(i + 1))

      const thumbnail = "https://westeurope1-mediap.svc.ms/transform/thumbnail?example=1"

      for (const item of gallery) {
        drive.responders.set("/items/" + item.id + "/thumbnails/0", () =>
          Response.json({ medium: { url: thumbnail } }),
        )

        drive.responders.set("/items/" + item.id, () => Response.json(item))
      }

      drive.responders.set("/items/camera/children", () =>
        Response.json({
          value: [
            ...gallery,
            { ...picture(102), name: "no-date.jpg" },
            { ...picture(103), name: "2024-09-01.jpg" },
          ],
        }),
      )

      yield* library.scan()

      const methods: Array<string> = []

      const local = transport((request) => {
        methods.push(request.method)

        return drive.sendPublic(request)
      })

      const summary = yield* verifyLibrary({ origin: new URL(origin), token, ...range }).pipe(
        Effect.provideService(HttpClient.HttpClient, local),
      )

      expect(summary).toEqual({ filteredPages: 2, matched: 101, pages: 2, photos: 103, previews: 3 })
      expect(Arr.every(methods, (method) => method === "GET")).toBe(true)

      const downloads = Arr.filter(drive.calls, (request) => request.url === thumbnail)

      expect(downloads).toHaveLength(3)

      for (const download of downloads) {
        expect(download.headers.has("Authorization")).toBe(false)
        expect(download.redirect).toBe("manual")
      }
    }).pipe(withDatabase),
)

it.live(
  "stops when the server repeats a photo or omits part of the filtered selection",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const { token } = yield* grant(drive.account.accountId, "b", ["library:read", "previews:read"])

      yield* library.scan()

      const { photos } = yield* library.photos()
      const verify = verifyLibrary({ origin: new URL(origin), token, ...range })

      const id = Str.repeat(photos[0].id[0] === "a" ? "b" : "a", 32)
      const changed = { ...photos[0], id }

      for (const [replacement, message] of [
        [{ next: null, photos: [changed] }, "Counts or filtered IDs do not agree"],
        [{ next: "more", photos: [] }, "Invalid page"],
        [{ next: null, photos: [{ ...photos[0], capturedAt: "2024-09-01" }] }, "Out-of-range photo"],
        [{ next: null, photos: [...photos, ...photos] }, "Duplicate photo"],
        [{ next: "more", photos: [...photos, changed] }, "More photos than reported by sources"],
        [{ next: null, photos: [] }, "Counts or filtered IDs do not agree"],
      ] as const) {
        const local = transport((request) =>
          new URL(request.url).searchParams.has("from")
            ? Effect.succeed(Response.json(replacement))
            : drive.sendPublic(request),
        )

        const error = yield* verify.pipe(Effect.provideService(HttpClient.HttpClient, local), Effect.flip)

        expect(error).toBe(message)
      }
    }).pipe(withDatabase),
)

it.effect("honours Retry-After once and reports just the step and HTTP status", () =>
  Effect.gen(function* () {
    let calls = 0

    const limited = transport(() =>
      Effect.sync(() => {
        calls++

        return Response.json(
          {
            detail: "private provider response",
            status: 429,
            title: "Too many requests",
            type: "urn:throwback:rate-limited",
          },
          { headers: { "Content-Type": "application/problem+json", "Retry-After": "60" }, status: 429 },
        )
      }),
    )

    const fiber = yield* verifyLibrary({
      origin: new URL(origin),
      token: Redacted.make("test"),
      ...range,
    }).pipe(Effect.provideService(HttpClient.HttpClient, limited), Effect.flip, Effect.forkChild)

    yield* TestClock.adjust("59 seconds")

    expect(calls).toBe(1)

    yield* TestClock.adjust("1 second")

    expect(calls).toBe(2)

    const failure = yield* Fiber.join(fiber)

    expect(failure).toBe("Listing sources failed (HTTP 429)")
  }),
)

it.live(
  "reports an unavailable preview without disclosing the photo URL",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const { token } = yield* grant(drive.account.accountId, "c", ["library:read", "previews:read"])

      yield* library.scan()

      drive.responders.set(
        "/items/image-1/thumbnails/0",
        () => new Response("private response", { status: 503 }),
      )

      const error = yield* verifyLibrary({ origin: new URL(origin), token, ...range }).pipe(
        Effect.provideService(HttpClient.HttpClient, transport(drive.sendPublic)),
        Effect.flip,
      )

      expect(error).toBe("Reading a preview failed (HTTP 503)")
    }).pipe(withDatabase),
)

it.effect("reports a proxy status without its body and skips long retry delays", () =>
  Effect.gen(function* () {
    for (const status of [429, 502]) {
      let calls = 0

      const proxy = transport(() =>
        Effect.sync(() => {
          calls++

          return new Response("private proxy response", {
            headers: { "Content-Type": "text/html", "Retry-After": "121" },
            status,
          })
        }),
      )

      const failure = yield* verifyLibrary({
        origin: new URL(origin),
        token: Redacted.make("test"),
        ...range,
      }).pipe(Effect.provideService(HttpClient.HttpClient, proxy), Effect.flip)

      expect(failure).toBe("Listing sources failed (HTTP " + status + ")")
      expect(calls).toBe(1)
    }
  }),
)
