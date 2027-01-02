import { expect, makeMethods } from "@effect/vitest"
import { Fiber, Effect, Array as Arr, String as Str } from "effect"
import { Miniflare } from "miniflare"
import { calculatePKCECodeChallenge } from "oauth4webapi"

import { origin, json, encode, readBody } from "../api.fixture.ts"
import { firstRow, singleText } from "../data/database.fixture.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { Folders } from "../protocol/onedrive.ts"
import worker from "../worker.ts"
import { bindings, driveTest, folder, grant, it, picture } from "./drive.fixture.ts"

const tokenEndpoint = "/consumers/oauth2/v2.0/token"
const target = "/account/onedrive?result="
const secret = "refresh-example"
const redirect = () => Response.redirect("https://example.test/unexpected", 302)

const isolated = makeMethods(
  driveTest.extend("empty", ({ config }, { onCleanup }) => {
    const other = new Miniflare({ cf: false, workers: [{ config }] })

    onCleanup(() => other.dispose())

    return other.getD1Database("DB")
  }),
)

isolated.live(
  "keeps database and provider bindings separate across simultaneous requests",
  ({ db, drive, empty, runtime }) =>
    Effect.gen(function* () {
      const { AUTH_LIMIT, LIBRARY_LIMIT } = yield* Effect.promise(() =>
        runtime.getBindings<Pick<Parameters<typeof worker.fetch>[1], "AUTH_LIMIT" | "LIBRARY_LIMIT">>(),
      )

      const configured = { AUTH_LIMIT, AUTH_ORIGIN: origin, DB: db.config.db, LIBRARY_LIMIT, ...bindings }
      const headers = { Cookie: drive.account.cookie }

      const [enabled, disabled, unavailable] = yield* Effect.forEach(
        [configured, { ...configured, SOURCE_ENCRYPTION_KEY: undefined }, { ...configured, DB: empty }],
        (env) => Effect.promise(() => worker.fetch(new Request(origin + "/api/onedrive", { headers }), env)),
        { concurrency: "unbounded" },
      )

      const enabledState = yield* json(enabled)

      expect(enabledState).toEqual({ _tag: "Disconnected" })

      const disabledState = yield* json(disabled)

      expect(disabledState).toEqual({ _tag: "Disabled" })

      expect(unavailable.status).toBe(503)

      const unavailableBody = yield* Effect.promise(() => unavailable.text())

      expect(unavailableBody).toBe("")
    }),
)

it.live(
  "requires a real session, same-origin JSON mutations and configured Worker credentials",
  ({ db, drive, post, request, runtime }) =>
    Effect.gen(function* () {
      const start = "/api/onedrive/connect"

      expect((yield* request("/api/onedrive")).status).toBe(401)

      expect((yield* post(start, {})).status).toBe(401)

      const cookie = drive.account.cookie

      expect(
        (yield* request(start, {
          headers: { Cookie: cookie, Origin: "https://example.test" },
          method: "POST",
        })).status,
      ).toBe(403)

      expect(
        (yield* request(start, { headers: { Cookie: cookie, Origin: origin }, method: "POST" })).status,
      ).toBe(415)

      const settings = yield* request("/api/onedrive", { headers: { Cookie: cookie } }).pipe(
        Effect.flatMap(json),
      )

      expect(settings).toEqual({
        _tag: "Disabled",
      })

      expect((yield* post(start, {}, cookie)).status).toBe(503)

      const { AUTH_LIMIT, LIBRARY_LIMIT } = yield* Effect.promise(() =>
        runtime.getBindings<Pick<Parameters<typeof worker.fetch>[1], "AUTH_LIMIT" | "LIBRARY_LIMIT">>(),
      )

      const env = { AUTH_LIMIT, AUTH_ORIGIN: origin, DB: db.config.db, LIBRARY_LIMIT, ...bindings }

      const disabled = yield* Effect.promise(() =>
        worker.fetch(new Request(origin + "/api/onedrive", { headers: { Cookie: cookie } }), {
          ...env,
          SOURCE_ENCRYPTION_KEY: "invalid",
        }),
      )

      const disabledState = yield* json(disabled)

      expect(disabledState).toEqual({ _tag: "Disabled" })

      const response = yield* Effect.promise(() =>
        worker.fetch(
          new Request(origin + start, {
            body: "{}",
            headers: { "Content-Type": "application/json", Cookie: cookie, Origin: origin },
            method: "POST",
          }),
          env,
        ),
      )

      expect(response.status).toBe(200)
      expect(response.headers.get("Cache-Control")).toBe("no-store")

      const responseBody = yield* Effect.promise(() => response.text())

      expect(responseBody).not.toContain(bindings.ONEDRIVE_CLIENT_SECRET)
    }),
)

