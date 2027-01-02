import type { RateLimit } from "@cloudflare/workers-types"
import { expect } from "@effect/vitest"
import { prefix } from "@throwback/protocol"
import { Scope } from "@throwback/protocol/security"
import { Array as Arr, Effect, String as Str } from "effect"

import { it, json, origin } from "../api.fixture.ts"
import { checkRows, singleText } from "../data/database.fixture.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { library } from "../limits.ts"
import { grant } from "./public.fixture.ts"

const problem = Effect.fnUntraced(function* (response: Response, status: number) {
  expect(response.status).toBe(status)
  expect(response.headers.get("Cache-Control")).toBe("no-store")
  expect(response.headers.get("Content-Type")).toContain("application/problem+json")

  const error = yield* json(response)

  expect(error).toMatchObject({ status })
  expect(error).not.toHaveProperty("cause")
  expect(error).not.toHaveProperty("errors")
})

it.live("keeps browser and public credentials isolated in both directions", ({ request, withDatabase }) =>
  Effect.gen(function* () {
    const { accountId, cookie } = yield* createAccount("a")
    const { authorization } = yield* grant(accountId, "a")
    const photos = prefix + "/photos"

    for (const credential of ["", "Basic invalid", "Bearer invalid", "Bearer tb_" + Str.repeat("x", 43)]) {
      const denied = yield* request(photos, { headers: { authorization: credential, cookie } })

      yield* problem(denied, 401)

      expect(denied.headers.get("WWW-Authenticate")).toContain("Bearer")
    }

    const result = yield* request(photos, { headers: { authorization } })
    const body = yield* json(result)

    expect(result.status).toBe(200)
    expect(body).toEqual({ next: null, photos: [] })
    expect(result.headers.get("Cache-Control")).toBe("no-store")
    expect((yield* request("/api/account/tokens", { headers: { authorization } })).status).toBe(401)
    expect((yield* request("/api/library/photos", { headers: { authorization } })).status).toBe(401)

    expect(
      (yield* request("/api/account/tokens/options", { headers: { authorization, cookie }, method: "POST" }))
        .status,
    ).toBe(403)

    for (const path of ["/not-found", "/account/tokens", "/sources/abc/sync/step"]) {
      const response = yield* request(prefix + path, { headers: { authorization, cookie } })

      yield* problem(response, 404)
    }
  }).pipe(withDatabase),
)

it.live(
  "validates the wire format and caps streamed JSON even without a content length",
  ({ request, withDatabase }) =>
    Effect.gen(function* () {
      const { accountId } = yield* createAccount("a")
      const { authorization } = yield* grant(accountId, "a", Scope.literals)
      const group = prefix + "/groups"
      const headers = { authorization, "Content-Type": "application/json" }

      for (const path of [
        "/photos?limit=101",
        "/photos?limti=2",
        "/photos?from=2024-02-31",
        "/photos?limit=1&limit=2",
        "/photos?before=2024-01-01&from=2024-02-01",
        "/sources?unexpected=yes",
      ]) {
        const response = yield* request(prefix + path, { headers })

        yield* problem(response, 400)
      }

      for (const [type, body, status] of [
        ["text/plain", "{}", 415],
        ["application/json", "{", 400],
        ["application/json", Str.repeat("x", 65_537), 413],
        [
          "application/json",
          '{"title":"Test","requestId":"b8666e23-dfdc-4e8c-af8b-78604f1079fc","photoIds":["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],"extra":1}',
          400,
        ],
      ] as const) {
        const response = yield* request(group, {
          body,
          headers: { authorization, "Content-Type": type },
          method: "POST",
        })

        yield* problem(response, status)
      }

      const truncated = yield* request(group, {
        body: "{}",
        headers: { ...headers, "Content-Length": "1" },
        method: "POST",
      })

      yield* problem(truncated, 400)

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new Error("Body interrupted"))
        },
      })

      const init = { body: stream, duplex: "half", headers, method: "POST" } as const
      const interrupted = yield* request(group, init)

      yield* problem(interrupted, 400)

      const sync = yield* request(prefix + "/sources/" + Str.repeat("a", 32) + "/sync", {
        body: "{}",
        headers,
        method: "POST",
      })

      yield* problem(sync, 400)

      yield* checkRows("photo_groups", 0)

      yield* checkRows("photo_sync_runs", 0)
    }).pipe(withDatabase),
)

it.live(
  "enforces independent IP and token budgets and keeps error responses machine readable",
  ({ db, request, runtime, withDatabase }) =>
    Effect.gen(function* () {
      const { LIBRARY_LIMIT } = yield* Effect.promise(() =>
        runtime.getBindings<{ LIBRARY_LIMIT: RateLimit }>(),
      )

      const { accountId } = yield* createAccount("a")
      const { authorization } = yield* grant(accountId, "a")
      const id = yield* singleText(db`SELECT id FROM personal_tokens`)
      const ip = "192.0.2.10"
      const path = prefix + "/photos"
      const check = (ip: string) => request(path, { headers: { authorization, "CF-Connecting-IP": ip } })

      const fill = Effect.fnUntraced(function* (key: string) {
        yield* Effect.forEach(
          Arr.range(1, library.simple.limit),
          () => Effect.promise(() => LIBRARY_LIMIT.limit({ key })),
          { concurrency: 10, discard: true },
        )
      })

      yield* fill("v1:ip:" + ip)

      const blockedIp = yield* check(ip)

      yield* problem(blockedIp, 429)

      expect(blockedIp.headers.get("Retry-After")).toBe("60")
      expect((yield* check("192.0.2.11")).status).toBe(200)

      yield* fill("v1:token:" + id)

      const blockedToken = yield* check("192.0.2.12")

      yield* problem(blockedToken, 429)

      expect(blockedToken.headers.get("Retry-After")).toBe("60")

      expect(
        (yield* request("/api/auth/login/options", {
          body: "{}",
          headers: { "Content-Type": "application/json", Origin: origin },
          method: "POST",
        })).status,
      ).toBe(200)
    }).pipe(withDatabase),
)