it.live(
  "uses session-bound PKCE, consumes state once and stores encrypted credentials only",
  ({ db, drive, withDatabase }) =>
    Effect.gen(function* () {
      const other = yield* createAccount("b")

      const url = yield* drive.start()

      const params = url.searchParams

      expect(url.origin + url.pathname).toBe(
        "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize",
      )

      expect(params.get("scope")).toBe("https://graph.microsoft.com/Files.Read offline_access")
      expect(params.get("redirect_uri")).toBe(origin + "/api/onedrive/callback")
      expect(params.get("code_challenge_method")).toBe("S256")
      expect(params.has("client_secret")).toBe(false)

      const state = params.get("state")!

      const sealed = yield* singleText(db`SELECT verifier FROM source_authorizations`)

      const wrong = yield* drive.callback(state, other.cookie)

      expect(wrong.headers.get("Location")).toBe(target + "failed")

      expect((yield* drive.callback(state, undefined, "state=again&code=a")).headers.get("Location")).toBe(
        target + "failed",
      )

      expect(drive.calls).toEqual([])

      const result = yield* drive.callback(state)

      expect(result.status).toBe(302)
      expect(result.headers.get("Location")).toBe(target + "linked")
      expect(result.headers.get("Referrer-Policy")).toBe("no-referrer")
      expect(drive.tokens).toHaveLength(1)

      const form = drive.tokens[0]

      expect(form.get("grant_type")).toBe("authorization_code")
      expect(form.get("client_secret")).toBe(bindings.ONEDRIVE_CLIENT_SECRET)
      expect(form.get("redirect_uri")).toBe(params.get("redirect_uri"))

      const verifier = form.get("code_verifier")!

      expect(sealed).not.toContain(verifier)

      const challenge = yield* Effect.promise(() => calculatePKCECodeChallenge(verifier))

      expect(challenge).toBe(params.get("code_challenge"))

      const stored = yield* firstRow(db`SELECT * FROM photo_connections`)

      expect(stored).toMatchObject({ collection_id: "camera", provider: "onedrive" })

      const serialized = yield* encode(stored)

      expect(serialized).not.toContain(secret)
      expect(serialized).not.toContain("access-example")

      expect((yield* drive.callback(state)).headers.get("Location")).toBe(target + "failed")

      expect(drive.tokens).toHaveLength(1)

      const linkedState = yield* drive.request("").pipe(Effect.flatMap(json))

      expect(linkedState).toEqual({
        _tag: "Linked",
        folder: { id: "camera", name: "Camera-album" },
      })

      const otherState = yield* drive.request("", "GET", undefined, other.cookie).pipe(Effect.flatMap(json))

      expect(otherState).toEqual({
        _tag: "Disconnected",
      })

      expect(
        (yield* drive.request("/preview", "POST", { cursor: null, month: null }, other.cookie)).status,
      ).toBe(409)
    }).pipe(withDatabase),
)

it.live(
  "discards declined requests without revealing Microsoft error descriptions or issuing tokens",
  ({ drive }) =>
    Effect.gen(function* () {
      const state = (yield* drive.start()).searchParams.get("state")!

      const answer = yield* drive.callback(state, undefined, "error=access_denied&error_description=personal")

      expect(answer.headers.get("Location")).toBe(target + "cancelled")

      expect((yield* drive.callback(state)).headers.get("Location")).toBe(target + "failed")

      expect(drive.calls).toEqual([])
    }),
)

it.live(
  "keeps a personal drive usable without a camera album and only permits its own folders",
  ({ drive }) =>
    Effect.gen(function* () {
      drive.responders.set("/special/cameraroll", () => new Response(null, { status: 403 }))

      drive.responders.set("/root/children", () =>
        Response.json({
          value: [
            folder({ id: "holiday", name: "Vakantie" }),
            picture(1),
            { ...folder({ id: "remote", name: "Shared" }), remoteItem: {} },
            {
              ...folder({ id: "other", name: "Foreign" }),
              parentReference: { driveId: "drive-b", id: "root" },
            },
          ],
        }),
      )

      drive.responders.set("/items/holiday", () => Response.json(folder({ id: "holiday", name: "Vakantie" })))

      drive.responders.set("/items/remote", () =>
        Response.json({ ...folder({ id: "remote", name: "Shared" }), remoteItem: {} }),
      )

      drive.responders.set("/items/file", () => Response.json({ ...picture(1), id: "file" }))

      drive.responders.set("/items/root", () =>
        Response.json({ ...folder({ id: "root", name: "root" }), root: {} }),
      )

      expect((yield* drive.link()).headers.get("Location")).toBe(target + "linked")

      const afterLink = yield* drive.request("").pipe(Effect.flatMap(json))

      expect(afterLink).toEqual({ _tag: "Linked", folder: null })

      expect((yield* drive.preview()).status).toBe(409)

      const list = yield* drive.request("/folders", "POST", { cursor: null, id: null })

      const folders = yield* readBody(Folders)(list)

      expect(folders).toEqual({
        camera: null,
        current: null,
        folders: [{ id: "holiday", name: "Vakantie" }],
        next: null,
        parent: null,
      })

      for (const id of ["remote", "root", "file"]) {
        expect((yield* drive.request("/folder", "POST", { id })).status).toBe(404)
      }

      expect((yield* drive.request("/folder", "POST", { id: "holiday", name: "Untrusted" })).status).toBe(204)

      const selection = yield* drive.request("").pipe(Effect.flatMap(json))

      expect(selection).toEqual({
        _tag: "Linked",
        folder: { id: "holiday", name: "Vakantie" },
      })

      expect((yield* drive.request("", "DELETE")).status).toBe(204)

      expect((yield* drive.preview()).status).toBe(409)

      const afterUnlink = yield* drive.request("").pipe(Effect.flatMap(json))

      expect(afterUnlink).toEqual({ _tag: "Disconnected" })
    }),
)

it.live(
  "limits previews to the saved folder and date, binds cursors and never forwards tokens to a thumbnail host",
  ({ drive }) =>
    Effect.gen(function* () {
      yield* drive.link()

      drive.responders.set("/items/camera/children", () =>
        Response.json({
          value: [
            picture(1, "outside"),
            { ...picture(2), remoteItem: {} },
            { ...picture(3), photo: { takenDateTime: "2025-11-02T00:01:02Z" } },
            { ...picture(4), file: { mimeType: "text/plain" } },
            ...Array.from({ length: 7 }, (_, i) => picture(5 + i)),
          ],
        }),
      )

      const page = yield* drive.readPreview("2024-08")

      expect(page.photos).toHaveLength(6)

      expect(page.photos[0]).toEqual({
        date: "2024-08-15",
        image: "data:image/jpeg;base64,/9j/2Q==",
        name: "20240815_5.jpg",
      })

      expect(page.next).toBeTruthy()

      const serialized = yield* encode(page)

      expect(serialized).not.toContain("signature")
      expect(serialized).not.toContain("access-example")

      const requests = Arr.filter(drive.calls, (call) => new URL(call.url).hostname === "cdn.files.1drv.com")

      expect(requests).toHaveLength(6)

      for (const request of requests) {
        expect(request.headers.has("Authorization")).toBe(false)
        expect(request.redirect).toBe("manual")
      }

      expect((yield* drive.preview("2024-09", page.next)).status).toBe(409)

      const last = yield* drive.readPreview("2024-08", page.next)

      expect(Arr.map(last.photos, (photo) => photo.name)).toEqual(["20240815_11.jpg"])
      expect(last.next).toBeNull()
    }),
)

it.live(
  "isolates Graph credentials while one of two accounts refreshes its token",
  ({ db, drive, withDatabase }) =>
    Effect.gen(function* () {
      const other = yield* createAccount("b")

      yield* drive.link()

      yield* drive.link(other.cookie)

      yield* db`UPDATE photo_connections SET expires_at = 1 WHERE account_id = ${drive.account.accountId}`

      const pending = yield* drive.defer(tokenEndpoint)

      drive.responders.set("/items/camera/children", (request) => {
        const access = request.headers.get("Authorization")

        if (access === "Bearer access-example-2") {
          return Response.json({ value: [picture(2)] })
        }

        if (access === "Bearer access-example-3") {
          return Response.json({ value: [picture(3)] })
        }

        return new Response(null, { status: 403 })
      })

      const refreshing = yield* Effect.forkChild(drive.readPreview())

      yield* pending.started

      const result = yield* drive.request("/preview", "POST", { cursor: null, month: null }, other.cookie)

      yield* pending.resolve(grant("3"))

      expect((yield* Fiber.join(refreshing)).photos[0].name).toBe("20240815_3.jpg")

      const preview = yield* json(result)

      expect(preview).toMatchObject({ photos: [{ name: "20240815_2.jpg" }] })

      expect(drive.tokens).toHaveLength(3)
      expect(drive.tokens[2].get("refresh_token")).toBe(secret + "-1")
    }).pipe(withDatabase),
)

it.live("discards a late token refresh after disconnect", ({ db, drive, withDatabase }) =>
  Effect.gen(function* () {
    yield* drive.link()

    yield* db`UPDATE photo_connections SET expires_at=1`

    const pending = yield* drive.defer(tokenEndpoint)

    const refreshing = yield* Effect.forkChild(drive.preview())

    yield* pending.started

    const unlink = yield* drive.request("", "DELETE")

    yield* pending.resolve(grant("late"))

    expect(unlink.status).toBe(204)

    expect((yield* Fiber.join(refreshing)).status).toBe(409)

    expect(
      Arr.some(
        drive.calls,
        (request) => request.headers.get("Authorization") === "Bearer access-example-late",
      ),
    ).toBe(false)

    const disconnected = yield* drive.request("").pipe(Effect.flatMap(json))

    expect(disconnected).toEqual({ _tag: "Disconnected" })
  }).pipe(withDatabase),
)

it.live(
  "rotates refresh tokens, retries a rejected access token once and reports expired consent",
  ({ db, drive }) =>
    Effect.gen(function* () {
      yield* drive.link()

      yield* db`UPDATE photo_connections SET expires_at = 1`

      expect((yield* drive.preview()).status).toBe(200)

      expect(drive.tokens[1].get("refresh_token")).toBe(secret + "-1")

      drive.responders.set("/items/camera/children", (req) =>
        req.headers.get("Authorization") === "Bearer access-example-3"
          ? Response.json({ value: [] })
          : new Response(null, { status: 401 }),
      )

      expect((yield* drive.preview()).status).toBe(200)

      expect(drive.tokens[2].get("refresh_token")).toBe(secret + "-2")

      drive.responders.set(tokenEndpoint, () =>
        Response.json({ error: "invalid_grant", error_description: "private" }, { status: 400 }),
      )

      yield* db`UPDATE photo_connections SET expires_at=1`

      const result = yield* drive.preview()

      expect(result.status).toBe(403)

      const errorBody = yield* Effect.promise(() => result.text())

      expect(errorBody).not.toContain("private")

      expect(drive.tokens[3].get("refresh_token")).toBe(secret + "-3")
    }),
)

it.live(
  "rejects broader consent, unexpected hosts, oversized thumbnails and changes to a different drive",
  ({ drive }) =>
    Effect.gen(function* () {
      drive.responders.set(tokenEndpoint, () =>
        Response.json({
          access_token: "other",
          expires_in: 3600,
          refresh_token: "other",
          scope: "Files.Read Files.ReadWrite",
          token_type: "Bearer",
        }),
      )

      expect((yield* drive.link()).headers.get("Location")).toBe(target + "failed")

      drive.responders.set(tokenEndpoint, () => grant())

      yield* drive.link()

      drive.responders.set("", () => Response.json({ driveType: "personal", id: "drive-b" }))

      expect((yield* drive.link()).headers.get("Location")).toBe(target + "different")

      for (const url of [
        "https://westeurope1-mediap.svc.ms/transform/zip",
        "https://other.svc.ms/transform/thumbnail",
        "https://fake.westeurope1-mediap.svc.ms/transform/thumbnail",
        "https://westeurope1-mediap.svc.ms.example.test/transform/thumbnail",
        "https://user@westeurope1-mediap.svc.ms/transform/thumbnail",
        "http://westeurope1-mediap.svc.ms/transform/thumbnail",
        "https://cdn.files.1drv.com.example.test/private",
        "https://user@cdn.files.1drv.com/private",
        "https://cdn.files.1drv.com:8443/private",
        "http://cdn.files.1drv.com/private",
      ]) {
        drive.responders.set("/items/image-1/thumbnails/0", () => Response.json({ medium: { url } }))

        const page = yield* drive.readPreview()

        expect(page.photos[0].image).toBeNull()
        expect(Arr.some(drive.calls, (request) => request.url === url)).toBe(false)
      }

      drive.responders.delete("/items/image-1/thumbnails/0")

      drive.responders.set(
        "/preview",
        () => new Response(new Uint8Array(200 * 1024), { headers: { "Content-Type": "image/jpeg" } }),
      )

      const oversized = yield* drive.readPreview()

      expect(oversized.photos[0].image).toBeNull()

      drive.responders.set("/items/camera/children", () =>
        Response.json({ "@odata.nextLink": "https://example.test/foreign", value: [] }),
      )

      expect((yield* drive.preview()).status).toBe(503)

      expect(Arr.some(drive.calls, (req) => Str.endsWith(new URL(req.url).hostname, "example.test"))).toBe(
        false,
      )
    }),
)

it.live("cancels a chunked thumbnail as soon as it exceeds 192 KiB", ({ drive }) =>
  Effect.gen(function* () {
    yield* drive.link()

    let cancelled = false
    let reads = 0

    drive.responders.set(
      "/preview",
      () =>
        new Response(
          new ReadableStream<Uint8Array>(
            {
              cancel: () => {
                cancelled = true
              },
              pull(controller) {
                reads += 1

                controller.enqueue(new Uint8Array(64 * 1024))
              },
            },
            { highWaterMark: 0 },
          ),
          { headers: { "Content-Type": "image/jpeg" } },
        ),
    )

    expect((yield* drive.readPreview()).photos[0].image).toBeNull()

    expect(reads).toBe(4)
    expect(cancelled).toBe(true)
  }),
)

it.live("waits for the next preview when the sixth photo ends a Graph page", ({ drive }) =>
  Effect.gen(function* () {
    yield* drive.link()

    const pages: Array<string | null> = []

    drive.responders.set("/items/camera/children", (request) => {
      const url = new URL(request.url)
      const token = url.searchParams.get("$skiptoken")

      pages.push(token)

      if (token !== null) {
        return Response.json({ value: [picture(7)] })
      }

      url.search = "?$skiptoken=second"

      return Response.json({
        "@odata.nextLink": url.href,
        value: Array.from({ length: 6 }, (_, i) => picture(i + 1)),
      })
    })

    const first = yield* drive.readPreview()

    expect(first.photos).toHaveLength(6)
    expect(first.next).toBeTruthy()
    expect(pages).toEqual([null])

    const last = yield* drive.readPreview(null, first.next)

    expect(pages).toEqual([null, "second"])
    expect(Arr.map(last.photos, (photo) => photo.name)).toEqual(["20240815_7.jpg"])
    expect(last.next).toBeNull()
  }),
)

it.live("bounds scans of a large camera roll and resumes the same month across Graph pages", ({ drive }) =>
  Effect.gen(function* () {
    yield* drive.link()

    const pages: Array<number> = []

    drive.responders.set("/items/camera/children", (request) => {
      const url = new URL(request.url)
      const page = Number(url.searchParams.get("$skiptoken") ?? 0)

      pages.push(page)

      url.searchParams.set("$skiptoken", String(page + 1))

      if (page === 5) {
        return Response.json({ value: [picture(42)] })
      }

      const value = Array.from({ length: 100 }, (_, i) => ({
        ...picture(page * 100 + i),
        photo: { takenDateTime: "2025-11-18T12:15:00Z" },
      }))

      return Response.json({ "@odata.nextLink": url.href, value })
    })

    const start = yield* drive.readPreview("2024-08")

    expect(start.photos).toEqual([])
    expect(start.next).toBeTruthy()
    expect(start.next).not.toContain("skiptoken")
    expect(pages).toEqual([0, 1, 2, 3])
    expect(Arr.some(drive.calls, (call) => Str.includes(call.url, "thumbnails"))).toBe(false)

    const resumed = yield* drive.readPreview("2024-08", start.next)

    expect(pages).toEqual([0, 1, 2, 3, 4, 5])
    expect(Arr.map(resumed.photos, (file) => file.name)).toEqual(["20240815_42.jpg"])
    expect(resumed.next).toBeNull()
  }),
)

it.live("keeps the chosen folder on renewal and invalidates earlier pagination", ({ drive }) =>
  Effect.gen(function* () {
    yield* drive.link()

    drive.responders.set("/items/trip", () => Response.json(folder({ id: "trip", name: "Vakantie" })))

    const change = yield* drive.request("/folder", "POST", { id: "trip" })

    expect(change.status).toBe(204)

    drive.responders.set("/items/trip/children", () =>
      Response.json({ value: Array.from({ length: 7 }, (_, i) => picture(i, "trip")) }),
    )

    const page = yield* drive.readPreview()

    expect(page.next).toBeTruthy()

    expect((yield* drive.link()).headers.get("Location")).toBe(target + "linked")

    const connected = yield* drive.request("").pipe(Effect.flatMap(json))

    expect(connected).toEqual({
      _tag: "Linked",
      folder: { id: "trip", name: "Vakantie" },
    })

    expect((yield* drive.preview(null, page.next)).status).toBe(409)

    expect((yield* drive.preview()).status).toBe(200)
  }),
)

it.live("does not follow redirects from Graph or thumbnail storage", ({ drive }) =>
  Effect.gen(function* () {
    yield* drive.link()

    drive.responders.set("/preview", redirect)

    const result = yield* drive.readPreview()

    expect(result.photos[0].image).toBeNull()

    drive.responders.set("/items/camera/children", redirect)

    expect((yield* drive.preview()).status).toBe(503)

    expect(
      Arr.every(
        Arr.filter(drive.calls, (req) => Str.startsWith(req.url, "https://graph.microsoft.com/")),
        (req) => req.redirect === "manual",
      ),
    ).toBe(true)

    expect(Arr.some(drive.calls, (req) => Str.startsWith(req.url, "https://example.test/"))).toBe(false)
  }),
)
